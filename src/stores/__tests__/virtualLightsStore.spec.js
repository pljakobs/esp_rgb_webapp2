import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, reactive } from "vue";
import { flushPromises } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({ controllers: { currentController: { ip_address: "192.168.29.69" } }, info: { data: null }, api: { getInfo: vi.fn(), getConfig: vi.fn(), fetchApi: vi.fn(), setOn: vi.fn(), setOff: vi.fn() } }));
vi.mock("../controllersStore", () => ({ useControllersStore: () => mocks.controllers }));
vi.mock("../infoDataStore", () => ({ infoDataStore: () => mocks.info }));
vi.mock("src/services/api", () => ({ apiService: mocks.api }));
import { useVirtualLightsStore } from "../virtualLightsStore";
import { configDataStore } from "../configDataStore";

const configuration = () => ({ revision: 0, lights: [{ id: "desk", index: 3, name: "Desk", type: "SINGLE", pins: [5], is_default: true }], soc: "esp32c3", board_id: "", buttons: [], buses: [] });
const response = (jsonData) => ({ jsonData, error: null });

beforeEach(() => {
  setActivePinia(createPinia());
  vi.resetAllMocks();
  mocks.controllers = reactive({ currentController: { ip_address: "192.168.29.69" } });
  mocks.info = reactive({ data: { device: { soc: "esp32" }, app: { git_version: "V5.1.0-6-develop" } } });
  mocks.api.getInfo.mockResolvedValue(response({ device: { soc: "esp32" }, app: { git_version: "V5.1.0-6-develop" } }));
  mocks.api.getConfig.mockImplementation(async () => response({ hardware: { configuration: configuration() } }));
  mocks.api.fetchApi.mockImplementation(async (endpoint) => response(endpoint === "catalog" ? { boards: [], templates: [] } : { raw: [0] }));
});

describe("Controller-scoped virtual lights", () => {
  it("derives power state from HSV and indexed or named raw output", () => {
    const store = useVirtualLightsStore();
    expect(store.isOn).toBeNull();
    store.color = { hsv: { v: 0 } };
    expect(store.isOn).toBe(false);
    store.color = { hsv: { v: 0.1 } };
    expect(store.isOn).toBe(true);
    store.color = { raw: [0, 3] };
    expect(store.isOn).toBe(true);
    store.color = { raw: { r: 0, ww: 0 } };
    expect(store.isOn).toBe(false);
  });

  it("sends selected-light power commands and reads back the controller state", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    mocks.api.setOn.mockResolvedValue(response({ success: true }));
    mocks.api.fetchApi.mockResolvedValue(response({ raw: [255] }));
    await store.setPower(true);
    expect(mocks.api.setOn).toHaveBeenCalledWith(
      { light: 3, light_id: "desk" }, { ip_address: "192.168.29.69" },
    );
    expect(store.isOn).toBe(true);
    mocks.api.setOff.mockResolvedValue(response({ success: true }));
    mocks.api.fetchApi.mockResolvedValue(response({ raw: [0] }));
    await store.setPower(false);
    expect(mocks.api.setOff).toHaveBeenCalledWith(
      { light: 3, light_id: "desk" }, { ip_address: "192.168.29.69" },
    );
    expect(store.isOn).toBe(false);
  });

  it("surfaces power command failures without changing the displayed state", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    mocks.api.setOn.mockResolvedValue({ jsonData: null, error: { message: "Unavailable" } });
    await store.setPower(true);
    expect(store.error).toBe("Unavailable");
    expect(store.isOn).toBe(false);
    expect(store.powerSaving).toBe(false);
  });

  it("does not apply an old light's power response to a newly selected light", async () => {
    let resolveOn;
    mocks.api.getConfig.mockResolvedValue(response({
      hardware: {
        configuration: {
          ...configuration(),
          lights: [
            ...configuration().lights,
            { id: "other", index: 4, name: "Other", type: "SINGLE", pins: [4] },
          ],
        },
      },
    }));
    mocks.api.setOn.mockReturnValue(new Promise((resolve) => { resolveOn = resolve; }));
    const store = useVirtualLightsStore();
    await store.load();
    const pending = store.setPower(true);
    await store.selectLight("other");
    mocks.api.fetchApi.mockClear();
    resolveOn(response({ success: true }));
    await pending;
    expect(store.selectedId).toBe("other");
    expect(mocks.api.fetchApi).not.toHaveBeenCalled();
    expect(store.powerSaving).toBe(false);
  });

  const boardProfile = () => ({
    id: "deca", revision: 1, name: "Deca", soc: "esp32", reserved_gpios: [18],
    implemented_pins: [{ id: "output", label: "Output", gpio: 5, allowed_functions: ["light.pwm"] }],
  });

  it("persists the selected catalog profile with the configuration", async () => {
    const board = boardProfile();
    mocks.api.fetchApi.mockImplementation(async (endpoint) => response(endpoint === "catalog" ? { boards: [board] } : { success: true }));
    const store = useVirtualLightsStore();
    await store.load();
    const draft = { ...configuration(), board_id: board.id, board_revision: board.revision };
    mocks.api.getConfig.mockResolvedValueOnce(response({ hardware: { configuration: configuration() } }))
      .mockResolvedValueOnce(response({ hardware: { configuration: { ...draft, soc: "esp32", revision: 1, board_profile: board } } }));
    await store.apply(draft);
    expect(mocks.api.fetchApi).toHaveBeenCalledWith("config", expect.anything(),
      expect.objectContaining({ body: { hardware: { configuration: expect.objectContaining({ board_profile: board }) } } }));
    expect(store.configuration.board_profile).toEqual(board);
  });

  it("preserves the saved profile when editing lights even if the catalog changes", async () => {
    const board = boardProfile();
    const original = { ...configuration(), soc: "esp32", board_id: board.id, board_revision: board.revision, board_profile: board };
    mocks.api.getConfig.mockResolvedValue(response({ hardware: { configuration: original } }));
    const store = useVirtualLightsStore();
    await store.load();
    const draft = JSON.parse(JSON.stringify(original));
    draft.lights[0].name = "Renamed";
    await store.apply(draft);
    expect(mocks.api.fetchApi).toHaveBeenCalledWith("config", expect.anything(),
      expect.objectContaining({ body: { hardware: { configuration: expect.objectContaining({ board_profile: board }) } } }));
    expect(original.lights[0].name).toBe("Desk");
  });

  it("rejects a selected board without a matching profile", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    await expect(store.apply({ ...configuration(), board_id: "missing", board_revision: 1 })).rejects.toThrow("profile is unavailable");
    expect(mocks.api.fetchApi).not.toHaveBeenCalledWith("config", expect.anything(), expect.anything());
  });

  it("filters board choices by the reported SoC rather than stale configuration", async () => {
    mocks.api.fetchApi.mockResolvedValue(response({
      boards: [
        { id: "mini", name: "QuinLED An-Penta-Mini", soc: "esp32c3", revision: 1 },
        { id: "deca", name: "QuinLED An-Penta-Deca", soc: "esp32", revision: 1 },
      ],
      templates: [],
    }));
    const store = useVirtualLightsStore();
    await store.load();
    expect(store.configuration.soc).toBe("esp32c3");
    expect(store.deviceSoc).toBe("esp32");
    expect(store.compatibleBoards.map((board) => board.id)).toEqual(["deca"]);
  });

  const twoLights = () => ({
    ...configuration(),
    lights: [
      ...configuration().lights,
      { id: "pink", index: 0, name: "Pink", type: "SINGLE", pins: [4], is_default: false },
    ],
  });

  it("does not reload or reset selection on runtime updates or same-address controller refreshes", async () => {
    mocks.api.getConfig.mockImplementation(async () => response({ hardware: { configuration: twoLights() } }));
    const store = useVirtualLightsStore();
    store.start();
    await flushPromises();
    await store.selectLight("pink");
    const token = store.loadToken;
    mocks.api.getInfo.mockClear();
    mocks.api.getConfig.mockClear();
    mocks.api.fetchApi.mockClear();

    for (const uptime of [10, 20, 30]) {
      mocks.info.data = { ...mocks.info.data, runtime: { uptime } };
      mocks.controllers.currentController = { ...mocks.controllers.currentController, name: "Refreshed" };
      await flushPromises();
      expect(store.selectedId).toBe("pink");
      expect(store.loadToken).toBe(token);
    }

    expect(mocks.api.getInfo).not.toHaveBeenCalled();
    expect(mocks.api.getConfig).not.toHaveBeenCalled();
    expect(mocks.api.fetchApi).not.toHaveBeenCalled();

    const updatedInfo = { device: { soc: "esp32" }, app: { git_version: "V5.1.0-7-develop" } };
    mocks.api.getInfo.mockResolvedValue(response(updatedInfo));
    mocks.info.data = updatedInfo;
    await flushPromises();
    expect(mocks.api.getInfo).toHaveBeenCalledTimes(1);
    expect(store.firmwareVersion).toBe("V5.1.0-7-develop");
    expect(store.selectedId).toBe("pink");
    expect(mocks.api.fetchApi).toHaveBeenLastCalledWith("color?light=0", { ip_address: "192.168.29.69", name: "Refreshed" });
    store.$dispose();
  });

  it("preserves an existing selection on reload and falls back to default when it is removed", async () => {
    mocks.api.getConfig.mockImplementation(async () => response({ hardware: { configuration: twoLights() } }));
    const store = useVirtualLightsStore();
    await store.load();
    await store.selectLight("pink");
    await store.load();
    expect(store.selectedId).toBe("pink");

    mocks.api.getConfig.mockResolvedValue(response({ hardware: { configuration: configuration() } }));
    await store.load();
    expect(store.selectedId).toBe("desk");
  });

  it("selects the new controller's default rather than reusing a matching light ID", async () => {
    mocks.api.getConfig.mockImplementation(async () => response({ hardware: { configuration: twoLights() } }));
    const store = useVirtualLightsStore();
    await store.load();
    await store.selectLight("pink");
    mocks.controllers.currentController = { ip_address: "other-controller" };
    await store.load();
    expect(store.selectedId).toBe("desk");
  });

  it("keeps firmware switching active after the first component scope is disposed", async () => {
    const componentScope = effectScope();
    const store = useVirtualLightsStore();
    componentScope.run(() => store.start());
    await flushPromises();
    expect(store.enabled).toBe(true);
    componentScope.stop();
    mocks.api.getInfo.mockResolvedValue(response({ git_version: "V5.0-417-develop" }));
    mocks.controllers.currentController = { ip_address: "legacy" };
    await flushPromises();
    expect(store.enabled).toBe(false);
    expect(store.firmwareVersion).toBe("V5.0-417-develop");
    store.$dispose();
  });

  it("does not issue advanced reads on 5.0", async () => {
    mocks.api.getInfo.mockResolvedValue(response({ app: { git_version: "V5.0-417-develop" } }));
    const store = useVirtualLightsStore();
    await store.load();
    expect(store.enabled).toBe(false);
    expect(mocks.api.getConfig).not.toHaveBeenCalled();
    expect(mocks.api.fetchApi).not.toHaveBeenCalled();
  });
  it("enables virtual lights on 5.2 via the capability flag, not the version string", async () => {
    mocks.api.getInfo.mockResolvedValue(response({ device: { soc: "esp32" }, app: { git_version: "V5.2.0-1-experimental" }, rgbww: { preset_light_favorites: true } }));
    const store = useVirtualLightsStore();
    await store.load();
    expect(store.enabled).toBe(true);
    expect(mocks.api.getConfig).toHaveBeenCalled();
  });
  it("stays legacy when the capability flag is false even on a 5.2 version string", async () => {
    mocks.api.getInfo.mockResolvedValue(response({ app: { git_version: "V5.2.0-1-experimental" }, rgbww: { preset_light_favorites: false } }));
    const store = useVirtualLightsStore();
    await store.load();
    expect(store.enabled).toBe(false);
    expect(mocks.api.getConfig).not.toHaveBeenCalled();
  });
  it("routes reads and writes by persistent index and explicit controller", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    expect(store.selectedId).toBe("desk");
    await store.sendColor({ raw: [0] });
    expect(mocks.api.fetchApi).toHaveBeenCalledWith("color?light=3", { ip_address: "192.168.29.69" }, { method: "POST", body: { raw: [0], cmd: "fade", t: 10 } });
    // Requested value is applied optimistically; the readback only
    // reconciles after the fade completes.
    expect(store.color).toEqual({ raw: [0] });
  });
  it("uses the drag cadence fade mid-drag and the controller default fade on final sends", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    configDataStore().data = { color: { default_fade_ms: 650 } };
    mocks.api.fetchApi.mockClear();
    await store.sendColor({ raw: [10] });
    expect(mocks.api.fetchApi.mock.calls[0][2].body).toMatchObject({ cmd: "fade", t: 10 });
    await store.sendColor({ raw: [20] }, { final: true });
    const finalCall = mocks.api.fetchApi.mock.calls.find((call) => call[2]?.body?.raw?.[0] === 20);
    expect(finalCall[2].body).toMatchObject({ cmd: "fade", t: 650 });
  });
  it("ignores stale responses after switching to a 5.0 controller", async () => {
    let resolveInfo;
    mocks.api.getInfo.mockImplementationOnce(() => new Promise((resolve) => { resolveInfo = resolve; }));
    const store = useVirtualLightsStore();
    const oldLoad = store.load();
    mocks.controllers.currentController = { ip_address: "legacy" };
    mocks.api.getInfo.mockResolvedValue(response({ git_version: "V5.0-417-develop" }));
    await store.load();
    resolveInfo(response({ app: { git_version: "V5.1.0-6-develop" } }));
    await oldLoad;
    expect(store.enabled).toBe(false);
    expect(store.lights).toEqual([]);
    expect(mocks.api.fetchApi).not.toHaveBeenCalled();
  });
  it("preserves active assignments on rejected writes", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    const board = boardProfile();
    store.catalog.boards = [board];
    const draft = { ...configuration(), board_id: board.id, board_revision: board.revision };
    draft.lights[0].name = "Renamed";
    mocks.api.fetchApi.mockResolvedValue({ error: { message: "Rejected" } });
    await expect(store.apply(draft)).rejects.toThrow("Rejected");
    expect(store.configuration.lights[0].name).toBe("Desk");
    expect(store.saving).toBe(false);
  });
  it("shows the firmware error on failed color reads and refreshes it after applying", async () => {
    const store = useVirtualLightsStore();
    mocks.api.fetchApi.mockImplementation(async (endpoint) => endpoint === "catalog"
      ? response({ boards: [], templates: [] })
      : { jsonData: { error: "Configured light is not initialized" }, error: { message: "HTTP 400" } });
    await store.load();
    expect(store.error).toBe("Configured light is not initialized");
    const board = boardProfile();
    store.catalog.boards = [board];
    const draft = { ...configuration(), board_id: board.id, board_revision: board.revision, lights: [{ ...configuration().lights[0], name: "Renamed" }] };
    mocks.api.getConfig.mockResolvedValueOnce(response({ hardware: { configuration: configuration() } }))
      .mockResolvedValueOnce(response({ hardware: { configuration: draft } }));
    mocks.api.fetchApi.mockResolvedValue(response({ raw: [0] }));
    await store.apply(draft);
    expect(store.error).toBeNull();
    expect(store.color).toEqual({ raw: [0] });
  });
  it("submits one candidate and adopts readback only after acceptance", async () => {
    const store = useVirtualLightsStore();
    await store.load();
    const board = boardProfile();
    store.catalog.boards = [board];
    const draft = { ...configuration(), board_id: board.id, board_revision: board.revision };
    draft.lights[0].name = "Renamed";
    mocks.api.getConfig.mockResolvedValueOnce(response({ hardware: { configuration: configuration() } })).mockResolvedValueOnce(response({ hardware: { configuration: { ...draft, revision: 1 } } }));
    await store.apply(draft);
    expect(mocks.api.fetchApi).toHaveBeenCalledWith("config", { ip_address: "192.168.29.69" }, expect.objectContaining({ atomic: true, body: { hardware: { configuration: { ...draft, soc: "esp32", revision: 1, board_profile: board } } } }));
    expect(store.configuration.lights[0].name).toBe("Renamed");
    expect(draft.revision).toBe(0);
  });
});