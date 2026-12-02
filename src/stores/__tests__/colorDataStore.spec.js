import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const mocks = vi.hoisted(() => ({
  api: { postColorData: vi.fn(), getColorData: vi.fn() },
}));
vi.mock("src/services/api.js", () => ({ apiService: mocks.api }));
vi.mock("../controllersStore", () => ({
  useControllersStore: () => ({ currentController: { ip_address: "device" } }),
}));
vi.mock("src/services/websocket.js", () => ({
  default: () => ({ onNotification: vi.fn() }),
}));

import { useColorDataStore } from "../colorDataStore";
import { configDataStore } from "../configDataStore";

describe("colorDataStore fade time selection", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mocks.api.postColorData.mockResolvedValue({
      jsonData: { success: true },
      error: null,
    });
  });

  it("sends mid-drag updates with the cadence fade and final updates with the controller default", async () => {
    configDataStore().data = { color: { default_fade_ms: 500 } };
    const store = useColorDataStore();
    store.change_by = "component";

    await store.updateData("hsv", { h: 10, s: 20, v: 30, ct: 0 });
    expect(mocks.api.postColorData).toHaveBeenLastCalledWith({
      hsv: { h: 10, s: 20, v: 30, ct: 0 },
      cmd: "fade",
      t: 100,
    });

    await store.updateData(
      "hsv",
      { h: 10, s: 20, v: 40, ct: 0 },
      { final: true },
    );
    expect(mocks.api.postColorData).toHaveBeenLastCalledWith({
      hsv: { h: 10, s: 20, v: 40, ct: 0 },
      cmd: "fade",
      t: 500,
    });
  });

  it("falls back to the local cadence fade when the controller provides no default", async () => {
    const store = useColorDataStore();
    store.change_by = "component";
    await store.updateData("raw", { r: 512 }, { final: true });
    expect(mocks.api.postColorData).toHaveBeenLastCalledWith({
      raw: { r: 512 },
      cmd: "fade",
      t: 100,
    });
  });
});
