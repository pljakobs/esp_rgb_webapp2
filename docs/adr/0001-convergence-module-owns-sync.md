# A convergence module owns all app-data synchronization

Sync of Presets, Scenes, and Groups across controllers was spread across `appDataStore.js` (a 2500-line god store with dead merge code and duplicate lock actions) and `syncService.js` (live but uncalled distributed locks, a stale-delete TODO, and per-controller save loops that could write partially). We decided to replace `syncService.js` wholesale with a convergence module that owns the entire sync process behind a small interface, leaving `appDataStore` with reactive state only.

Deletes are represented as status-flag tombstones on the items themselves (five-state lifecycle: `new`/`updated`/`active`/`deleting`/`deleted`); the normative protocol and firmware schema transition are recorded in the cross-referencing ADR in esp_rgbww_firmware (`docs/adr/0002-delete-propagation-via-status-tombstones.md`).

## Interface

The module exposes `syncAll` plus progress and conflict/report callbacks. Behind that interface it performs, in order: acquire the distributed sync lock (`sync-lock` cfgdb key, always released) → collect (`GET /data` per controller, per-controller outcome: synced/stale/failed) → reconcile (newest-ts-wins per id, tombstones authoritative, stale controllers never overwrite newer state) → push (`POST /data` to reachable controllers) → verify and promote (`new`/`updated` → `active`, complete `deleting` → `deleted`). Verification compares each controller against the collected snapshot with the pushed payload applied, rather than re-fetching: firmware may not serve freshly written data immediately, and the applied snapshot is exactly the state the controller was told to hold. Unreachable controllers are marked stale and retried on rejoin, including completion of pending deletions.

## Considered Options

- **Keep syncService.js and patch the stale-delete TODO**: rejected — the lock code was live-but-uncalled, the store held a second dead copy of the same logic, and the delete path needed protocol-level change (tombstones), not a local fix.
- **Sync logic inside appDataStore**: rejected — the store should hold reactive state; sync is a deep module (lock, collect, reconcile, push, verify, retry) that callers and tests should cross through one seam.
- **Category timestamps instead of tombstones**: rejected — firmware clocks are unreliable (time-since-boot until NTP), and the Home Assistant integration will be a second writer, so deletes must be authoritative without clock comparison.

## Consequences

- The Home Assistant integration implements against the same normative protocol contract (firmware ADR 0002), not by reverse-engineering this code.
- Tombstone semantics are version-gated: only used when every controller runs status-capable firmware (≥ 5.3); otherwise the module falls back to legacy best-effort deletes and surfaces a warning.
- `syncService.js` and the appDataStore dead-code blocks are removed; the dead-code deletion in appDataStore lands first via #354 so the convergence module's diff stays clean.
- Tests drive the module through its public interface with a fake controller adapter (`convergence.spec.js`), including the delete-resurrection regressions formerly in `sceneSyncIntegrity.spec.js`; scene target validation stays covered by `schemaValidator.spec.js`.