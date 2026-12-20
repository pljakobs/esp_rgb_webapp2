# Lightinator Webapp

The web-based control interface for the Lightinator controller swarm. This
glossary covers the lighting-organization domain: how users group controllers
and capture, organize, and recall light states.

## Language

### Organization

**Controller**:
A single Lightinator firmware device that drives one or more lights,
identified by an address in the swarm. The unit everything else refers to.

**Light**:
A light provided by a **Controller**. This might be the only light (for 5.0
controllers) or a virtual light (for 5.1+ controllers); therefore the data
structure must record the **Light**'s name along with the **Controller**
providing it.

**Group**:
A named, ordered set of **Lights** treated as one logical lighting zone
(e.g. "kitchen", "facade"). A **Group** owns no light state itself; it only
collects **Lights**.
_Avoid_: zone, room, area (until/unless the domain settles on one)

**Scene**:
A saved light state for a **Group**: one or more **Settings** per **Light** in
the group, plus an optional transition. A **Scene** is recalled by applying
its **Settings** to its group's **Lights**.
_Avoid_: look, mode, program

**Setting**:
The light state one **Light** takes within a **Scene**: target color and
optional transition. Settings carry a position, so a **Scene** can express an
ordered sequence of states per **Light**.

**Preset**:
A single named color/light state, reusable across **Scenes** and the color
picker. A **Preset** is not group-bound; **Presets** are swarm-wide: they are
synced across all **Controllers** like **Scenes** and **Groups**.
_Avoid_: color preset (redundant), palette entry

### State and behavior

**Apply**:
The act of sending a **Scene**'s **Settings** to its group's **Lights**.
Applying is a runtime action; it does not modify the **Scene**.
_Avoid_: run, activate, trigger (unless a specific UI surface demands it)

**Capture** (a scene):
Creating a **Scene** from the current light state of a **Group**'s
**Lights**, so the present setup can be recalled later.
_Avoid_: snapshot (the current code uses "snapshot" for the action; "capture"
is preferred here — code rename is part of #361)

**Favorite**:
A user-level marker on a **Scene** or **Preset** that sorts it to the top.
A **Favorite** is an attribute of the item, not a separate item type.
Favorites are per-**Light** and local to the **Controller** that stores them;
they are not synced swarm-wide.

### Release

**Feed**:
A hosted webapp build channel identified by a single word (`develop`,
`experimental`). Each **Feed** publishes the latest build under its own
entry; firmware selects a **Feed** to update from. There is one webapp
line — feeds are not per firmware version.

### Coherence

**Sync**:
The process of converging **Presets**, **Scenes**, and **Groups** across all
known **Controllers** by collecting each controller's data, reconciling it,
and pushing the result back. Sync is the mechanism; convergence is the goal.
**Controllers** are the physical devices that hold the data, so sync always
addresses **Controllers**; the synched _content_, however, refers to
**Lights**.

**Convergence**:
The property that every **Controller** ends up holding the same authoritative
set of **Presets**, **Scenes**, and **Groups** — including deletions. A sync
run that leaves an offline controller free to re-export deleted items has not
converged (the stale-delete problem, #360).

**Stale controller**:
A **Controller** whose data lags the authoritative set — typically because it
was offline during a write or delete. A **Stale controller** must not be
allowed to push its lagging data back into the swarm.

**Status** (of a **Preset**, **Scene**, or **Group**):
The lifecycle state of a syncable item: `new` (created, not yet fully
propagated), `updated` (edited, not yet fully propagated), `active`
(propagated and usable), `deleting` (deletion not yet fully propagated),
`deleted` (propagated; may be removed locally and is no longer synced).
Acting clients set `new`, `updated`, and `deleting`; convergence promotes
`new`/`updated` to `active` and completes `deleting` to `deleted` once all
reachable **Controllers** have confirmed. Status gates the sync process and
Apply: `deleting` items are never applied; `new`/`updated` items are
applyable only where they are locally visible, so an unreachable controller
never blocks local use.
