# Release Notes

## Unreleased

### Scene and group synchronization

- Deletions are now tombstones, not hard purges: when every reachable
  controller runs firmware that supports status tombstones, deleting a scene
  or group writes a `deleting` marker into the sync payload instead of
  removing the object outright. The next synchronization lets that tombstone
  win over any stale live copy, so a controller that was offline during the
  delete can never reintroduce the object when it rejoins — deleted items
  stay deleted across offline controllers. The tombstone is then completed to
  a purge everywhere on a following sync. Controllers with legacy firmware
  (or when support cannot be confirmed) fall back to the previous best-effort
  hard purge. Tombstones are sync bookkeeping only and are never shown in the
  UI.