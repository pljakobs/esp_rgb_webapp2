import { defineStore } from "pinia";
import { effectScope, watch } from "vue";
import { useControllersStore } from "./controllersStore";
import { infoDataStore } from "./infoDataStore";
import { apiService } from "src/services/api";
import { supportsVirtualLights, lightProfile, validateLightConfiguration } from "src/services/virtualLights";
import { createCoalescedSender } from "src/services/coalescedSender";
import { sliderFadeMs, sliderRasterMs } from "./storeConstants";
import { configDataStore } from "./configDataStore";

const clone = (value) => JSON.parse(JSON.stringify(value));
const unwrap = ({ jsonData, error }) => {
  if (error) throw new Error(typeof jsonData?.error === "string" && jsonData.error ? jsonData.error : error.message || "Controller request failed.");
  if (jsonData?.success === false) throw new Error(jsonData.error || "Controller rejected the request.");
  return jsonData;
};

export const useVirtualLightsStore = defineStore("virtualLights", {
  state: () => ({
    controllerIp: null,
    firmwareVersion: null,
    info: null,
    deviceSoc: null,
    configuration: null,
    catalog: null,
    selectedId: null,
    color: {},
    loading: false,
    colorLoading: false,
    powerSaving: false,
    saving: false,
    error: null,
    loadToken: 0,
    colorToken: 0,
    started: false,
  }),
  getters: {
    enabled() {
      return this.controllerIp === useControllersStore().currentController?.ip_address && supportsVirtualLights(this.info, this.firmwareVersion);
    },
    lights: (state) => state.configuration?.lights ?? [],
    compatibleBoards: (state) => {
      const soc = state.deviceSoc?.toLowerCase();
      return state.catalog?.boards?.filter((board) => board.soc?.toLowerCase() === soc) ?? [];
    },
    selectedLight() { return this.lights.find((light) => light.id === this.selectedId) ?? null; },
    profile() { return lightProfile(this.selectedLight); },
    isOn: (state) => {
      if (typeof state.color?.hsv?.v === "number") return state.color.hsv.v > 0;
      const raw = state.color?.raw;
      if (raw && typeof raw === "object") {
        const values = Object.values(raw).filter((value) => typeof value === "number");
        if (values.length) return values.some((value) => value > 0);
      }
      return null;
    },
  },
  actions: {
    start() {
      if (this.started) return;
      this.started = true;
      const controllers = useControllersStore();
      const info = infoDataStore();
      const scope = effectScope(true);
      scope.run(() => watch(
        [() => controllers.currentController?.ip_address, () => info.data?.app?.git_version],
        () => this.load(),
        { immediate: true, flush: "sync" },
      ));
      const dispose = this.$dispose;
      this.$dispose = () => {
        scope.stop();
        dispose();
      };
    },
    async load() {
      const controller = { ...useControllersStore().currentController };
      const selectedId = controller.ip_address === this.controllerIp ? this.selectedId : null;
      const token = ++this.loadToken;
      ++this.colorToken;
      this.controllerIp = controller.ip_address;
      this.firmwareVersion = null;
      this.info = null;
      this.deviceSoc = null;
      this.configuration = null;
      this.catalog = null;
      this.selectedId = selectedId;
      this.color = {};
      this.error = null;
      this.loading = true;
      this.saving = false;
      this.powerSaving = false;
      this.colorLoading = false;
      const current = () => token === this.loadToken && controller.ip_address === useControllersStore().currentController?.ip_address;
      try {
        if (!controller.ip_address) return;
        const info = unwrap(await apiService.getInfo(controller));
        if (!current()) return;
        this.info = info;
        this.firmwareVersion = info?.app?.git_version ?? info?.git_version;
        this.deviceSoc = info?.device?.soc ?? info?.soc ?? null;
        if (!supportsVirtualLights(info, this.firmwareVersion)) return;
        const config = unwrap(await apiService.getConfig(controller));
        if (!current()) return;
        if (!Array.isArray(config?.hardware?.configuration?.lights)) throw new Error("Virtual-light configuration is unavailable.");
        this.configuration = config.hardware.configuration;
        const catalog = unwrap(await apiService.fetchApi("catalog", controller));
        if (!current()) return;
        this.catalog = catalog;
        const selectedLight = this.lights.find((light) => light.id === selectedId)
          ?? this.lights.find((light) => light.is_default);
        this.selectedId = selectedLight?.id ?? null;
        await this.fetchColor();
      } catch (error) {
        if (current()) this.error = error.message;
      } finally {
        if (current()) this.loading = false;
      }
    },
    async selectLight(id) {
      if (!this.enabled || !this.lights.some((light) => light.id === id)) return;
      this.selectedId = id;
      this.error = null;
      this.color = {};
      await this.fetchColor();
    },
    async fetchColor() {
      const light = this.selectedLight;
      const controller = { ...useControllersStore().currentController };
      const token = ++this.colorToken;
      if (!this.enabled || !light) return;
      this.colorLoading = true;
      const current = () => token === this.colorToken && this.enabled && this.selectedId === light.id && controller.ip_address === this.controllerIp;
      try {
        const color = unwrap(await apiService.fetchApi(`color?light=${light.index}`, controller));
        if (current()) this.color = color;
      } catch (error) {
        if (current()) this.error = error.message;
      } finally {
        if (current()) this.colorLoading = false;
      }
    },
    async sendColor(color, options = {}) {
      const light = this.selectedLight;
      if (!this.enabled || !light || this.loading || this.saving || this.powerSaving) return;
      const controller = { ...useControllersStore().currentController };
      const token = this.loadToken;
      // The firmware only interpolates with cmd "fade" (default "solid"
      // steps). Mid-drag updates use a short fade matching the throttled
      // send cadence so the light glides between updates; the release/final
      // value (and non-slider changes) use the controller's configured
      // default fade time.
      const fadeMs =
        options.final === true ? configDataStore().defaultFadeMs : sliderFadeMs;
      const body = { ...clone(color), cmd: "fade", t: fadeMs };
      this.error = null;
      // Apply the requested value optimistically so dependent UI (preset
      // snapshots, power/isOn state) reflects it right away; the deferred
      // readback below only reconciles it once the fade has completed.
      this.color = clone(color);
      // Coalesce rapid slider updates: at most one POST in flight, stale
      // intermediate values are dropped, the latest value is always sent and
      // the color readback only happens once the drag has settled. A final
      // (slider release) value bypasses the throttle window.
      this._colorSender ??= createCoalescedSender(
        async (update, { hasPending }) => {
          try {
            unwrap(await apiService.fetchApi(`color?light=${update.light.index}`, update.controller, { method: "POST", body: update.body }));
            // Don't read back immediately: the device is still fading, so a
            // fast readback would return an intermediate color that would be
            // fed back into the sliders. Reconcile after the fade completes.
            if (!hasPending()) this._scheduleColorReadback(update);
          } catch (error) {
            if (update.token === this.loadToken && this.enabled) this.error = error.message;
          }
        },
        { minIntervalMs: sliderRasterMs },
      );
      return this._colorSender.send({ light, controller, token, body, fadeMs }, { immediate: options.final === true });
    },
    // Deferred post-send readback: waits until the requested fade has
    // finished (plus margin), keeping the requested value authoritative in
    // the meantime, and rechecks that no newer update is pending and the
    // same controller/light is still selected before applying the result.
    _scheduleColorReadback(update) {
      if (this._colorReadbackTimer) clearTimeout(this._colorReadbackTimer);
      this._colorReadbackTimer = setTimeout(async () => {
        this._colorReadbackTimer = null;
        if (this._colorSender?.busy) return; // newer edit took over; its drain reschedules
        if (update.token !== this.loadToken || this.selectedId !== update.light.id || !this.enabled) return;
        if (update.controller.ip_address !== useControllersStore().currentController?.ip_address) return;
        await this.fetchColor();
      }, (update.fadeMs ?? sliderFadeMs) + 150);
    },
    async setPower(on) {
      const light = this.selectedLight;
      if (!this.enabled || !light || this.loading || this.colorLoading || this.saving || this.powerSaving) return;
      const controller = { ...useControllersStore().currentController };
      const token = this.loadToken;
      this.powerSaving = true;
      this.error = null;
      try {
        const command = on ? apiService.setOn : apiService.setOff;
        unwrap(await command.call(apiService, { light: light.index, light_id: light.id }, controller));
        if (token === this.loadToken && this.selectedId === light.id && this.enabled) await this.fetchColor();
      } catch (error) {
        if (token === this.loadToken && this.selectedId === light.id && this.enabled) this.error = error.message;
      } finally {
        if (token === this.loadToken) this.powerSaving = false;
      }
    },
    async apply(configuration) {
      if (!this.enabled || !this.configuration || this.loading || this.saving) throw new Error("Light configuration is not ready.");
      const controller = { ...useControllersStore().currentController };
      const token = this.loadToken;
      const original = JSON.stringify(this.configuration);
      const candidate = clone(configuration);
      if (!this.deviceSoc) throw new Error("Controller SoC is unavailable.");
      candidate.soc = this.deviceSoc;
      const savedBoard = candidate.board_profile;
      const board = savedBoard?.id === candidate.board_id && savedBoard?.revision === candidate.board_revision && savedBoard?.soc === candidate.soc
        ? savedBoard
        : this.compatibleBoards.find((entry) => entry.id === candidate.board_id && entry.revision === candidate.board_revision);
      if (candidate.board_id && !board) throw new Error("Selected board profile is unavailable. Select the board again.");
      if (board) candidate.board_profile = clone(board);
      const errors = validateLightConfiguration(candidate, board);
      if (errors.length) throw new Error(errors.join("\n"));
      this.saving = true;
      ++this.colorToken;
      try {
        const latest = unwrap(await apiService.getConfig(controller));
        if (token !== this.loadToken || !this.enabled) throw new Error("Controller changed; configuration was not sent.");
        if (JSON.stringify(latest?.hardware?.configuration) !== original) throw new Error("Configuration changed on the controller. Reload before applying.");
        candidate.revision = (candidate.revision ?? 0) + 1;
        unwrap(await apiService.fetchApi("config", controller, { method: "POST", atomic: true, body: { hardware: { configuration: candidate } } }));
        const readback = unwrap(await apiService.getConfig(controller));
        if (token !== this.loadToken || !this.enabled) return;
        if (!Array.isArray(readback?.hardware?.configuration?.lights)) throw new Error("Configuration readback failed.");
        this.configuration = readback.hardware.configuration;
        this.error = null;
        if (!this.lights.some((light) => light.id === this.selectedId)) {
          this.selectedId = null;
          this.color = {};
        } else {
          await this.fetchColor();
        }
      } finally {
        if (token === this.loadToken) {
          this.saving = false;
          this.colorLoading = false;
        }
      }
    },
  },
});