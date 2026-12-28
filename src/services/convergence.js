import { apiService } from "src/services/api.js";
import { useControllersStore } from "src/stores/controllersStore.js";
import { infoDataStore } from "src/stores/infoDataStore.js";

/**
 * Convergence module (ADR 0001)
 *
 * Owns the entire app-data synchronization across controllers behind one
 * interface: `syncAll`. Phases, in order:
 *
 *   lock      acquire the distributed sync lock (`sync-lock` cfgdb key)
 *   collect   GET /data per controller; per-controller outcome synced/stale/failed
 *   reconcile newest-ts-wins per id; tombstones authoritative; stale
 *             controllers never overwrite newer state
 *   push      POST /data to reachable controllers (smart sparse payloads)
 *   verify    compare each controller against the collected snapshot with the
 *             pushed payload applied (no re-fetch: firmware may not serve
 *             freshly written data immediately); promote `new`/`updated`
 *             items to `active` and complete `deleting` tombstones to `deleted`
 *
 * Deletes are status-flag tombstones (five-state lifecycle:
 * new/updated/active/deleting/deleted, firmware ADR 0002). Tombstone
 * semantics are version-gated: they are only used when every controller runs
 * status-capable firmware (>= 5.3); otherwise the module falls back to legacy
 * best-effort deletes and surfaces a warning.
 *
 * The module deliberately does NOT import schemaValidator/tools: those pull
 * in the stores that depend on this module (import cycle). Normalization is
 * lossless except for canonicalizing legacy default target representations
 * (light -1 / light_id null|"") so verification can compare canonical forms.
 */

export const SYNC_PHASES = [
  "lock",
  "collect",
  "reconcile",
  "push",
  "verify",
];

export const ITEM_STATUS = {
  NEW: "new",
  UPDATED: "updated",
  ACTIVE: "active",
  DELETING: "deleting",
  DELETED: "deleted",
};

/**
 * First firmware build that understands status tombstones, per release line.
 *
 * Firmware build numbers are per-line counters, so a single semver minimum
 * cannot express this: the `status` flag was backported to the 5.0/5.1/5.2
 * lines at different builds (5.0.0-1038, 5.1.0-52, 5.2.0-4). Release lines
 * newer than the newest entry are assumed status-capable (the flag is now part
 * of the core schema); older lines never carried it.
 */
export const STATUS_CAPABLE_BUILDS = {
  "5.0": 1038,
  "5.1": 52,
  "5.2": 4,
};

/** `major * 100 + minor` of the newest line that needed an explicit threshold. */
const STATUS_INTRODUCED_LINE = 502;

/** True for tombstone statuses (`deleting`/`deleted`). */
function isTombstoneStatus(status) {
  return status === ITEM_STATUS.DELETING || status === ITEM_STATUS.DELETED;
}

/**
 * True when the firmware build understands status tombstones.
 *
 * Firmware reports versions as `V<major>.<minor>.<patch>-<build>-<branch>`.
 * For the release lines that received the flag via backport (5.0/5.1/5.2) the
 * build number must reach that line's threshold in STATUS_CAPABLE_BUILDS.
 * Newer lines are assumed capable; older lines, versions without a build
 * number, and unparseable versions are not (conservative: legacy best-effort
 * deletes instead of tombstones).
 */
export function supportsStatusTombstones(version) {
  if (!version || typeof version !== "string") return false;
  const clean = version.replace(/^[Vv]/, "");
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:-(\d+))?(?:-.*)?$/.exec(clean);
  if (!match) return false;
  const [, major, minor, , build] = match;
  const line = Number(major) * 100 + Number(minor);
  if (line > STATUS_INTRODUCED_LINE) return true;
  if (line < 500) return false;
  const threshold = STATUS_CAPABLE_BUILDS[`${major}.${minor}`];
  if (threshold === undefined || !build) return false;
  return Number(build) >= threshold;
}

const LOCK_STALE_AFTER_MS = 6000;
const COLLECT_TIMEOUT_MS = 8000;
const PUSH_TIMEOUT_MS = 8000;
const VERIFY_TIMEOUT_MS = 5000;
const LOCK_REQUEST_TIMEOUT_MS = 5000;
const DELAY_BETWEEN_COLLECTION = 800;
const DELAY_BETWEEN_PUSHES = 500;
const DELAY_BEFORE_VERIFY = 800;
const DELAY_BETWEEN_VERIFICATIONS = 300;

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)));

/**
 * Resolve the current controller ID: store → URL parameter → first visible
 * controller → "unknown".
 */
export function getCurrentControllerId() {
  const controllers = useControllersStore();

  if (controllers.currentController?.id) {
    return controllers.currentController.id;
  }

  const urlParams = new URLSearchParams(window.location.search);
  const controllerIdFromUrl = urlParams.get("controller_id");
  if (controllerIdFromUrl) {
    return controllerIdFromUrl;
  }

  const firstController = controllers.data.find(
    (c) => c.id && c.ip_address && c.visible === true,
  );
  if (firstController?.id) {
    return firstController.id;
  }

  console.warn("⚠️ Could not determine current controller ID");
  return "unknown";
}

/**
 * Read the installed firmware version of a controller.
 * The current controller is served from the already-loaded info store; every
 * other controller is probed via /info (v2 preferred, legacy fallback).
 * @returns {Promise<string|null>} version string or null when unknown
 */
async function getControllerFirmwareVersion(controller, currentControllerId) {
  if (
    currentControllerId &&
    String(controller.id) === String(currentControllerId)
  ) {
    const version = infoDataStore().data?.app?.git_version;
    if (version) return version;
  }

  const { jsonData, error } = await apiService.getInfo({
    ip_address: controller.ip_address,
  });
  if (error || !jsonData) return null;
  return jsonData.app?.git_version ?? jsonData.git_version ?? null;
}

/**
 * Decide whether tombstone semantics may be used: every reachable controller
 * must run status-capable firmware. Unparseable versions count as not
 * capable (conservative: legacy best-effort deletes instead).
 */
async function detectTombstoneSupport(pushTargets, currentControllerId) {
  for (const controller of pushTargets) {
    const version = await getControllerFirmwareVersion(
      controller,
      currentControllerId,
    );
    if (!supportsStatusTombstones(version)) {
      return {
        supported: false,
        reason: version
          ? `${controller.hostname} reports firmware version ${version}, which does not support status tombstones; tombstone deletes disabled`
          : `${controller.hostname} does not report a firmware version; tombstone deletes disabled`,
      };
    }
  }
  return { supported: true };
}

// ---------------------------------------------------------------------------
// Normalization (lossless; keeps canonical forms comparable during verify)
// ---------------------------------------------------------------------------

function normalizeColorForSync(color) {
  if (color && typeof color === "object" && typeof color.id === "string" && !color.Preset) {
    const { id, ...properties } = color;
    return { ...properties, Preset: { id } };
  }
  return color;
}

function normalizeTransitionForSync(transition) {
  const normalized = { ...transition };
  if (normalized.cmd === null || normalized.cmd === undefined) {
    normalized.cmd = "";
  }
  if (normalized.q === null || normalized.q === undefined) {
    normalized.q = "";
  }
  return normalized;
}

function normalizeSceneForSync(scene) {
  const normalized = { ...scene };

  if (normalized.transition && typeof normalized.transition === "object") {
    normalized.transition = normalizeTransitionForSync(normalized.transition);
  }

  if (Array.isArray(normalized.settings)) {
    normalized.settings = normalized.settings.map((setting) => {
      if (!setting || typeof setting !== "object") {
        return setting;
      }
      const normalizedSetting = { ...setting };
      // Legacy default target representations are canonicalized so they
      // compare equal to explicit targets (light -1 / light_id null|"" mean
      // "unqualified"); light 0 stays a distinct explicit target.
      if (normalizedSetting.light === -1) delete normalizedSetting.light;
      if (
        normalizedSetting.light_id === null ||
        normalizedSetting.light_id === ""
      ) {
        delete normalizedSetting.light_id;
      }
      if (
        normalizedSetting.transition &&
        typeof normalizedSetting.transition === "object"
      ) {
        normalizedSetting.transition = normalizeTransitionForSync(
          normalizedSetting.transition,
        );
      }
      if (normalizedSetting.color && typeof normalizedSetting.color === "object") {
        normalizedSetting.color = normalizeColorForSync(normalizedSetting.color);
      }
      return normalizedSetting;
    });
  }

  return normalized;
}

function normalizeGroupForSync(group) {
  const normalized = { ...group };
  if (!Array.isArray(normalized.controller_ids)) {
    normalized.controller_ids = [];
  }
  return normalized;
}

function normalizeItemForSync(item) {
  return Array.isArray(item.settings)
    ? normalizeSceneForSync(item)
    : normalizeGroupForSync(item);
}

/** Items with an illegal id/name/ts are dropped from convergence. */
function isValidItem(item, type) {
  if (!item || typeof item !== "object") return false;
  if (!item.id || item.id === 0 || item.id === "0" || item.id === "") {
    console.debug(`Filtering out ${type} with invalid id:`, item.id);
    return false;
  }
  if (!item.name || item.name === "") {
    console.debug(`Filtering out ${type} with empty name, id:`, item.id);
    return false;
  }
  if (!item.ts || item.ts === 0) {
    console.debug(`Filtering out ${type} without timestamp, id:`, item.id);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Comparison helpers
// ---------------------------------------------------------------------------

/**
 * Apply a sparse push payload to a collected snapshot the way firmware
 * cfgdb does: `key[]` appends, `key[id=X]` upserts by id, `key[id=X]: []`
 * purges. Used to keep snapshots in step with successful pushes so
 * verification compares against the state the controller now holds.
 */
function applyPayloadToSnapshot(snapshot, payload) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  for (const [key, value] of Object.entries(payload)) {
    const [collection, qualifier] = key.split("[");
    if (!Array.isArray(snapshot[collection])) continue;
    if (qualifier === "]") {
      snapshot[collection].push(...clone(value));
      continue;
    }
    const id = qualifier.replace("id=", "").replace("]", "");
    const index = snapshot[collection].findIndex(
      (item) => String(item.id) === id,
    );
    if (Array.isArray(value) && value.length === 0) {
      snapshot[collection] = snapshot[collection].filter(
        (item) => String(item.id) !== id,
      );
    } else if (index >= 0) {
      snapshot[collection][index] = clone(value);
    } else {
      snapshot[collection].push(clone(value));
    }
  }
}

function canonicalItem(item) {
  const normalized = normalizeItemForSync(item);
  const sortKeys = (value) => {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, sortKeys(value[key])]),
      );
    }
    return value;
  };
  return JSON.stringify(sortKeys(normalized));
}

function toNewestByIdMap(items, keyField) {
  const map = new Map();
  for (const item of items || []) {
    const id = item?.[keyField];
    if (!id) continue;

    const existing = map.get(id);
    if (!existing) {
      map.set(id, item);
      continue;
    }

    const existingTs = Number(existing?.ts || 0);
    const currentTs = Number(item?.ts || 0);
    if (!Number.isFinite(existingTs) || currentTs >= existingTs) {
      map.set(id, item);
    }
  }
  return map;
}

/**
 * Compare two arrays of items by key field.
 *
 * Tombstone residue is tolerated: items on the actual side whose newest
 * revision carries a `deleting`/`deleted` status are allowed to be absent
 * from the expected side (the firmware may purge or transition them at any
 * point after a write). Only unexpected *live* items are a mismatch.
 *
 * @returns {String|null} description of the mismatch, or null when equal
 */
export function compareArrays(expected, actual, keyField) {
  const expectedMap = toNewestByIdMap(expected, keyField);
  const actualMap = toNewestByIdMap(actual, keyField);

  if (actual.length !== actualMap.size) {
    return "Duplicate or invalid items in controller data";
  }
  const unexpected = Array.from(actualMap.values()).filter(
    (item) =>
      !expectedMap.has(String(item[keyField])) &&
      !isTombstoneStatus(item.status || ITEM_STATUS.ACTIVE),
  );
  if (unexpected.length > 0) {
    return "Unexpected items in controller data";
  }

  for (const [id, expectedItem] of expectedMap.entries()) {
    if (!actualMap.has(id)) {
      return `Missing item with ${keyField}=${id}`;
    }
    const actualItem = actualMap.get(id);
    if (canonicalItem(expectedItem) !== canonicalItem(actualItem)) {
      return `Content mismatch for ${keyField}=${id}; recollect before retrying`;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

/**
 * Reconcile collected per-controller data into the consolidated truth.
 *
 * Rules:
 *  - newest timestamp wins per id (scenes are replaced wholesale so removed
 *    steps are never resurrected);
 *  - tombstones are authoritative: an item whose newest revision is a
 *    `deleting`/`deleted` tombstone never overwrites live state and is never
 *    pushed as live state;
 *  - a stale (unreachable) controller's snapshot never overwrites newer state
 *    from reachable controllers — it only contributes items no reachable
 *    controller knows about.
 *
 * @param {Array<{controller: Object, snapshot: Object|null}>} collected
 * @param {Object} options
 * @param {boolean} options.tombstones - use status-flag tombstone semantics
 * @returns {{scenes: Array, groups: Array, controllers: Array,
 *            pendingDeletions: Map<string, Object>}}
 */
export function reconcile(collected, { tombstones = true } = {}) {
  const reachable = collected.filter((entry) => entry.snapshot);
  const stale = collected.filter((entry) => !entry.snapshot);

  const sceneMap = new Map();
  const groupMap = new Map();
  const controllerMap = new Map();
  const pendingDeletions = new Map();

  const consider = (map, item, type, { fromStale }) => {
    if (!isValidItem(item, type)) return;
    const normalized = normalizeItemForSync(item);
    const status = normalized.status || ITEM_STATUS.ACTIVE;

    if (status === ITEM_STATUS.DELETED) {
      // Completed tombstone: authoritative removal, never re-exported.
      map.delete(String(normalized.id));
      return;
    }

    if (status === ITEM_STATUS.DELETING) {
      if (tombstones) {
        // Keep the tombstone as the newest revision so live copies on other
        // controllers get replaced by it and the deletion completes.
        const existing = map.get(String(normalized.id));
        if (!existing || Number(normalized.ts) >= Number(existing.ts || 0)) {
          map.set(String(normalized.id), normalized);
        }
        pendingDeletions.set(String(normalized.id), normalized);
      } else {
        // Legacy firmware cannot carry tombstones: best-effort delete.
        map.delete(String(normalized.id));
        pendingDeletions.set(String(normalized.id), normalized);
      }
      return;
    }

    // Live item (new/updated/active).
    const existing = map.get(String(normalized.id));
    if (fromStale) {
      // Stale controllers never overwrite newer state; they only contribute
      // items no reachable controller knows about.
      if (!existing) {
        map.set(String(normalized.id), normalized);
      }
      return;
    }
    if (!existing || Number(normalized.ts) > Number(existing.ts || 0)) {
      map.set(String(normalized.id), normalized);
    }
  };

  for (const entry of [...reachable, ...stale]) {
    const fromStale = !entry.snapshot;
    const snapshot = entry.snapshot || {};
    for (const scene of Array.isArray(snapshot.scenes) ? snapshot.scenes : []) {
      consider(sceneMap, scene, "scene", { fromStale });
    }
    for (const group of Array.isArray(snapshot.groups) ? snapshot.groups : []) {
      consider(groupMap, group, "group", { fromStale });
    }
    for (const ctrl of Array.isArray(snapshot.controllers) ? snapshot.controllers : []) {
      if (!ctrl.hostname || !ctrl.ts) continue;
      const existing = controllerMap.get(ctrl.hostname);
      if (!existing || ctrl.ts > existing.ts) {
        controllerMap.set(ctrl.hostname, ctrl);
      }
    }
  }

  return {
    scenes: Array.from(sceneMap.values()),
    groups: Array.from(groupMap.values()),
    controllers: Array.from(controllerMap.values()),
    pendingDeletions,
  };
}

// ---------------------------------------------------------------------------
// Convergence module
// ---------------------------------------------------------------------------

export class Convergence {
  constructor() {
    this.isCurrentlySyncing = false;
    this.sleep = (ms) => sleep(ms);
  }

  /**
   * Decide whether tombstone deletes may be used right now, without running a
   * full sync. Probes every reachable controller's firmware version and returns
   * the same shape as the sync-time detection: `{ supported: true }` or
   * `{ supported: false, reason }`. Producers (deleteScene/deleteGroup) call
   * this to choose between a tombstone delete and a legacy hard purge.
   * @returns {Promise<{supported: boolean, reason?: string}>}
   */
  async areTombstonesSupported() {
    const { pushTargets } = await this._fetchPushTargets();
    if (pushTargets.length === 0) {
      return {
        supported: false,
        reason: "no reachable controllers; tombstone deletes disabled",
      };
    }
    return detectTombstoneSupport(pushTargets, getCurrentControllerId());
  }

  /**
   * Run one full convergence cycle.
   * @param {Object} [callbacks]
   * @param {Function} [callbacks.onProgress] - (completed, total);
   *   fires per collected controller during the collect phase
   * @param {Function} [callbacks.onReport] - ({phase, level, message})
   * @returns {Promise<boolean>} true when every reachable controller converged
   */
  async syncAll({ onProgress, onReport } = {}) {
    if (this.isCurrentlySyncing) {
      console.warn("Convergence already in progress");
      return false;
    }
    this.isCurrentlySyncing = true;

    const report = (phase, level, message) => {
      if (level === "error") console.error(message);
      else if (level === "warn") console.warn(message);
      else console.log(message);
      if (onReport) onReport({ phase, level, message });
    };

    // One host list for the whole run: lock and collect must not diverge.
    const { pushTargets, error: hostsError } = await this._fetchPushTargets();
    if (pushTargets.length === 0) {
      report(
        "lock",
        "error",
        `❌ No reachable controllers: ${hostsError || "none found"}`,
      );
      return false;
    }

    try {
      // ---- lock -----------------------------------------------------------
      report("lock", "info", "🔒 Acquiring distributed sync lock");
      const lockResult = await this._acquireLocks(pushTargets);
      if (!lockResult.success) {
        report(
          "lock",
          "error",
          `❌ Sync lock not acquired: ${lockResult.reason}`,
        );
        return false;
      }

      try {
        // ---- collect ------------------------------------------------------
        const collected = await this._collect(pushTargets, onProgress, report);
        if (!collected) {
          report("collect", "error", "❌ Failed to collect controller data");
          return false;
        }

        const { outcomes } = collected;
        const staleControllers = outcomes.filter((o) => o.outcome === "stale");
        if (staleControllers.length > 0) {
          report(
            "collect",
            "warn",
            `⚠️ Stale controllers (will be retried on rejoin): ${staleControllers
              .map((o) => o.hostname)
              .join(", ")}`,
          );
        }

        // ---- reconcile ----------------------------------------------------
        const tombstoneSupport = await detectTombstoneSupport(
          pushTargets,
          getCurrentControllerId(),
        );
        if (!tombstoneSupport.supported) {
          report("reconcile", "warn", `⚠️ ${tombstoneSupport.reason}`);
        }

        const consolidated = reconcile(collected.entries, {
          tombstones: tombstoneSupport.supported,
        });

        report(
          "reconcile",
          "info",
          `📊 Consolidated: ${consolidated.scenes.length} scenes, ${consolidated.groups.length} groups`,
        );

        // ---- push ---------------------------------------------------------
        const pushResult = await this._push(
          pushTargets,
          collected.snapshots,
          consolidated,
          tombstoneSupport.supported,
          report,
        );

        if (!pushResult.success) {
          return false;
        }

        // ---- verify + promote ---------------------------------------------
        const verified = await this._verifyAndPromote(
          pushTargets,
          consolidated,
          tombstoneSupport.supported,
          report,
          collected.snapshots,
        );
        return verified;
      } finally {
        // The lock is always released, even after failures.
        await this._releaseLocks(lockResult.locked, report);
      }
    } catch (error) {
      console.error("❌ Critical error during convergence:", error?.stack || error);
      report("lock", "error", `❌ Convergence error: ${error.message || error}`);
      return false;
    } finally {
      this.isCurrentlySyncing = false;
    }
  }

  // -- host discovery ---------------------------------------------------------

  /**
   * Fetch the host list once and derive the reachable push targets. Shared by
   * the whole sync so lock and collect cannot diverge on a mid-sync change.
   */
  async _fetchPushTargets() {
    const currentId = getCurrentControllerId();
    const { jsonData: hostsResponse, error } = await apiService.getHosts(true);
    if (error || !hostsResponse || !Array.isArray(hostsResponse.hosts)) {
      return { pushTargets: [], error };
    }
    const pushTargets = hostsResponse.hosts
      .filter(
        (h) =>
          h.id &&
          h.ip_address &&
          (h.visible === true || h.id === currentId),
      )
      .map((h) => ({
        id: h.id,
        hostname: h.hostname || h.id,
        ip_address: h.ip_address,
      }));
    return { pushTargets, error: null };
  }

  // -- lock phase -----------------------------------------------------------

  async _acquireLocks(pushTargets) {
    const currentId = getCurrentControllerId();
    const now = Date.now();

    // Check for a valid lock held by another client.
    for (const controller of pushTargets) {
      const { jsonData, error } = await apiService.getDataFromController(
        controller.ip_address,
        { timeout: LOCK_REQUEST_TIMEOUT_MS },
      );
      if (error || !jsonData) {
        // Unreachable controllers cannot hold a lock; they are stale anyway.
        continue;
      }
      const existingLock = jsonData["sync-lock"] || { id: "", ts: 0 };
      const lockAge = now - existingLock.ts;
      if (
        existingLock.id &&
        existingLock.id !== currentId &&
        lockAge < LOCK_STALE_AFTER_MS
      ) {
        return {
          success: false,
          reason: `valid lock on ${controller.hostname} held by ${existingLock.id}`,
          lockedBy: existingLock.id,
        };
      }
    }

    // Acquire the lock on every reachable controller.
    const locked = [];
    for (const controller of pushTargets) {
      const { error } = await apiService.updateDataOnController(
        controller.ip_address,
        { "sync-lock": { id: currentId, ts: now } },
        { timeout: LOCK_REQUEST_TIMEOUT_MS },
      );
      if (error) {
        console.error(
          `❌ Failed to acquire lock on ${controller.hostname}`,
        );
        return {
          success: false,
          reason: `lock acquisition failed on ${controller.hostname}`,
          locked,
        };
      }
      locked.push(controller);
    }

    return { success: true, locked };
  }

  async _releaseLocks(locked, report) {
    for (const controller of locked || []) {
      try {
        await apiService.updateDataOnController(
          controller.ip_address,
          { "sync-lock": { id: "", ts: 0 } },
          { timeout: LOCK_REQUEST_TIMEOUT_MS },
        );
      } catch (error) {
        report(
          "lock",
          "warn",
          `⚠️ Failed to release lock on ${controller.hostname}: ${error.message || error}`,
        );
      }
    }
  }

  // -- collect phase ----------------------------------------------------------

  async _collect(pushTargets, onProgress, report) {
    report(
      "collect",
      "info",
      `🔄 Collecting data from ${pushTargets.length} controllers`,
    );

    const entries = [];
    const snapshots = new Map();
    const outcomes = [];

    let completed = 0;
    const total = pushTargets.length;

    for (const controller of pushTargets) {
      let snapshot = null;
      let outcome = "synced";
      try {
        const { jsonData, error } = await apiService.getDataFromController(
          controller.ip_address,
          { timeout: COLLECT_TIMEOUT_MS },
        );

        if (error) {
          outcome = "stale";
          if (error.isTimeout) {
            report(
              "collect",
              "warn",
              `⏰ Timeout fetching from ${controller.hostname}`,
            );
          } else {
            report(
              "collect",
              "warn",
              `⚠️ Failed to fetch from ${controller.hostname}: ${error.message || error}`,
            );
          }
        } else if (
          Array.isArray(jsonData?.scenes) &&
          Array.isArray(jsonData?.groups)
        ) {
          snapshot = jsonData;
          snapshots.set(controller.id, snapshot);
        } else {
          outcome = "stale";
          report(
            "collect",
            "warn",
            `⚠️ Missing scene/group arrays in data from ${controller.hostname}`,
          );
        }
      } catch (error) {
        outcome = "stale";
        report(
          "collect",
          "error",
          `❌ Error fetching from ${controller.hostname}: ${error.message || error}`,
        );
      }

      entries.push({ controller, snapshot });
      outcomes.push({
        id: controller.id,
        hostname: controller.hostname,
        outcome,
      });

      completed++;
      if (onProgress) onProgress(completed, total);

      if (completed < total) {
        await this.sleep(DELAY_BETWEEN_COLLECTION);
      }
    }

    return { entries, snapshots, outcomes };
  }

  // -- push phase -------------------------------------------------------------

  /**
   * Build and send the smart sparse payload for one controller:
   *  - items the controller already has  → "key[id=X]": item (update)
   *  - items new to the controller      → "key[]": [items]   (append)
   *  - completed tombstones             → "key[id=X]": []    (purge)
   *  - `deleting` tombstones            → propagated while any reachable
   *    controller still holds a live copy; purged everywhere once every
   *    reachable controller carries the tombstone (completion, per id)
   *
   * @param {Set<string>} [purgeIds] - ids of `deleting` tombstones that every
   *   reachable controller already carries; these are completed to purges
   *   instead of being propagated again
   */
  _buildPayload(
    known,
    consolidated,
    tombstones,
    purgeIds = new Set(),
    snapshot = null,
  ) {
    const payload = {};
    const newScenes = [];
    const newGroups = [];

    // A controller that already carries an identical copy of an item needs
    // no write, even when the item is new to its id set (e.g. it was
    // collected as stale and never entered the known sets).
    const alreadyIdentical = (type, item) => {
      if (!snapshot) return false;
      const existing = (snapshot[type] || []).find(
        (i) => String(i.id) === String(item.id),
      );
      return existing && canonicalItem(existing) === canonicalItem(item);
    };

    const consider = (type, item, knownIds, knownItems, newItems) => {
      const id = String(item.id);
      const status = item.status || ITEM_STATUS.ACTIVE;
      const existing = knownItems.filter((i) => String(i.id) === id);

      if (status === ITEM_STATUS.DELETED) {
        // Completed tombstone: purge the item from this controller.
        if (existing.length !== 0) {
          payload[`${type}[id=${item.id}]`] = [];
        }
        return;
      }

      if (status === ITEM_STATUS.DELETING) {
        if (purgeIds.has(id)) {
          // Completion: every reachable controller carries this tombstone,
          // so the deletion can be finalized everywhere.
          if (existing.length !== 0) {
            payload[`${type}[id=${item.id}]`] = [];
          }
          return;
        }
        if (!tombstones) {
          // Legacy best-effort delete: firmware cannot carry the tombstone.
          if (existing.length !== 0) {
            payload[`${type}[id=${item.id}]`] = [];
          }
          return;
        }
        const existingIsTombstone = existing.some(
          (i) => (i.status || ITEM_STATUS.ACTIVE) === ITEM_STATUS.DELETING,
        );
        if (!existingIsTombstone) {
          // The controller still holds a live copy (or nothing): push the
          // tombstone so the live copy is replaced and the deletion can
          // complete.
          payload[`${type}[id=${item.id}]`] = item;
        }
        // Otherwise the controller already carries the tombstone: nothing to do.
        return;
      }

      if (!knownIds.has(id)) {
        if (!alreadyIdentical(type, item)) {
          newItems.push(item);
        }
        return;
      }

      if (existing.length !== 1 || compareArrays([item], existing, "id")) {
        payload[`${type}[id=${item.id}]`] = item;
      }
    };

    for (const scene of consolidated.scenes) {
      consider(
        "scenes",
        scene,
        known.sceneIds,
        known.scenes,
        newScenes,
      );
    }
    if (newScenes.length > 0) payload["scenes[]"] = newScenes;

    for (const group of consolidated.groups) {
      consider(
        "groups",
        group,
        known.groupIds,
        known.groups,
        newGroups,
      );
    }
    if (newGroups.length > 0) payload["groups[]"] = newGroups;

    // Legacy best-effort deletes: reconcile drops tombstones from the
    // consolidated state, so pending deletions are purged here for any
    // controller that still carries the item.
    if (!tombstones) {
      for (const [id, tombstone] of consolidated.pendingDeletions) {
        const type = tombstone.settings ? "scenes" : "groups";
        const stillThere = (known[type] || []).some(
          (item) => String(item.id) === id,
        );
        if (stillThere) {
          payload[`${type}[id=${id}]`] = [];
        }
      }
    }

    return payload;
  }

  async _push(pushTargets, snapshots, consolidated, tombstones, report) {
    report(
      "push",
      "info",
      `📤 Pushing consolidated data to ${pushTargets.length} controllers`,
    );

    // Tombstone completion, per id: when every reachable controller already
    // carries a given `deleting` tombstone, that deletion is finalized
    // (purged) everywhere instead of being propagated again. One pending
    // deletion still in flight must not block the others.
    const holdsTombstone = (snapshot, id) => {
      const has = (items) =>
        (items || []).some(
          (item) =>
            String(item.id) === id &&
            item.status === ITEM_STATUS.DELETING,
        );
      return has(snapshot?.scenes) || has(snapshot?.groups);
    };
    const purgeIds = new Set();
    if (tombstones) {
      for (const id of consolidated.pendingDeletions.keys()) {
        if (pushTargets.every((controller) => holdsTombstone(snapshots.get(controller.id), id))) {
          purgeIds.add(id);
        }
      }
    }

    let successCount = 0;
    let failureCount = 0;

    for (const controller of pushTargets) {
      const knownSnapshot = snapshots.get(controller.id);
      if (!knownSnapshot) {
        report(
          "push",
          "error",
          `Skipping ${controller.hostname}: collection failed; refusing blind inserts`,
        );
        failureCount++;
        continue;
      }

      try {
        const known = {
          sceneIds: new Set(
            (knownSnapshot.scenes || [])
              .filter((s) => s.id)
              .map((s) => String(s.id)),
          ),
          groupIds: new Set(
            (knownSnapshot.groups || [])
              .filter((g) => g.id)
              .map((g) => String(g.id)),
          ),
          scenes: knownSnapshot.scenes || [],
          groups: knownSnapshot.groups || [],
        };

        const payload = this._buildPayload(
          known,
          consolidated,
          tombstones,
          purgeIds,
          knownSnapshot,
        );

        if (Object.keys(payload).length === 0) {
          report(
            "push",
            "info",
            `✅ ${controller.hostname}: nothing to push`,
          );
          successCount++;
          continue;
        }

        const { error, jsonData } = await apiService.updateDataOnController(
          controller.ip_address,
          payload,
          { timeout: PUSH_TIMEOUT_MS },
        );

        if (error || jsonData?.success === false) {
          report(
            "push",
            "error",
            `❌ Failed to push to ${controller.hostname}: ${error || JSON.stringify(jsonData)}`,
          );
          failureCount++;
          // A failed push may have left the controller with a partial
          // payload. Drop its snapshot so the next sync re-collects it
          // instead of diffing against a state that was never applied.
          snapshots.delete(controller.id);
        } else {
          report("push", "info", `✅ Successfully pushed to ${controller.hostname}`);
          successCount++;
          // Refresh the snapshot with the applied payload so verification
          // compares against the state the controller now holds.
          applyPayloadToSnapshot(knownSnapshot, payload);
        }

        await this.sleep(DELAY_BETWEEN_PUSHES);
      } catch (error) {
        report(
          "push",
          "error",
          `❌ Error pushing to ${controller.hostname}: ${error.message || error}`,
        );
        failureCount++;
        // A failed push may have left the controller with a partial
        // payload. Drop its snapshot so the next sync re-collects it
        // instead of diffing against a state that was never applied.
        snapshots.delete(controller.id);
      }
    }

    report(
      "push",
      "info",
      `🎉 Push complete: ${successCount} succeeded, ${failureCount} failed`,
    );
    return { success: failureCount === 0 };
  }

  // -- verify + promote phase ---------------------------------------------------

  /**
   * Expected state each controller must show after a successful push.
   * Items promoted to `active` are included (the firmware owns that
   * transition after the write); completed tombstones (`deleted`) and
   * in-flight `deleting` tombstones are excluded — the firmware may purge or
   * transition them at any point after the write, so verification must not
   * depend on their exact post-write state.
   */
  _expectedState(consolidated) {
    const filterExpected = (items) =>
      items
        .filter((item) => {
          const status = item.status || ITEM_STATUS.ACTIVE;
          if (status === ITEM_STATUS.DELETED) return false;
          if (status === ITEM_STATUS.DELETING) return false;
          return true;
        })
        .map((item) => {
          const status = item.status || ITEM_STATUS.ACTIVE;
          if (status === ITEM_STATUS.NEW || status === ITEM_STATUS.UPDATED) {
            return { ...item, status: ITEM_STATUS.ACTIVE };
          }
          return item;
        });

    return {
      scenes: filterExpected(consolidated.scenes),
      groups: filterExpected(consolidated.groups),
    };
  }

  async _verifyAndPromote(pushTargets, consolidated, tombstones, report, snapshots = null) {
    if (pushTargets.length === 0) return true;

    // Give controllers a moment to persist the newly written data.
    await this.sleep(DELAY_BEFORE_VERIFY);

    const expected = this._expectedState(consolidated);
    const inconsistencies = [];
    let fetchErrors = 0;

    for (const controller of pushTargets) {
      try {
        // Prefer the post-push snapshot (payload applied to the collected
        // state) over a re-fetch: firmware may not serve freshly written
        // data immediately, and the snapshot is exactly what was applied.
        const snapshot = snapshots?.get(controller.id);
        const { jsonData, error } = snapshot
          ? { jsonData: snapshot, error: null }
          : await apiService.getDataFromController(
              controller.ip_address,
              { timeout: VERIFY_TIMEOUT_MS },
            );

        if (error || !jsonData) {
          report(
            "verify",
            "warn",
            `⚠️ Failed to fetch verification data from ${controller.hostname}`,
          );
          fetchErrors++;
          continue;
        }

        const sceneMismatch = compareArrays(
          expected.scenes,
          jsonData.scenes || [],
          "id",
        );
        if (sceneMismatch) {
          inconsistencies.push({
            controller: controller.hostname,
            type: "scenes",
            issue: sceneMismatch,
          });
        }

        const groupMismatch = compareArrays(
          expected.groups,
          jsonData.groups || [],
          "id",
        );
        if (groupMismatch) {
          inconsistencies.push({
            controller: controller.hostname,
            type: "groups",
            issue: groupMismatch,
          });
        }

        await this.sleep(DELAY_BETWEEN_VERIFICATIONS);
      } catch (error) {
        report(
          "verify",
          "error",
          `❌ Error verifying ${controller.hostname}: ${error.message || error}`,
        );
        fetchErrors++;
      }
    }

    if (fetchErrors > 0) {
      report(
        "verify",
        "error",
        `❌ Failed to fetch data from ${fetchErrors} controller(s)`,
      );
      return false;
    }

    if (inconsistencies.length > 0) {
      report(
        "verify",
        "error",
        `❌ Data inconsistency detected: ${inconsistencies.length} issue(s)`,
      );
      for (const inc of inconsistencies) {
        report(
          "verify",
          "error",
          `  • ${inc.controller} [${inc.type}]: ${inc.issue}`,
        );
      }
      return false;
    }

    report("verify", "info", "✅ All controllers have consistent data");
    return true;
  }
}

// Export a singleton instance
export const convergence = new Convergence();
export default convergence;