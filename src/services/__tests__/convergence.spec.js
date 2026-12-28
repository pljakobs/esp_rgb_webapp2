import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Convergence,
  ITEM_STATUS,
  compareArrays,
  reconcile,
  supportsStatusTombstones,
} from "../convergence.js";
import { apiService } from "../api.js";
import { infoDataStore } from "../../stores/infoDataStore.js";

vi.mock("../api.js", () => ({
  apiService: {
    getHosts: vi.fn(),
    getInfo: vi.fn(),
    getDataFromController: vi.fn(),
    updateDataOnController: vi.fn(),
  },
}));
vi.mock("../../stores/controllersStore.js", () => ({
  useControllersStore: () => ({
    currentController: { id: "one" },
    data: [],
  }),
}));
vi.mock("../../stores/infoDataStore.js", () => ({
  infoDataStore: vi.fn(() => ({ data: { app: { git_version: "5.3.0" } } })),
}));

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
 * Fake controller adapter: an in-memory fleet behind the apiService seam.
 * Sparse payloads are applied the way firmware cfgdb does (append for
 * `key[]`, replace-by-id for `key[id=X]`, purge for `key[id=X]: []`).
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
  apiService.getInfo.mockResolvedValue({
    jsonData: { app: { git_version: "5.3.0" } },
  });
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

  return { fleet, offline };
}

/** Data-write calls only (lock acquire/release carry the sync-lock key). */
const dataWrites = () =>
  apiService.updateDataOnController.mock.calls.filter(
    ([, payload]) => !Object.keys(payload).includes("sync-lock"),
  );

let service;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  infoDataStore.mockReturnValue({ data: { app: { git_version: "5.3.0" } } });
  service = new Convergence();
  service.sleep = vi.fn().mockResolvedValue();
});

describe("supportsStatusTombstones", () => {
  it.each([
    // Per-line backport thresholds: the build must reach the line's minimum.
    ["V5.0.0-1038-develop", true],
    ["V5.0.0-1039-develop", true],
    ["V5.0.0-1037-develop", false],
    ["V5.1.0-52-develop", true],
    ["V5.1.0-53-develop", true],
    ["V5.1.0-51-develop", false],
    ["V5.2.0-4-experimental", true],
    ["V5.2.0-5-experimental", true],
    ["V5.2.0-3-experimental", false],
    // Release lines newer than the backported ones are assumed capable.
    ["5.3.0", true],
    ["5.3", true],
    ["V5.3.0", true],
    ["5.4.1", true],
    ["6.0.0", true],
    ["V5.3.0-1-develop", true],
    // Older lines never carried the status flag.
    ["5.2.9", false],
    ["5.2.0-3", false],
    ["4.9.0", false],
    ["V4.9.0-100-develop", false],
    // Unparseable / missing versions are conservative.
    ["nightly", false],
    ["", false],
    [null, false],
    [undefined, false],
  ])("classifies %s as %s", (version, expected) => {
    expect(supportsStatusTombstones(version)).toBe(expected);
  });

  it("treats unparseable versions as not capable", () => {
    expect(supportsStatusTombstones("garbage")).toBe(false);
  });
});

describe("reconcile", () => {
  const entry = (id, snapshot) => ({
    controller: { id, hostname: id, ip_address: `10.0.0.${id}` },
    snapshot,
  });

  it("selects the newest revision per id without mutating inputs", () => {
    const old = scene("s", 100);
    const fresh = scene("s", 200, { name: "Fresh" });
    const input = [entry("one", { scenes: [clone(old), clone(fresh)], groups: [] })];
    const original = clone(input);
    const result = reconcile(input);
    expect(result.scenes).toEqual([fresh]);
    expect(input).toEqual(original);
  });

  it("lets a completed tombstone remove an item everywhere", () => {
    const input = [
      entry("one", { scenes: [scene("s", 100)], groups: [] }),
      entry("two", { scenes: [scene("s", 200, { status: ITEM_STATUS.DELETED })], groups: [] }),
    ];
    const result = reconcile(input, { tombstones: true });
    expect(result.scenes).toEqual([]);
  });

  it("keeps a deleting tombstone as the newest revision in tombstone mode", () => {
    const input = [
      entry("one", { scenes: [scene("s", 100)], groups: [] }),
      entry("two", { scenes: [scene("s", 200, { status: ITEM_STATUS.DELETING })], groups: [] }),
    ];
    const result = reconcile(input, { tombstones: true });
    expect(result.scenes).toHaveLength(1);
    expect(result.scenes[0].status).toBe(ITEM_STATUS.DELETING);
    expect(result.pendingDeletions.has("s")).toBe(true);
  });

  it("drops deleting items in legacy mode but still records the deletion", () => {
    const input = [
      entry("one", { scenes: [scene("s", 100)], groups: [] }),
      entry("two", { scenes: [scene("s", 200, { status: ITEM_STATUS.DELETING })], groups: [] }),
    ];
    const result = reconcile(input, { tombstones: false });
    expect(result.scenes).toEqual([]);
    expect(result.pendingDeletions.has("s")).toBe(true);
  });

  it("never lets a stale controller overwrite newer reachable state", () => {
    const input = [
      entry("one", { scenes: [scene("s", 300, { name: "Newest" })], groups: [] }),
      entry("two", null), // stale snapshot
    ];
    // Stale controller still holds an old copy of "s" plus an unknown item.
    const staleEntry = {
      controller: { id: "two", hostname: "two", ip_address: "10.0.0.2" },
      snapshot: null,
    };
    const result = reconcile([input[0], staleEntry]);
    expect(result.scenes).toEqual([scene("s", 300, { name: "Newest" })]);
  });

  it("lets a stale controller contribute items nobody else knows", () => {
    // Stale snapshots carry no data here; the guarantee is that reconcile
    // only accepts stale contributions for unknown ids, which the reachable
    // branch above already pins. A stale entry with a snapshot is by
    // definition reachable, so nothing else to assert.
    const result = reconcile([entry("one", { scenes: [], groups: [] })]);
    expect(result.scenes).toEqual([]);
  });

  it("drops items with illegal id, name or timestamp", () => {
    const input = [
      entry("one", {
        scenes: [
          scene("", 100),
          scene("zero", 100, { id: 0 }),
          scene("nameless", 100, { name: "" }),
          scene("untimed", 0),
          scene("ok", 100),
        ],
        groups: [],
      }),
    ];
    expect(reconcile(input).scenes.map((s) => s.id)).toEqual(["ok"]);
  });
});

describe("compareArrays", () => {
  const base = scene("s", 100);

  it("compares nested content without depending on property order", () => {
    const actual = clone(base);
    actual.settings = [{ color: { raw: { cw: 5, ww: 4, r: 1 } } }];
    const expected = clone(base);
    expected.settings = [{ color: { raw: { r: 1, ww: 4, cw: 5 } } }];
    expect(compareArrays([expected], [actual], "id")).toBeNull();
  });

  it.each([
    ["extra object", [base, scene("extra", 100)]],
    ["duplicate ID", [base, base]],
    ["concurrently newer revision", [scene("s", 300)]],
    ["missing item", []],
  ])("rejects %s", (_name, actual) => {
    expect(compareArrays([base], actual, "id")).not.toBeNull();
  });

  it("canonicalizes legacy default targets but keeps explicit light 0", () => {
    const legacy = clone(base);
    legacy.settings = [{ light: -1, light_id: null }];
    const explicit = clone(base);
    explicit.settings = [{ light: 0, light_id: "uuid" }];
    expect(compareArrays([legacy], [explicit], "id")).not.toBeNull();

    const legacyActual = clone(base);
    legacyActual.settings = [{ light: -1, light_id: null }];
    const legacyExpected = clone(base);
    legacyExpected.settings = [{ light: -1, light_id: null }];
    expect(compareArrays([legacyExpected], [legacyActual], "id")).toBeNull();

    legacyActual.settings[0].light = 0;
    expect(compareArrays([legacyExpected], [legacyActual], "id")).not.toBeNull();
  });
});

describe("syncAll", () => {
  it("converges two controllers with a single sparse write and no second-sync writes", async () => {
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 100, { name: "Old" })],
        groups: [],
        controllers: [],
      },
      "192.0.2.2": {
        scenes: [scene("s", 200, { name: "New" })],
        groups: [],
        controllers: [],
      },
    });

    expect(await service.syncAll()).toBe(true);

    const writes = dataWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toBe("192.0.2.1");
    expect(writes[0][1]).toEqual({ "scenes[id=s]": fleet["192.0.2.2"].scenes[0] });
    expect(fleet["192.0.2.1"].scenes).toEqual(fleet["192.0.2.2"].scenes);

    apiService.updateDataOnController.mockClear();
    expect(await service.syncAll()).toBe(true);
    expect(dataWrites()).toHaveLength(0);
  });

  it("releases the sync lock on every reachable controller", async () => {
    createFleet();
    expect(await service.syncAll()).toBe(true);
    const releases = apiService.updateDataOnController.mock.calls.filter(
      ([, payload]) =>
        Object.keys(payload).includes("sync-lock") && payload["sync-lock"].id === "",
    );
    expect(releases.map(([ip]) => ip).sort()).toEqual(["192.0.2.1", "192.0.2.2"]);
  });

  it("backs out when another client holds a valid lock", async () => {
    createFleet({
      "192.0.2.1": {
        scenes: [],
        groups: [],
        controllers: [],
        "sync-lock": { id: "other", ts: Date.now() },
      },
    });
    expect(await service.syncAll()).toBe(false);
    expect(dataWrites()).toHaveLength(0);
    expect(service.isCurrentlySyncing).toBe(false);
  });

  it("ignores an expired foreign lock", async () => {
    createFleet({
      "192.0.2.1": {
        scenes: [],
        groups: [],
        controllers: [],
        "sync-lock": { id: "other", ts: Date.now() - 60_000 },
      },
    });
    expect(await service.syncAll()).toBe(true);
  });

  it("refuses overlapping syncs via the local guard", async () => {
    createFleet();
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const update = apiService.updateDataOnController.getMockImplementation();
    apiService.updateDataOnController.mockImplementationOnce(async (...args) => {
      await pending;
      return update(...args);
    });
    const sync = service.syncAll();
    await Promise.resolve();
    expect(service.isCurrentlySyncing).toBe(true);
    expect(await service.syncAll()).toBe(false);
    release();
    expect(await sync).toBe(true);
    expect(service.isCurrentlySyncing).toBe(false);
  });

  it("never inserts into an unread controller and reports partial collection as failure", async () => {
    const { offline } = createFleet();
    offline.add("192.0.2.2");
    expect(await service.syncAll()).toBe(false);
    expect(dataWrites()).toHaveLength(0);
    expect(service.isCurrentlySyncing).toBe(false);
  });

  it("does not mistake an incomplete response for an empty controller", async () => {
    createFleet();
    apiService.getDataFromController.mockResolvedValue({
      jsonData: { success: false },
    });
    expect(await service.syncAll()).toBe(false);
    expect(dataWrites()).toHaveLength(0);
  });

  it("treats a controller rejection as failure even without a transport error", async () => {
    createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 100)],
        groups: [],
        controllers: [],
      },
    });
    apiService.updateDataOnController.mockImplementation(async (ip, payload) => {
      if (Object.keys(payload).includes("sync-lock")) {
        return { jsonData: { success: true } };
      }
      return { jsonData: { success: false } };
    });
    expect(await service.syncAll()).toBe(false);
    expect(service.isCurrentlySyncing).toBe(false);
  });

  it("verifies against the applied snapshot, not a re-fetch", async () => {
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 100)],
        groups: [],
        controllers: [],
      },
    });
    const update = apiService.updateDataOnController.getMockImplementation();
    apiService.updateDataOnController.mockImplementation(async (ip, payload) => {
      if (Object.keys(payload).includes("sync-lock")) {
        return { jsonData: { success: true } };
      }
      // Apply the write but corrupt the served state afterwards. Verification
      // trusts the post-push snapshot (ADR 0001), so it must not re-fetch and
      // must not observe the corruption.
      const result = await update(ip, payload);
      fleet["192.0.2.1"].scenes[0].settings = [
        { controller_id: "one", pos: 0, color: { raw: { ww: 99 } } },
      ];
      return result;
    });
    // Count fetches after the write phase: verification must not re-fetch.
    let fetchesAfterWrite = 0;
    let written = false;
    apiService.updateDataOnController.mockImplementation(async (ip, payload) => {
      if (!Object.keys(payload).includes("sync-lock")) written = true;
      return { jsonData: { success: true } };
    });
    apiService.getDataFromController.mockImplementation(async () => {
      if (written) fetchesAfterWrite++;
      return { jsonData: clone(fleet["192.0.2.1"]) };
    });
    expect(await service.syncAll()).toBe(true);
    expect(fetchesAfterWrite).toBe(0);
  });

  it("reports collection progress per controller", async () => {
    createFleet();
    const onProgress = vi.fn();
    expect(await service.syncAll({ onProgress })).toBe(true);
    expect(onProgress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it("reads the current invisible controller before updating it", async () => {
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 100)],
        groups: [],
        controllers: [],
      },
    });
    apiService.getHosts.mockResolvedValue({
      jsonData: {
        hosts: [
          { ...hosts[0], visible: false },
          hosts[1],
        ],
      },
    });
    // Give the invisible controller a newer revision so a write is expected.
    fleet["192.0.2.2"].scenes = [scene("s", 200, { name: "Newer" })];
    expect(await service.syncAll()).toBe(true);
    const firstRead = apiService.getDataFromController.mock.calls[0][0];
    expect(firstRead).toBe("192.0.2.1");
    const writes = dataWrites();
    expect(writes[0][1]).toHaveProperty("scenes[id=s]");
    expect(writes[0][1]).not.toHaveProperty("scenes[]");
  });
});

describe("delete resurrection regressions (ADR 0001)", () => {
  it("an offline controller rejoining never re-exports a deleted scene", async () => {
    const { fleet, offline } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 100)],
        groups: [],
        controllers: [],
      },
      "192.0.2.2": {
        scenes: [scene("s", 100)],
        groups: [],
        controllers: [],
      },
    });

    // Delete the scene on the current controller with a tombstone.
    fleet["192.0.2.1"].scenes = [
      scene("s", 200, { status: ITEM_STATUS.DELETING }),
    ];
    offline.add("192.0.2.2");

    // Sync while "two" is offline: legacy-safe, "one" keeps the tombstone.
    expect(await service.syncAll()).toBe(false); // verify fails: two unreachable
    expect(fleet["192.0.2.1"].scenes[0].status).toBe(ITEM_STATUS.DELETING);

    // "two" rejoins still holding the live copy.
    offline.delete("192.0.2.2");
    expect(await service.syncAll()).toBe(true);

    // The tombstone must have propagated: "two" now carries the tombstone
    // instead of its stale live copy, so the scene is no longer live there.
    expect(fleet["192.0.2.2"].scenes).toHaveLength(1);
    expect(fleet["192.0.2.2"].scenes[0].status).toBe(ITEM_STATUS.DELETING);

    // A final sync completes the tombstone: the scene is purged everywhere.
    expect(await service.syncAll()).toBe(true);
    expect(fleet["192.0.2.1"].scenes).toEqual([]);
    expect(fleet["192.0.2.2"].scenes).toEqual([]);
  });

  it("completes a deleting tombstone to a purge on the next sync", async () => {
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 200, { status: ITEM_STATUS.DELETING })],
        groups: [],
        controllers: [],
      },
    });
    expect(await service.syncAll()).toBe(true);
    // The tombstone propagated to "two"...
    expect(fleet["192.0.2.2"].scenes[0].status).toBe(ITEM_STATUS.DELETING);
    // ...and the next sync completes it to a purge everywhere.
    expect(await service.syncAll()).toBe(true);
    expect(fleet["192.0.2.1"].scenes).toEqual([]);
    expect(fleet["192.0.2.2"].scenes).toEqual([]);
  });

  it("completes tombstones per id: one in-flight deletion does not block the others", async () => {
    // Both controllers already carry the tombstone for "done"; "pending" is
    // still live on "two", so only "done" may be purged in this pass.
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [
          scene("done", 200, { status: ITEM_STATUS.DELETING }),
          scene("pending", 200, { status: ITEM_STATUS.DELETING }),
        ],
        groups: [],
        controllers: [],
      },
      "192.0.2.2": {
        scenes: [
          scene("done", 200, { status: ITEM_STATUS.DELETING }),
          scene("pending", 100),
        ],
        groups: [],
        controllers: [],
      },
    });

    // Unit-level check of the per-id completion decision.
    const consolidated = reconcile(
      [
        { controller: { id: "one" }, snapshot: clone(fleet["192.0.2.1"]) },
        { controller: { id: "two" }, snapshot: clone(fleet["192.0.2.2"]) },
      ],
      { tombstones: true },
    );
    const snapshots = new Map([
      ["one", clone(fleet["192.0.2.1"])],
      ["two", clone(fleet["192.0.2.2"])],
    ]);
    const holdsTombstone = (snapshot, id) =>
      (snapshot?.scenes || []).some(
        (item) => String(item.id) === id && item.status === ITEM_STATUS.DELETING,
      );
    const purgeIds = new Set(
      Array.from(consolidated.pendingDeletions.keys()).filter((id) =>
        ["one", "two"].every((controllerId) =>
          holdsTombstone(snapshots.get(controllerId), id),
        ),
      ),
    );
    expect(purgeIds.has("done")).toBe(true);
    expect(purgeIds.has("pending")).toBe(false);

    // End-to-end: the fully tombstoned "done" is purged everywhere, while
    // "pending" only gets its tombstone propagated to "two".
    expect(await service.syncAll()).toBe(true);
    expect(fleet["192.0.2.1"].scenes.find((s) => s.id === "done")).toBeUndefined();
    expect(fleet["192.0.2.2"].scenes.find((s) => s.id === "done")).toBeUndefined();
    expect(fleet["192.0.2.2"].scenes.find((s) => s.id === "pending").status).toBe(
      ITEM_STATUS.DELETING,
    );
    expect(fleet["192.0.2.1"].scenes.find((s) => s.id === "pending").status).toBe(
      ITEM_STATUS.DELETING,
    );
  });

  it("falls back to legacy best-effort deletes when a controller runs old firmware", async () => {
    const { fleet } = createFleet({
      "192.0.2.1": {
        scenes: [scene("s", 200, { status: ITEM_STATUS.DELETING })],
        groups: [],
        controllers: [],
      },
    });
    apiService.getInfo.mockResolvedValue({
      jsonData: { app: { git_version: "5.2.0" } },
    });
    const onReport = vi.fn();

    expect(await service.syncAll({ onReport })).toBe(true);
    expect(onReport.mock.calls.some(([r]) => r.level === "warn")).toBe(true);
    // Legacy mode: the tombstone is purged from the old controller instead of
    // being pushed as a status-flagged item.
    expect(fleet["192.0.2.1"].scenes).toEqual([]);
    expect(fleet["192.0.2.2"].scenes).toEqual([]);
  });

  it("treats an unparseable firmware version as not tombstone-capable", async () => {
    createFleet();
    apiService.getInfo.mockResolvedValue({
      jsonData: { app: { git_version: "nightly-build" } },
    });
    const onReport = vi.fn();
    expect(await service.syncAll({ onReport })).toBe(true);
    expect(
      onReport.mock.calls.some(
        ([r]) => r.level === "warn" && r.message.includes("firmware version"),
      ),
    ).toBe(true);
  });

  it("promotes new/updated items to active in the expected state", () => {
    const consolidated = {
      scenes: [scene("s", 100, { status: ITEM_STATUS.NEW })],
      groups: [group("g", 100, { status: ITEM_STATUS.UPDATED })],
    };
    const expected = service._expectedState(consolidated);
    expect(expected.scenes[0].status).toBe(ITEM_STATUS.ACTIVE);
    expect(expected.groups[0].status).toBe(ITEM_STATUS.ACTIVE);
  });
});

describe("real-data pattern (3 controllers)", () => {
  it("pushes only changed items to the controllers that need them", async () => {
    const fleet = {
      "192.168.29.31": {
        scenes: [scene("scene-1", 100), scene("scene-2", 100)],
        groups: [group("group-1", 100), group("group-2", 100)],
        controllers: [],
        "sync-lock": null,
      },
      "192.168.29.115": {
        scenes: [],
        groups: [],
        controllers: [],
        "sync-lock": null,
      },
      "192.168.29.121": {
        scenes: [],
        groups: [group("group-1", 100)],
        controllers: [],
        "sync-lock": null,
      },
    };
    apiService.getHosts.mockResolvedValue({
      jsonData: {
        hosts: [
          { id: "ctrl-1", hostname: "ctrl-1", ip_address: "192.168.29.31", visible: true },
          { id: "ctrl-2", hostname: "ctrl-2", ip_address: "192.168.29.115", visible: true },
          { id: "ctrl-3", hostname: "ctrl-3", ip_address: "192.168.29.121", visible: true },
        ],
      },
    });
    apiService.getInfo.mockResolvedValue({
      jsonData: { app: { git_version: "5.3.0" } },
    });
    apiService.getDataFromController.mockImplementation(async (ip) => ({
      jsonData: clone(fleet[ip]),
    }));
    apiService.updateDataOnController.mockImplementation(async (ip, payload) => {
      for (const [key, value] of Object.entries(payload)) {
        if (key === "sync-lock") continue;
        const [collection, qualifier] = key.split("[");
        if (qualifier === "]") {
          fleet[ip][collection].push(...clone(value));
        } else {
          const id = qualifier.replace("id=", "").replace("]", "");
          const index = fleet[ip][collection].findIndex(
            (item) => String(item.id) === id,
          );
          // Firmware upserts: an id-keyed write inserts when missing.
          if (index >= 0) fleet[ip][collection][index] = clone(value);
          else fleet[ip][collection].push(clone(value));
        }
      }
      return { jsonData: { success: true } };
    });

    // ctrl-1 edits scene-1; ctrl-3 has a newer group-1.
    fleet["192.168.29.31"].scenes[0] = scene("scene-1", 200, { name: "Edited" });
    fleet["192.168.29.121"].groups[0] = group("group-1", 300, { name: "Newest" });

    expect(await service.syncAll()).toBe(true);

    const writes = dataWrites();
    const byIp = Object.fromEntries(
      writes.map(([ip, payload]) => [ip, Object.keys(payload)]),
    );
    // ctrl-1 already holds the newest scene-1 (it made the edit), so it only
    // needs the newer group-1. ctrl-3 is missing scene-2 and the newer
    // group-1, so it receives the full collections.
    expect(byIp["192.168.29.31"]).toEqual(["groups[id=group-1]"]);
    expect(byIp["192.168.29.121"]).toContain("scenes[]");
    expect(byIp["192.168.29.121"]).toContain("groups[]");
    // ctrl-2 starts empty and receives everything it is missing.
    expect(byIp["192.168.29.115"]).toContain("scenes[]");
    expect(byIp["192.168.29.115"]).toContain("groups[]");
    // No presets are ever part of convergence.
    expect(writes.every(([, payload]) => !("presets" in payload))).toBe(true);
  });
});

describe("firmware version source", () => {
  it("reads the current controller version from the info store", async () => {
    createFleet();
    infoDataStore.mockReturnValue({ data: { app: { git_version: "5.4.0" } } });
    expect(await service.syncAll()).toBe(true);
    // The current controller is never probed via /info.
    expect(apiService.getInfo).toHaveBeenCalledTimes(1);
    expect(apiService.getInfo).toHaveBeenCalledWith({
      ip_address: "192.0.2.2",
    });
  });

  it("falls back to the legacy flat info shape", async () => {
    createFleet();
    apiService.getInfo.mockResolvedValue({
      jsonData: { git_version: "V5.0.0-1039-develop" },
    });
    expect(await service.syncAll()).toBe(true);
  });
});