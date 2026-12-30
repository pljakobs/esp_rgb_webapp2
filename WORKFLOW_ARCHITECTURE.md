# Build Workflow Architecture

## Three Parallel Build Tracks

This project uses three parallel build tracks for coordinated webapp and firmware releases:

### 1. **Development Track** (`develop`)

- **Webapp Branch**: `develop`
- **Firmware Branch**: `develop`
- **Purpose**: Active development, frequent changes
- **Artifacts**: Published to `https://pljakobs.github.io/esp_rgb_webapp2/develop/`

### 2. **Testing Track** (`testing` → `testing`)

- **Webapp Branch**: `testing`
- **Firmware Branch**: `testing`
- **Purpose**: Release candidates, beta testing
- **Artifacts**: Published to `https://pljakobs.github.io/esp_rgb_webapp2/testing/`

### 3. **Stable Track** (`stable` → `stable`)

- **Webapp Branch**: `stable`
- **Firmware Branch**: `stable`
- **Purpose**: Production releases
- **Artifacts**: Published to `https://pljakobs.github.io/esp_rgb_webapp2/stable/`

## Workflow Sequence

### Webapp Build (esp_rgb_webapp2)

1. Push to `develop`, `testing`, or `stable` branch
2. `frontendBuild` workflow runs:
   - Builds Quasar app
   - Generates version info (V5.0-{build_num}-{branch})
   - Creates fileList.h
   - Publishes artifacts to `gh-pages/{branch}/`
3. On success, triggers firmware build

### Firmware Build (esp_rgbww_firmware)

1. Receives `repository_dispatch` event with branch info
2. Maps webapp branch to firmware branch:
   - `develop` → `develop`
   - `testing` → `testing`
   - `stable` → `stable`
3. Downloads webapp artifacts from branch-specific URL
4. Builds firmware for all platforms (ESP8266, ESP32, ESP32C3)
5. Publishes firmware artifacts

## Branch Mapping

| Webapp Branch | Firmware Branch | Artifact URL                                        |
| ------------- | --------------- | --------------------------------------------------- |
| develop       | develop         | https://pljakobs.github.io/esp_rgb_webapp2/develop/ |
| testing       | testing         | https://pljakobs.github.io/esp_rgb_webapp2/testing/ |
| stable        | stable          | https://pljakobs.github.io/esp_rgb_webapp2/stable/  |

## Upgrading Between Tracks

To promote changes from one track to another:

```bash
# Development → Testing
git checkout testing
git merge develop
git push

# Testing → Stable
git checkout stable
git merge testing
git push
```

This will trigger the appropriate build workflows automatically.

## Manual Triggers

### Webapp Only

```bash
# From GitHub Actions UI, select frontendBuild workflow
# Choose branch: develop, testing, or stable
```

### Firmware Only

```bash
# From GitHub Actions UI, select firmwareBuild workflow
# Choose branch: develop, testing, or stable
```

## Artifact Structure

```
gh-pages/
├── develop/
│   ├── index.html
│   ├── spa-files.zip
│   └── fileList.h
├── testing/
│   ├── index.html
│   ├── spa-files.zip
│   └── fileList.h
└── stable/
    ├── index.html
    ├── spa-files.zip
    └── fileList.h
```

## Version Format

All builds use the format: `V5.0-{build_number}-{branch}`

Example:

- `V5.0-123-develop`
- `V5.0-45-testing`
- `V5.0-67-stable`

## Key Changes from Previous Setup

1. **Branch-specific artifacts**: Each branch publishes to its own directory
2. **keep_files: true**: Prevents overwriting artifacts from other branches
3. **Automatic triggering**: Webapp builds automatically trigger corresponding firmware builds
4. **Branch mapping**: Uses matching channel names across repos
5. **Success checking**: Firmware only triggers on successful webapp builds

---

# Runtime Data Synchronization Architecture

How groups, scenes and other shared elements stay consistent across all
controllers. The normative design lives in the webapp ADR
(`docs/adr/0001-convergence-module-owns-sync.md`) and the cross-referencing
firmware ADR (`esp_rgbww_firmware/docs/adr/0002-delete-propagation-via-status-tombstones.md`);
the implementation is `src/services/convergence.js`.

## What gets synchronized

| Data | Location | Sync mechanism |
| ---- | -------- | -------------- |
| Scenes | `/data` → `scenes[]` | Convergence module (`syncAll`) |
| Groups | `/data` → `groups[]` | Convergence module (`syncAll`) |
| Presets (color) | `/data` → `presets[]` | Best-effort broadcast on save/delete only |
| Light presets / favorites | `/config` (per controller) | **Not synchronized** — controller-local hardware config |
| Controller registry | `/data` → `controllers[]` | Collected and merged (newest `ts` per hostname) during reconcile |

Every shared item carries an `id` (stable across controllers) and a `ts`
(Unix ms, stamped by the producer at write time). `ts` is the conflict
resolution key; firmware clocks are unreliable (time-since-boot until NTP),
which is why deletes cannot rely on clock comparison alone (see ADR 0001).

### Firmware schema (`app-data.cfgdb`)

The `/data` endpoint is backed by the ConfigDB schema
`esp_rgbww_firmware/app-data.cfgdb` (JSON Schema draft-07, `"store": true`).
Every write is validated against it server-side — payloads with unknown keys
or invalid values are rejected (`400 NotInSchema`), so the webapp and the
firmware schema must stay in lockstep. Top-level keys relevant to sync:

| Key | Shape | Notes |
| --- | ----- | ----- |
| `sync-lock` | `{ id: string, ts: integer }` | Distributed sync lock (default `""` / `0` = free) |
| `scenes[]` | object, required `id`, `name` | Plus `ts`, `status`, step/block data |
| `groups[]` | object, required `id`, `name` | Plus `ts`, `status`, `icon`, `controller_ids[]` |
| `presets[]` | object | Color presets (best-effort sync only) |
| `controllers[]` | object, required `id`, `name`, `ip-address` | Controller registry |
| `last-color` | `$ref defs/$defs/hsvct` | Last color applied |

The item `status` field is `$ref #/$defs/sync_status`:
`enum ["new", "updated", "active", "deleting", "deleted"]`, default
`"active"` — absent means active. This enum is the normative delete
lifecycle (firmware ADR 0002); the webapp's `ITEM_STATUS` in
`convergence.js` mirrors it exactly.

Sparse-payload writes use ConfigDB selector semantics, which the schema
permits on array roots:

```text
"groups[]"            → append items
"groups[id=X]"        → upsert the item with id X
"groups[id=X]: []"    → purge the item with id X
```

Related schema files in the firmware repo: `app-config.cfgdb`
(controller-local configuration, *not* synchronized), `defs.cfgdb`
(shared primitives such as `hsvct`), and `jsonrpc.cfgdb` / `params.cfgdb` /
`value-types.cfgdb` (the JSON-RPC protocol types). Extensions splice their
own schema fragments into the main schema at build time.

## Producer-side writes (immediate, best-effort)

`appDataStore.saveGroup` / `saveScene` (and `saveDelete.js` for presets)
broadcast the write to every controller with an IP **immediately**:

```text
saveGroup(group)
  group.ts = Date.now()
  broadcastToControllers:
    per controller:
      GET /data → decide payload
        existing group  → { "groups[id=X]": group }   (upsert)
        new group       → { "groups[]": [group] }     (append)
      POST /data
  update local store, then fetchData()
```

This path is deliberately simple and best-effort: a controller that is
offline or rejects the write is logged and skipped. Consistency for those
gaps is the convergence module's job, not the producer's.

## The convergence cycle (`convergence.syncAll`)

One authoritative repair pass over all shared data, triggered manually from
the UI (sync buttons in the color picker and scenes card via
`appDataStore.synchronizeAllData`). Only one cycle runs at a time
(`isCurrentlySyncing` guard). Phases, in order:

```mermaid
flowchart LR
    lock[lock] --> collect[collect] --> reconcile[reconcile] --> push[push] --> verify[verify + promote]
    verify --> release[release lock]
```

1. **lock** — Acquire a distributed sync lock (`sync-lock` cfgdb key on every
   reachable controller). A lock held by another client and younger than 6 s
   aborts the cycle; stale locks are taken over. The lock is always released,
   even after failures.
2. **collect** — `GET /data` from every visible controller (8 s timeout,
   800 ms spacing). Each controller gets an outcome: `synced` (snapshot
   stored) or `stale` (unreachable, timed out, or missing the scenes/groups
   arrays). The host list is fetched once so lock and collect cannot diverge.
3. **reconcile** — Merge all snapshots into one consolidated truth:
   - newest `ts` wins per `id`; scenes are replaced wholesale so removed
     steps are never resurrected;
   - tombstones are authoritative (see *Deletion* below);
   - a **stale** controller's snapshot never overwrites newer state — it only
     contributes items no reachable controller knows about.
4. **push** — `POST /data` to each reachable controller with a *smart sparse
   payload* built from its collected snapshot:
   - item already present and different → `{ "key[id=X]": item }` (update);
   - item new to the controller → `{ "key[]": [items] }` (append);
   - completed tombstone → `{ "key[id=X]": [] }` (purge);
   - identical copies are skipped (no redundant writes).
   A controller whose collection failed is **skipped, never blind-inserted**
   into. After a failed push its snapshot is dropped so the next cycle
   re-collects instead of diffing against a state that was never applied.
5. **verify + promote** — Compare each controller against its collected
   snapshot *with the pushed payload applied* (no re-fetch: firmware may not
   serve freshly written data immediately). `new`/`updated` items are
   promoted to `active` (the firmware owns that transition after the write);
   `deleting` tombstones are excluded from verification because the firmware
   may purge or transition them at any point after the write. The cycle
   returns `true` only when every reachable controller converged.

## Deletion: status-flag tombstones

Deletes are **not** hard purges. Items move through a five-state lifecycle
(firmware ADR 0002):

```text
new / updated ──write──▶ active ──delete──▶ deleting ──all reachable carry it──▶ deleted (purged)
```

- **Producer** (`appDataStore._deleteItem`, shared by `deleteGroup` /
  `deleteScene`): asks `convergence.areTombstonesSupported()`. If supported,
  it broadcasts `{ "key[id=X]": { ...item, status: "deleting", ts: now } }`
  to every reachable controller and removes the item from the local store
  immediately. The tombstone prevents an offline controller from resurrecting
  the item on its next sync.
- **Convergence**: propagates a `deleting` tombstone to any controller that
  still holds a live copy. Once *every* reachable controller carries the
  tombstone for an id, the deletion is **completed**: the item is purged
  (`key[id=X]: []`) everywhere and reconcile treats a `deleted` tombstone as
  an authoritative removal that is never re-exported.
- **Version gating**: tombstone semantics are only used when *every*
  reachable controller runs status-capable firmware. Because build numbers
  are per-line counters, the thresholds are explicit
  (`STATUS_CAPABLE_BUILDS`: 5.0 ≥ 1038, 5.1 ≥ 52, 5.2 ≥ 4; newer lines are
  assumed capable). Unparseable or older versions count as not capable —
  conservative by design.
- **Legacy fallback**: on mixed/old firmware the module falls back to
  best-effort hard purges (`key[id=X]: []`) and surfaces a warning. A delete
  issued while a controller runs old firmware can be resurrected by that
  controller if it comes back with the old item — the tombstone protocol is
  what makes deletes authoritative.

## Unreachable controllers (stale on the original cycle)

A controller that is offline, times out, or serves malformed data during
**collect** is marked `stale`:

- its snapshot never participates in conflict resolution (it cannot
  overwrite newer state from reachable controllers);
- it only contributes items that *no* reachable controller knows about
  (e.g. data written while it was the only writer);
- the **push** phase skips it entirely — "refusing blind inserts";
- the cycle reports it (`⚠️ Stale controllers (will be retried on rejoin)`)
  and the overall result is `false` if any push failed.

There is no separate retry queue: **the next convergence cycle is the
retry**. When the controller rejoins, it is collected like any other
controller, and the consolidated truth (including any pending deletions and
their completion) is pushed to it.

## Controllers added to the network later

A new controller becomes a sync participant as soon as it appears in
`/hosts` with `visible: true`:

1. It is included in the next cycle's host list (lock + collect + push).
2. During **collect** its (typically empty) `/data` is snapshotted — an
   empty `scenes: []` / `groups: []` is a valid, `synced` snapshot.
3. During **push** every consolidated item is new to it, so the payload is
   append-shaped (`"scenes[]": [...]`, `"groups[]": [...]`) and the new
   controller is seeded with the full shared state in one write.
4. Items it never saw are not a problem in reverse either: reconcile keeps
   them because reachable controllers still hold them.

No manual registration step is needed — discovery via `/hosts` plus one
convergence cycle is the whole onboarding path.

## Failure semantics summary

| Failure | Handling |
| ------- | -------- |
| Lock held by another client (< 6 s old) | Cycle aborts; retry later |
| Controller unreachable during collect | Marked stale; skipped on push; retried next cycle |
| Push fails / partial write | Snapshot dropped; controller re-collected next cycle |
| Verify mismatch | Cycle reports the inconsistency and returns `false` |
| Mixed firmware (no tombstone support) | Legacy best-effort deletes + warning |
| Concurrent `syncAll` calls | Second call rejected (`isCurrentlySyncing`) |
