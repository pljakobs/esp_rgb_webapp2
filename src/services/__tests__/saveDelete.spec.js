import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("src/stores/controllersStore", () => ({
  useControllersStore: vi.fn(),
}));

vi.mock("src/services/tools", () => ({
  makeID: vi.fn(() => "ctrl-12345678"),
}));

vi.mock("src/services/api", () => ({
  apiService: {
    getDataFromController: vi.fn(),
    updateDataOnController: vi.fn(),
  },
}));

const { useControllersStore } = await import("src/stores/controllersStore");
const { apiService } = await import("src/services/api");
const { saveItem, savePreset, deleteItem } = await import(
  "../saveDelete.js"
);

describe("saveDelete", () => {
  let store;

  const controller = { ip_address: "192.168.1.100", name: "Controller 1" };

  beforeEach(() => {
    vi.clearAllMocks();

    useControllersStore.mockReturnValue({
      data: [controller],
      currentController: controller,
    });

    store = {
      data: { presets: [], scenes: [], groups: [] },
      deletePreset: vi.fn(),
      deleteScene: vi.fn(),
      deleteGroup: vi.fn(),
    };

    apiService.getDataFromController.mockResolvedValue({
      jsonData: { presets: [] },
      error: null,
      status: 200,
    });
    apiService.updateDataOnController.mockResolvedValue({
      jsonData: { status: "ok" },
      error: null,
      status: 200,
    });
  });

  describe("saveItem", () => {
    it("appends a new item when the controller does not have it", async () => {
      const item = { id: "p1", name: "Preset 1" };

      const result = await saveItem(store, "preset", item);

      expect(result).toBe(true);
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        { "presets[]": [item] },
        expect.objectContaining({ timeout: 5000, atomic: true }),
      );
      expect(store.data.presets).toContain(item);
    });

    it("updates an existing item via sparse selector", async () => {
      const item = { id: "p1", name: "Preset 1", ts: Date.now() };
      store.data.presets = [{ ...item }];
      apiService.getDataFromController.mockResolvedValue({
        jsonData: { presets: [{ id: "p1", name: "Old", ts: 1 }] },
        error: null,
        status: 200,
      });

      await saveItem(store, "preset", item);

      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        { "presets[id=p1]": item },
        expect.objectContaining({ atomic: true }),
      );
    });

    it("skips the write when the controller already has a newer item", async () => {
      // saveItem stamps ts = Date.now(), so the remote copy must be newer
      // than "now" to exercise the skip path.
      const item = { id: "p1", name: "Preset 1" };
      apiService.getDataFromController.mockResolvedValue({
        jsonData: {
          presets: [{ id: "p1", name: "Newer", ts: Date.now() + 60_000 }],
        },
        error: null,
        status: 200,
      });

      const result = await saveItem(store, "preset", item);

      expect(result).toBe(true);
      expect(apiService.updateDataOnController).not.toHaveBeenCalled();
      // Local store is still updated
      expect(store.data.presets).toContain(item);
    });

    it("skips a controller whose data cannot be read", async () => {
      apiService.getDataFromController.mockResolvedValue({
        jsonData: null,
        error: { status: 500 },
        status: 500,
      });
      const progress = vi.fn();

      const result = await saveItem(store, "preset", { id: "p1" }, progress);

      expect(result).toBe(true);
      expect(apiService.updateDataOnController).not.toHaveBeenCalled();
      expect(progress).toHaveBeenCalledWith(1, 1);
    });

    it("returns false when the write fails", async () => {
      apiService.updateDataOnController.mockResolvedValue({
        jsonData: null,
        error: { message: "HTTP 500", status: 500 },
        status: 500,
      });

      const result = await saveItem(store, "preset", { id: "p1" });

      expect(result).toBe(false);
      expect(store.data.presets).toHaveLength(0);
    });

    it("skips controllers without an IP address", async () => {
      useControllersStore.mockReturnValue({
        data: [{ name: "No IP" }, controller],
        currentController: controller,
      });
      const progress = vi.fn();

      await saveItem(store, "preset", { id: "p1" }, progress);

      expect(apiService.getDataFromController).toHaveBeenCalledTimes(1);
      expect(progress).toHaveBeenCalledTimes(2);
    });
  });

  describe("savePreset", () => {
    it("strips favorite before syncing and restores it locally", async () => {
      const item = { id: "p1", name: "Fav", favorite: true };

      const result = await savePreset(store, item);

      expect(result).toBe(true);
      const sentPayload =
        apiService.updateDataOnController.mock.calls[0][1]["presets[]"][0];
      expect(sentPayload.favorite).toBeUndefined();
      expect(store.data.presets[0].favorite).toBe(true);
    });
  });

  describe("deleteItem", () => {
    it("delegates to the matching store method", async () => {
      const item = { id: "s1" };

      await deleteItem(store, "scene", item, () => {});

      expect(store.deleteScene).toHaveBeenCalledWith(item, expect.any(Function));
      expect(store.deletePreset).not.toHaveBeenCalled();
      expect(store.deleteGroup).not.toHaveBeenCalled();
    });

    it("throws for unknown item types", async () => {
      await expect(deleteItem(store, "widget", {})).rejects.toThrow(
        "Unknown item type: widget",
      );
    });
  });
});