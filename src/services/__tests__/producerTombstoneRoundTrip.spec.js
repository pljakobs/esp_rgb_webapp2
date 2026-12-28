import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";

/**
 * Round-trip (producer -> consumer) regression test for issue #376.
 *
 * The producer side (appDataStore.deleteScene/deleteGroup) must write a
 * `deleting` tombstone instead of hard-purging, and the consumer side
 * (convergence.syncAll) must let that tombstone win so a controller holding a
 * stale live copy can never resurrect the deleted item on its next sync.
 *
 * Unlike convergence.spec.js (which seeds tombstones by hand), this spec drives
 * the delete through the real producer store and the resurrection check through
 * the real convergence module, wired together over an in-memory fleet.
 */

// Mock storeConstants first (appDataStore reads it at action time).
vi.mock("../../stores/storeConstants.js", () => ({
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

vi.mock("../../stores/controllersStore.js", () => ({
  useControllersStore: vi.fn(),
}));

vi.mock("../api.js", () => ({
  apiService: {
    getHosts: vi.fn(),
    getInfo: vi.fn(),
    getData: vi.fn(),
    getDataFromController: vi.fn(),
    updateDataOnController: vi.fn(),
  },
}));

vi.mock("../../stores/infoDataStore.js", () => ({
  infoDataStore: vi.fn(() => ({ data: { app: { git_version: "5.3.0" } } })),
}));

// tools.js pulls in appDataStore + quasar (import cycle); stub the two helpers
// the delete path uses.
vi.mock("../tools.js", () => ({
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
      if (onProgress) onProgress(successCount + failureCount, controllers.length);
    }
    return { successCount, failureCount };
  }),
  getModifyPost: vi.fn(),
}));

const { useControllersStore } = await import("../../stores/controllersStore.js");
const { apiService } = await import("../api.js");
const { convergence, ITEM_STATUS } = await import("../convergence.js");
const { useAppDataStore } = await import("../../stores/appDataStore.js");

const clone = (value) => JSON.parse(JSON.stringify(value));

const hosts = [
  { id: "one", hostname: "one", ip_address: "192.0.2.1", visible: true },
  { id: "two", hostname: "two", ip_address: "192.0.2.2", visible: true },
];

const scene = (id, ts, extra = {}) => ({
  id,
  name: `Scene ${id}`,
  group_id: "group",
  ts,
  settings: [],
  ...extra,
});

const group = (id, ts, extra = {}) => ({
  id,
  name: `Group ${id}`,
  ts,
  controller_ids: ["one"],
  ...extra,
});

/**
 * In-memory fleet behind the apiService seam. Sparse payloads are applied the
 * way firmware cfgdb does (append for `key[]`, upsert/purge for `key[id=X]`).
 */
function createFleet(overrides = {}) {
  const fleet = {
    "192.0.2.1": {
      scenes: [],
      groups: [],
      controllers: [],
      "sync-lock": null,
      ...overrides["192.0.2.1"],
    },
    "192.0.2.2": {
      scenes: [],
      groups: [],
      controllers: [],
      "sync-lock": null,
      ...overrides["192.0.2.2"],
    },
  };
  const offline = new Set(overrides.offline || []);

  apiService.getHosts.mockResolvedValue({ jsonData: { hosts: clone(hosts) } });
  apiService.getInfo.mockImplementation(async ({ ip_address }) => {
    if (offline.has(ip_address)) return { error: new Error("Offline") };
    return { jsonData: { app: { git_version: "5.3.0" } } };
  });
  apiService.getData.mockImplementation(async () => ({
    jsonData: clone(fleet["192.0.2.1"]),
  }));
  apiService.getDataFromController.mockImplementation(async (ip) => {
    if (offline.has(ip)) return { error: new Error("Offline") };
    return { jsonData: clone(fleet[ip]) };
  });
  apiService.updateDataOnController.mockImplementation(async (ip, payload) => {
    if (offline.has(ip)) return { error: new Error("Offline") };
    for (const [key, value] of Object.entries(payload)) {
      if (key === "sync-lock") {
        fleet[ip]["sync-lock"] = clone(payload["sync-lock"]);
        continue;
      }
      const [collection, qualifier] = key.split("[");
      if (qualifier === "]") {
        fleet[ip][collection].push(...clone(value));
      } else {
        const id = qualifier.replace("id=", "").replace("]", "");
        if (Array.isArray(value) && value.length === 0) {
          fleet[ip][collection] = fleet[ip][collection].filter(
            (item) => String(item.id) !== id,
          );
        } else {
          const index = fleet[ip][collection].findIndex(
            (item) => String(item.id) === id,
          );
          // Firmware upserts: an id-keyed write inserts when missing.
          if (index >= 0) fleet[ip][collection][index] = clone(value);
          else fleet[ip][collection].push(clone(value));
        }
      }
    }
    return { jsonData: { success: true } };
  });

  return fleet;
}

describe("producer tombstone round-trip (issue #376)", () => {
  let store;
  let fleet;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});

    fleet = createFleet();

    // Both controllers are known to the app and run status-capable firmware.
    useControllersStore.mockReturnValue({
      currentController: { id: "one", ip_address: "192.0.2.1" },
      data: [
        { id: "one", hostname: "one", ip_address: "192.0.2.1", visible: true },
        { id: "two", hostname: "two", ip_address: "192.0.2.2", visible: true },
      ],
    });

    store = useAppDataStore();
    store.data.scenes = [];
    store.data.groups = [];

    // The delete path refreshes via fetchData in its finally block; keep it a
    // no-op so the test drives convergence.syncAll explicitly.
    vi.spyOn(store, "fetchData").mockResolvedValue();
    vi.spyOn(convergence, "sleep").mockResolvedValue();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a stale controller does not resurrect a scene deleted through the producer", async () => {
    // Both controllers hold the live scene.
    fleet["192.0.2.1"].scenes = [scene("s", 100)];
    fleet["192.0.2.2"].scenes = [scene("s", 100)];
    store.data.scenes = [scene("s", 100)];

    // Producer delete: a `deleting` tombstone is written, not a hard purge.
    await store.deleteScene(scene("s", 100));

    expect(fleet["192.0.2.1"].scenes).toHaveLength(1);
    expect(fleet["192.0.2.1"].scenes[0].status).toBe(ITEM_STATUS.DELETING);
    expect(fleet["192.0.2.2"].scenes).toHaveLength(1);
    expect(fleet["192.0.2.2"].scenes[0].status).toBe(ITEM_STATUS.DELETING);

    // Simulate a controller that missed the tombstone (e.g. it was briefly
    // unreachable during the delete): it still holds the pre-delete live copy.
    fleet["192.0.2.2"].scenes = [scene("s", 100)];

    // On the next sync the tombstone must win: the stale controller receives
    // the tombstone instead of re-exporting its live copy.
    expect(await convergence.syncAll()).toBe(true);
    expect(fleet["192.0.2.2"].scenes).toHaveLength(1);
    expect(fleet["192.0.2.2"].scenes[0].status).toBe(ITEM_STATUS.DELETING);

    // A final sync completes the tombstone: the scene is purged everywhere and
    // never resurrected.
    expect(await convergence.syncAll()).toBe(true);
    expect(fleet["192.0.2.1"].scenes).toEqual([]);
    expect(fleet["192.0.2.2"].scenes).toEqual([]);
  });

  it("a stale controller does not resurrect a group deleted through the producer", async () => {
    fleet["192.0.2.1"].groups = [group("g", 100)];
    fleet["192.0.2.2"].groups = [group("g", 100)];
    store.data.groups = [group("g", 100)];

    await store.deleteGroup(group("g", 100));

    expect(fleet["192.0.2.1"].groups).toHaveLength(1);
    expect(fleet["192.0.2.1"].groups[0].status).toBe(ITEM_STATUS.DELETING);
    expect(fleet["192.0.2.2"].groups).toHaveLength(1);
    expect(fleet["192.0.2.2"].groups[0].status).toBe(ITEM_STATUS.DELETING);

    // Stale controller still holds the pre-delete live copy.
    fleet["192.0.2.2"].groups = [group("g", 100)];

    expect(await convergence.syncAll()).toBe(true);
    expect(fleet["192.0.2.2"].groups).toHaveLength(1);
    expect(fleet["192.0.2.2"].groups[0].status).toBe(ITEM_STATUS.DELETING);

    expect(await convergence.syncAll()).toBe(true);
    expect(fleet["192.0.2.1"].groups).toEqual([]);
    expect(fleet["192.0.2.2"].groups).toEqual([]);
  });
});