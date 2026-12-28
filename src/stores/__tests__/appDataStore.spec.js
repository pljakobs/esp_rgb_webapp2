import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";

// Mock storeConstants first (before any imports that use it)
vi.mock("../storeConstants.js", () => ({
  storeStatus: {
    IDLE: "idle",
    LOADING: "loading",
    READY: "ready",
    ERROR: "error",
    SYNCING: "syncing",
    SYNCED: "synced",
    store: {
      IDLE: "store-idle",
      LOADING: "store-loading",
      READY: "store-ready",
      ERROR: "store-error",
    },
    sync: {
      NOT_STARTED: "sync-not-started",
      RUNNING: "sync-running",
      COMPLETED: "sync-completed",
      FAILED: "sync-failed",
      ERROR: "sync-error",
    },
  },
  requestTimeout: 10000,
  retryDelay: 1000,
  sync_phases: [],
}));

// Mock dependencies
vi.mock("../controllersStore.js", () => ({
  useControllersStore: vi.fn(),
}));

vi.mock("../../services/api.js", () => ({
  apiService: {
    getData: vi.fn(),
    fetchApi: vi.fn(),
    getDataFromController: vi.fn(),
    updateDataOnController: vi.fn(),
  },
}));

vi.mock("../../services/tools.js", () => ({
  makeID: vi.fn(() => "test-id-" + Math.random().toString(36).substr(2, 9)),
  createAbortTimeout: vi.fn(() => ({
    controller: { abort: vi.fn() },
    signal: {},
    clear: vi.fn(),
  })),
  broadcastToControllers: vi.fn(async (controllers, operation, onProgress) => {
    let successCount = 0;
    let failureCount = 0;
    for (const controller of controllers) {
      try {
        await operation(controller);
        successCount++;
      } catch {
        failureCount++;
      }
      if (onProgress)
        onProgress(successCount + failureCount, controllers.length);
    }
    return { successCount, failureCount };
  }),
  getModifyPost: vi.fn(async (ipAddress, modifyFn) => {
    const existingData = { presets: [], scenes: [], groups: [] };
    const payload = await modifyFn(existingData);
    if (!payload) return { skipped: true, existingData };
    return { success: true, data: {} };
  }),
}));

const { useControllersStore } = await import("../controllersStore.js");
const { apiService } = await import("../../services/api.js");
const { convergence } = await import("../../services/convergence.js");
const { storeStatus } = await import("../storeConstants.js");
const { useAppDataStore } = await import("../appDataStore.js");

describe("AppDataStore", () => {
  let store;
  let mockControllersStore;
  let mockFetch;
  let originalFetch;

  beforeEach(() => {
    // Create fresh Pinia instance
    setActivePinia(createPinia());

    // Create fresh store instance
    store = useAppDataStore();

    // Mock controllers store
    mockControllersStore = {
      data: [
        { ip_address: "192.168.1.100", name: "Controller 1" },
        { ip_address: "192.168.1.101", name: "Controller 2" },
      ],
      currentController: { ip_address: "192.168.1.100", name: "Controller 1" },
    };
    useControllersStore.mockReturnValue(mockControllersStore);

    // Mock global fetch
    originalFetch = global.fetch;
    mockFetch = vi.fn();
    global.fetch = mockFetch;

    // Reset all mocks
    vi.clearAllMocks();

    // Default: ApiService writes succeed
    apiService.updateDataOnController.mockResolvedValue({
      jsonData: { status: "ok" },
      error: null,
      status: 200,
    });
    apiService.getDataFromController.mockResolvedValue({
      jsonData: { presets: [], scenes: [], groups: [], controllers: [] },
      error: null,
      status: 200,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe("Initial State", () => {
    it("should initialize with default state", () => {
      expect(store.data).toEqual({
        "last-color": {},
        presets: [],
        scenes: [],
        groups: [],
        controllers: [],
        "sync-lock": null,
      });
      expect(store.storeStatus).toBe(storeStatus.store.IDLE);
      expect(store.syncStatus).toBe(storeStatus.sync.NOT_STARTED);
      expect(store.abortSaveOperation).toBe(false);
    });

    it("should have correct initial getters", () => {
      expect(store.status).toBe(storeStatus.IDLE);
    });
  });

  describe("Status Mapping Getter", () => {
    it("should map LOADING store status", () => {
      store.storeStatus = storeStatus.store.LOADING;
      expect(store.status).toBe(storeStatus.LOADING);
    });

    describe("Manual synchronization", () => {
      it("allows another sync after a completed one and refreshes local data", async () => {
        store.syncStatus = storeStatus.sync.COMPLETED;
        store.storeStatus = storeStatus.store.READY;
        const synchronize = vi.spyOn(convergence, "syncAll").mockResolvedValue(true);
        const refresh = vi.spyOn(store, "fetchData").mockResolvedValue();
        try {
          expect(await store.synchronizeAllData()).toBe(true);
          expect(await store.synchronizeAllData()).toBe(true);
          expect(synchronize).toHaveBeenCalledTimes(2);
          expect(refresh).toHaveBeenCalledTimes(2);
        } finally {
          synchronize.mockRestore();
          refresh.mockRestore();
        }
      });

      it("reports failure when the current controller cannot be refreshed after sync", async () => {
        const synchronize = vi.spyOn(convergence, "syncAll").mockResolvedValue(true);
        apiService.getData.mockResolvedValue({ jsonData: null });
        try {
          expect(await store.synchronizeAllData()).toBe(false);
          expect(store.syncStatus).toBe(storeStatus.sync.FAILED);
          expect(store.storeStatus).toBe(storeStatus.store.ERROR);
        } finally {
          synchronize.mockRestore();
        }
      });
    });

    it("should map ERROR store status", () => {
      store.storeStatus = storeStatus.store.ERROR;
      expect(store.status).toBe(storeStatus.ERROR);
    });

    it("should map READY with RUNNING sync to SYNCING", () => {
      store.storeStatus = storeStatus.store.READY;
      store.syncStatus = storeStatus.sync.RUNNING;
      expect(store.status).toBe(storeStatus.SYNCING);
    });

    it("should map READY with COMPLETED sync to SYNCED", () => {
      store.storeStatus = storeStatus.store.READY;
      store.syncStatus = storeStatus.sync.COMPLETED;
      expect(store.status).toBe(storeStatus.SYNCED);
    });

    it("should map READY without sync to READY", () => {
      store.storeStatus = storeStatus.store.READY;
      store.syncStatus = storeStatus.sync.NOT_STARTED;
      expect(store.status).toBe(storeStatus.READY);
    });
  });

  describe("fetchData", () => {
    it("should fetch data successfully", async () => {
      const mockData = {
        presets: [
          {
            id: "preset1",
            name: "Test Preset",
            color: { hsv: { h: 180, s: 100, v: 75 } },
          },
        ],
        scenes: [],
        groups: [],
        "last-color": { hsv: { h: 120, s: 80, v: 90 } },
        "sync-lock": null,
      };

      apiService.getData.mockResolvedValueOnce({
        jsonData: mockData,
        error: null,
      });

      await store.fetchData();

      expect(store.storeStatus).toBe(storeStatus.store.READY);
      expect(store.data.presets).toEqual(mockData.presets);
      expect(store.data["last-color"]).toEqual(mockData["last-color"]);
      expect(apiService.getData).toHaveBeenCalled();
    });

    it("replaces data when reloading after a controller switch", async () => {
      store.data.presets = [{ id: "old-controller-preset", name: "Old" }];
      const newControllerData = {
        presets: [{ id: "new-controller-preset", name: "New" }],
        scenes: [],
        groups: [],
        controllers: [],
        "last-color": {},
        "sync-lock": null,
      };
      apiService.getData.mockResolvedValueOnce({
        jsonData: newControllerData,
        error: null,
      });

      await store.fetchData({ replace: true });

      expect(store.data).toEqual(newControllerData);
    });

    it("should handle fetch errors", async () => {
      apiService.getData.mockResolvedValueOnce({
        jsonData: null,
        error: new Error("Network error"),
      });

      await store.fetchData();

      expect(store.storeStatus).toBe(storeStatus.store.ERROR);
    });

    it("should set loading status during fetch", async () => {
      apiService.getData.mockImplementationOnce(async () => {
        expect(store.storeStatus).toBe(storeStatus.store.LOADING);
        return { jsonData: { presets: [], scenes: [] }, error: null };
      });

      await store.fetchData();
    });

    it("strips deleting/deleted tombstones from scenes and groups", async () => {
      const mockData = {
        presets: [],
        scenes: [
          { id: "scene-live", name: "Live" },
          { id: "scene-deleting", name: "Deleting", status: "deleting" },
          { id: "scene-deleted", name: "Deleted", status: "deleted" },
        ],
        groups: [
          { id: "group-live", name: "Live" },
          { id: "group-deleting", name: "Deleting", status: "deleting" },
        ],
        controllers: [],
        "last-color": {},
        "sync-lock": null,
      };
      apiService.getData.mockResolvedValueOnce({
        jsonData: mockData,
        error: null,
      });

      await store.fetchData();

      expect(store.data.scenes.map((s) => s.id)).toEqual(["scene-live"]);
      expect(store.data.groups.map((g) => g.id)).toEqual(["group-live"]);
    });
  });

  describe("deletePreset", () => {
    beforeEach(() => {
      store.data.presets = [
        { id: "preset1", name: "Preset 1" },
        { id: "preset2", name: "Preset 2" },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok" }),
      });
    });

    it("should delete preset from all controllers", async () => {
      const preset = { id: "preset1", name: "Preset 1" };

      await store.deletePreset(preset);

      // Presets are controller-local: one delete POST to the current controller
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        { "presets[id=preset1]": [] },
        expect.objectContaining({ timeout: 5000, atomic: true }),
      );
    });

    it("should remove preset from local store", async () => {
      const preset = { id: "preset1", name: "Preset 1" };

      expect(store.data.presets).toHaveLength(2);

      await store.deletePreset(preset);

      expect(store.data.presets).toHaveLength(1);
      expect(
        store.data.presets.find((p) => p.id === "preset1"),
      ).toBeUndefined();
    });

    it("should call progress callback during delete", async () => {
      const preset = { id: "preset1", name: "Preset 1" };
      const progressCallback = vi.fn();

      await store.deletePreset(preset, progressCallback);

      expect(progressCallback).toHaveBeenCalled();
    });

    it("should have abort mechanism available", async () => {

      // Verify abort flag can be set
      store.abortSaveOperation = false;
      expect(store.abortSaveOperation).toBe(false);

      store.abortSaveOperation = true;
      expect(store.abortSaveOperation).toBe(true);

      // Reset
      store.abortSaveOperation = false;
    });
  });

  describe("saveScene", () => {
    beforeEach(() => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          presets: [],
          scenes: [],
        }),
      });
    });

    it("should require scene to have an ID", async () => {
      const sceneWithId = {
        id: "test-scene-id",
        name: "New Scene",
        items: [{ id: "preset1", t: 1000 }],
      };

      await store.saveScene(sceneWithId);

      // Scene should maintain its ID after save
      expect(sceneWithId.id).toBe("test-scene-id");
    });

    it("should add timestamp to scene", async () => {
      const scene = {
        id: "test-scene",
        name: "Test Scene",
        items: [],
      };

      const beforeTs = Date.now();
      await store.saveScene(scene);
      const afterTs = Date.now();

      expect(scene.ts).toBeGreaterThanOrEqual(beforeTs);
      expect(scene.ts).toBeLessThanOrEqual(afterTs);
    });

    it("should handle scene with multiple items", async () => {
      const scene = {
        id: "test-scene",
        name: "Test Scene",
        items: [
          { id: "preset1", t: 1000 },
          { id: "preset2", t: 2000 },
          { id: "preset3", t: 3000 },
        ],
      };

      await store.saveScene(scene);

      expect(scene.items).toHaveLength(3);
    });
  });

  describe("deleteScene", () => {
    let tombstonesSpy;

    beforeEach(() => {
      store.data.scenes = [
        { id: "scene1", name: "Scene 1", items: [] },
        { id: "scene2", name: "Scene 2", items: [] },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok" }),
      });

      // Default to legacy firmware so the existing purge assertions hold.
      tombstonesSpy = vi
        .spyOn(convergence, "areTombstonesSupported")
        .mockResolvedValue({ supported: false });
    });

    afterEach(() => {
      tombstonesSpy.mockRestore();
    });

    it("should delete scene from all controllers", async () => {
      const scene = { id: "scene1", name: "Scene 1", items: [] };

      await store.deleteScene(scene);

      // One delete POST per controller with an IP address
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        { "scenes[id=scene1]": [] },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.101",
        { "scenes[id=scene1]": [] },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
    });

    it("should remove scene from local store", async () => {
      const scene = { id: "scene1", name: "Scene 1" };

      expect(store.data.scenes).toHaveLength(2);

      await store.deleteScene(scene);

      expect(store.data.scenes).toHaveLength(1);
      expect(store.data.scenes.find((s) => s.id === "scene1")).toBeUndefined();
    });

    it("should write a deleting tombstone when tombstones are supported", async () => {
      tombstonesSpy.mockResolvedValue({ supported: true });
      const scene = { id: "scene1", name: "Scene 1", items: [] };

      await store.deleteScene(scene);

      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        {
          "scenes[id=scene1]": expect.objectContaining({
            id: "scene1",
            status: "deleting",
          }),
        },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.101",
        {
          "scenes[id=scene1]": expect.objectContaining({
            id: "scene1",
            status: "deleting",
          }),
        },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
    });

    it("should still remove the scene locally when tombstoning", async () => {
      tombstonesSpy.mockResolvedValue({ supported: true });
      const scene = { id: "scene1", name: "Scene 1" };

      await store.deleteScene(scene);

      expect(store.data.scenes.find((s) => s.id === "scene1")).toBeUndefined();
    });
  });

  describe("deleteGroup", () => {
    let tombstonesSpy;

    beforeEach(() => {
      store.data.groups = [
        { id: "group1", name: "Group 1" },
        { id: "group2", name: "Group 2" },
      ];

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok" }),
      });

      tombstonesSpy = vi
        .spyOn(convergence, "areTombstonesSupported")
        .mockResolvedValue({ supported: false });
    });

    afterEach(() => {
      tombstonesSpy.mockRestore();
    });

    it("should purge the group from all controllers on legacy firmware", async () => {
      const group = { id: "group1", name: "Group 1" };

      await store.deleteGroup(group);

      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        { "groups[id=group1]": [] },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.101",
        { "groups[id=group1]": [] },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
    });

    it("should remove group from local store", async () => {
      const group = { id: "group1", name: "Group 1" };

      expect(store.data.groups).toHaveLength(2);

      await store.deleteGroup(group);

      expect(store.data.groups).toHaveLength(1);
      expect(store.data.groups.find((g) => g.id === "group1")).toBeUndefined();
    });

    it("should write a deleting tombstone when tombstones are supported", async () => {
      tombstonesSpy.mockResolvedValue({ supported: true });
      const group = { id: "group1", name: "Group 1" };

      await store.deleteGroup(group);

      expect(apiService.updateDataOnController).toHaveBeenCalledWith(
        "192.168.1.100",
        {
          "groups[id=group1]": expect.objectContaining({
            id: "group1",
            status: "deleting",
          }),
        },
        expect.objectContaining({ timeout: 8000, atomic: true }),
      );
    });
  });

});
