import { defineStore } from "pinia";
import {
  storeStatus,
  sliderFadeMs,
  sliderRasterMs,
} from "./storeConstants";
import { useControllersStore } from "./controllersStore";
import { configDataStore } from "./configDataStore";
import useWebSocket from "src/services/websocket.js";
import { apiService } from "src/services/api.js";
import { createCoalescedSender } from "src/services/coalescedSender.js";

// Merge rule for coalesced color payloads: partial raw updates (e.g. only
// { r: … }) accumulate so a quick move across two channel sliders loses
// neither channel; everything else is replaced by the newest value. The
// per-payload fade time always follows the newest value.
const mergeColorPayload = (previous, next) => {
  if (
    previous?.raw &&
    next?.raw &&
    !Array.isArray(previous.raw) &&
    !Array.isArray(next.raw)
  ) {
    return {
      raw: { ...previous.raw, ...next.raw },
      fadeMs: next.fadeMs ?? previous.fadeMs,
    };
  }
  return next;
};

// While a slider is dragged this keeps at most one POST in flight, drops
// stale intermediate values and always sends the latest one, throttled to
// the firmware's 12 ms raster (one update per raster at most). Without this
// every slider tick was enqueued serially in the ApiService per-controller
// queue, causing tens of seconds of backlog.
const colorUpdateSender = createCoalescedSender(
  async ({ fadeMs, ...payload }) => {
    try {
      // Send as a fade instead of an instantaneous step. The firmware only
      // interpolates when cmd is "fade" (its default "solid" steps
      // immediately regardless of "t"); the default "single" queue policy
      // makes each fade supersede the previous one. During a drag the fade
      // time matches the throttled send cadence (sliderFadeMs) so the light
      // glides between updates; release/final and non-slider changes carry
      // the controller's configured default fade time instead.
      const { jsonData, error } = await apiService.postColorData({
        ...payload,
        cmd: "fade",
        t: fadeMs ?? sliderFadeMs,
      });
      if (error) {
        throw error;
      }
      console.log("color update request sent successfully:", jsonData);
    } catch (error) {
      console.error("There was a problem with the color update:", error);
    }
  },
  { minIntervalMs: sliderRasterMs, merge: mergeColorPayload },
);

// Ignore device color echoes for this long after the last send activity:
// they report already-superseded values and would otherwise yank the
// slider thumb (and the light) backwards during/right after a drag.
const echoSuppressMs = 400;

// Pending reconciliation readback scheduled after echoes were suppressed.
let echoReconcileTimer = null;

// Bumped whenever a color_event notification is accepted and applied to the
// store. The reconciliation readback snapshots this counter and discards
// its response if a newer notification arrived while the GET was in flight,
// so an older readback can never overwrite newer pushed state.
let notificationRevision = 0;

export const useColorDataStore = defineStore("colorDataStore", {
  state: () => ({
    data: {
      raw: { r: 0, g: 0, b: 0, cw: 0, ww: 0 },
      hsv: { h: 0, s: 0, v: 0, ct: 0 },
    },
    status: storeStatus.LOADING,
    http_response_status: null,
    change_by: "load",
    websocketSubscribed: false,
    isInitialLoad: true,
  }),
  actions: {
    async fetchData() {
      console.log("colorDataStore before fetch:", this);
      this.status = storeStatus.LOADING;

      try {
        const { jsonData, error } = await apiService.fetchApi("color");
        if (error) {
          throw error;
        }
        console.log("color data fetched: ", jsonData);
        this.data = jsonData;
        this.status = storeStatus.READY;
        this.isInitialLoad = false;
        console.log("colorDataStore after fetch:", this);
      } catch (err) {
        this.status = storeStatus.ERROR;
        console.error("error fetching color data:", err);
        throw err;
      }

      if (!this.websocketSubscribed) {
        const ws = useWebSocket();

        ws.onNotification("color_event", (params) => {
          // Suppress echoes while we are actively sending slider updates
          // (and briefly after, to cover in-flight echoes): the device lags
          // behind the pointer and its echoes would overwrite the store with
          // stale values, making the thumb jitter under the user's finger.
          if (
            colorUpdateSender.busy ||
            Date.now() - colorUpdateSender.lastActivityAt < echoSuppressMs
          ) {
            console.log("ignoring color_event echo during slider interaction");
            // Don't lose the discarded state (our own fade result or an
            // external change): reconcile from the device once the sender
            // has drained and the suppression window has expired.
            this.scheduleEchoReconciliation();
            return;
          }
          this.change_by = "websocket";
          console.log("params: ", params);
          console.log("existing color data: ", this);
          if (params?.hsv) {
            console.log("updating hsv color data", JSON.stringify(params.hsv));
            const value = {
              h: Math.round(params.hsv.h * 100) / 100,
              s: Math.round(params.hsv.s * 100) / 100,
              v: Math.round(params.hsv.v * 100) / 100,
            };
            console.log("rounded hsv color:     ", JSON.stringify(value));
            console.log(
              "old hsv color          ",
              JSON.stringify(this.data.hsv),
            );
            this.data.hsv = value;
            console.log(
              "new hsv color          ",
              JSON.stringify(this.data.hsv),
            );
          } else if (params?.raw) {
            console.log("updating raw color data", params.raw);
            this.data.raw = params.raw;
          }

          console.log("color store updated by websocket message to ", this);
          notificationRevision++;
          this.change_by = null;
        });

        this.websocketSubscribed = true;
      }
    },
    /**
     * Schedules a one-shot readback after color_event echoes were suppressed
     * during a slider interaction. Fires once the coalesced sender has
     * drained and the suppression window has expired, then re-fetches the
     * authoritative color from the current controller so state discarded
     * during suppression (including external changes) is reconciled. Stale
     * results are rejected if new edits started or the controller switched
     * while the request was running.
     */
    scheduleEchoReconciliation() {
      if (echoReconcileTimer) {
        clearTimeout(echoReconcileTimer);
      }
      const delay =
        Math.max(
          0,
          colorUpdateSender.lastActivityAt + echoSuppressMs - Date.now(),
        ) + 50;
      echoReconcileTimer = setTimeout(async () => {
        echoReconcileTimer = null;
        // Still interacting? Try again once the sender has settled.
        if (
          colorUpdateSender.busy ||
          Date.now() - colorUpdateSender.lastActivityAt < echoSuppressMs
        ) {
          this.scheduleEchoReconciliation();
          return;
        }
        const controllerIp =
          useControllersStore().currentController?.ip_address;
        const activityAtRequest = colorUpdateSender.lastActivityAt;
        const revisionAtRequest = notificationRevision;
        try {
          const { jsonData, error } = await apiService.fetchApi("color");
          if (error) {
            throw error;
          }
          // Reject stale responses: controller switched, new edits started,
          // or a newer notification was applied while the readback was in
          // flight.
          if (
            useControllersStore().currentController?.ip_address !==
              controllerIp ||
            colorUpdateSender.busy ||
            colorUpdateSender.lastActivityAt !== activityAtRequest ||
            notificationRevision !== revisionAtRequest
          ) {
            return;
          }
          this.change_by = "websocket";
          this.data = jsonData;
          this.change_by = null;
          console.log("color store reconciled after echo suppression");
        } catch (err) {
          console.error("echo reconciliation readback failed:", err);
        }
      }, delay);
    },
    async updateData(field, value, options = {}) {
      console.log("updatData called, change by: ", this.change_by, field);
      if (this.change_by != "websocket" && this.change_by != "load") {
        const controllers = useControllersStore();
        console.log(
          "updateData for field: ",
          field,
          "value: ",
          JSON.stringify(value),
        );
        try {
          if (field === "hsv") {
            console.log("processing hsv update");

            value = {
              h: Math.round(value.h * 100) / 100,
              s: Math.round(value.s * 100) / 100,
              v: Math.round(value.v * 100) / 100,
              ct: value.ct,
            };

            console.log("updateData sanitized hsv", JSON.stringify(value));

            this.data.hsv = value;

            console.log(
              "store updateData for hsv, new store: ",
              JSON.stringify(this.data),
            );
          } else if (field === "raw") {
            console.log("processing raw update");
            console.log("raw update value: ", JSON.stringify(value));
            console.log("current raw data: ", JSON.stringify(this.data));
            // Merge every supplied channel (RawSection emits all channels);
            // keeping only one entry would silently drop the others.
            this.data.raw = Array.isArray(value)
              ? [...value]
              : { ...(this.data.raw || {}), ...value };
          } else {
            console.error("Invalid field in updateData: ", field);
          }

          let payload = {};
          payload[field] = value;
          console.log("color update payload: ", JSON.stringify(payload));
          console.log(
            "sending update to controller: ",
            controllers.currentController["ip_address"],
          );
          console.log("store updateData for hsv, before api call: ", this);
          // Coalesced + throttled: intermediate slider values are replaced
          // by newer ones; only the latest is sent, max one request in
          // flight. A final (slider release) value bypasses the throttle.
          // Mid-drag updates use the short cadence-matched fade; the final
          // value uses the controller's configured default fade time.
          const final = options.final === true;
          payload.fadeMs = final ? configDataStore().defaultFadeMs : sliderFadeMs;
          await colorUpdateSender.send(payload, {
            immediate: final,
          });
          console.log("store updateData for hsv, after api call: ", this);
        } catch (error) {
          console.error("Error in updateData method:", error);
        }
      }
    },
  },
});
