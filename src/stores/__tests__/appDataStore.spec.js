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
    getAppData: vi.fn(),
    fetchApi: vi.fn(),
  },
}));

vi.mock("../../services/api.js", () => ({
  apiService: {
    getData: vi.fn(),
    getAppData: vi.fn(),
    fetchApi: vi.fn(),
    getDataFromController: vi.fn(),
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
const { syncService } = await import("../../services/syncService.js");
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
        const synchronize = vi.spyOn(syncService, "synchronizeData").mockResolvedValue(true);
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
        const synchronize = vi.spyOn(syncService, "synchronizeData").mockResolvedValue(true);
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

});
