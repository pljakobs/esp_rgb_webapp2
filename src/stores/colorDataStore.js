import { defineStore } from "pinia";
import { storeStatus, sliderFadeMs } from "./storeConstants";
import { useControllersStore } from "./controllersStore";
import useWebSocket from "src/services/websocket.js";
import { apiService } from "src/services/api.js";
import { createCoalescedSender } from "src/services/coalescedSender.js";

// Merge rule for coalesced color payloads: partial raw updates (e.g. only
// { r: … }) accumulate so a quick move across two channel sliders loses
// neither channel; everything else is replaced by the newest value.
const mergeColorPayload = (previous, next) => {
  if (
    previous?.raw &&
    next?.raw &&
    !Array.isArray(previous.raw) &&
    !Array.isArray(next.raw)
  ) {
    return { raw: { ...previous.raw, ...next.raw } };
  }
  return next;
};

// While a slider is dragged this keeps at most one POST in flight, drops
// stale intermediate values and always sends the latest one, throttled to
// ~12 updates/s. Without this every slider tick was enqueued serially in
// the ApiService per-controller queue, causing tens of seconds of backlog.
const colorUpdateSender = createCoalescedSender(
  async (payload) => {
    try {
      // Send as a short fade ("t", ms) instead of an instantaneous step so
      // the light glides between throttled slider updates; the firmware's
      // default "single" queue policy makes each fade supersede the previous.
      const { jsonData, error } = await apiService.postColorData({
        ...payload,
        t: sliderFadeMs,
      });
      if (error) {
        throw error;
      }
      console.log("color update request sent successfully:", jsonData);
    } catch (error) {
      console.error("There was a problem with the color update:", error);
    }
  },
  { minIntervalMs: 80, merge: mergeColorPayload },
);

// Ignore device color echoes for this long after the last send activity:
// they report already-superseded values and would otherwise yank the
// slider thumb (and the light) backwards during/right after a drag.
const echoSuppressMs = 400;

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
        const { jsonData, error } = await apiService.getColorData();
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
          this.change_by = null;
        });

        this.websocketSubscribed = true;
      }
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
            const [[key, val]] = Object.entries(value);
            console.log("key: ", key, " value: ", val);
            console.log("initializing raw data if necessary");
            this.data.raw = this.data.raw || {};
            this.data.raw[key] = val;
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
          await colorUpdateSender.send(payload, {
            immediate: options.final === true,
          });
          console.log("store updateData for hsv, after api call: ", this);
        } catch (error) {
          console.error("Error in updateData method:", error);
        }
      }
    },
  },
});
