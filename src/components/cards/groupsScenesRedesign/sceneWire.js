// Wire <-> UI conversion for scenes (#361/#363).
//
// The firmware stores a scene as a flat `blocks` array; the timeline UI works
// with per-light `tracks`. This module owns the mapping:
//
//   wire scene {blocks: [...]}  --sceneToUi-->  UI scene {tracks: [...]}
//   UI scene {tracks: [...]}    --uiToWire-->  wire scene {blocks: [...]}
//
// Wire block (app-data.cfgdb `animation_block`):
//   { id, controller_id, light_id?, light?, pos, color, from?, transition? }
// UI block (see sceneCommands.js):
//   { id, label, color, from?, dir?, start, dur, trans }
//
// `dur` (hold) and `start` are UI-only: the wire queue runs entries back to
// back, so only the fade ramp (`transition.t`, ms) is persisted. `start` is
// derived from cumulative holds on load and never sent.

const clone = (value) => JSON.parse(JSON.stringify(value));

// A block's color reference in wire form. The UI stores picker-native colors
// ({hsv}/{raw}); a preset pick is stored as {Preset: {id}} and passes through.
function wireColor(color) {
  if (!color) return null;
  if (color.Preset) return { Preset: { id: color.Preset.id } };
  if (color.hsv) return { hsv: { ...color.hsv } };
  if (color.raw) return { raw: { ...color.raw } };
  return null;
}

// The UI's native color format from a wire color reference.
function uiColor(color) {
  if (!color) return null;
  if (color.Preset) return { Preset: { id: color.Preset.id } };
  if (color.hsv) return { hsv: { ...color.hsv } };
  if (color.raw) return { raw: { ...color.raw } };
  return null;
}

// Wire transition object -> UI fade seconds. Only the ramp time is persisted;
// the queue policy is fixed ("back") by the playback path.
function wireTransitionToTrans(transition) {
  const t = Number(transition?.t);
  return Number.isFinite(t) ? Math.round(t) / 1000 : 0;
}

// UI fade seconds -> wire transition object.
function transToWireTransition(trans) {
  const t = Math.round((Number(trans) || 0) * 1000);
  return t > 0 ? { cmd: "fade", t } : { cmd: "solid" };
}

// A wire block -> a UI block. Unresolved blocks are dropped by the caller.
function wireBlockToUiBlock(block) {
  const ui = {
    id: block.id,
    label: block.name ?? "",
    color: uiColor(block.color),
    from: uiColor(block.from),
    dir: block.transition?.d === 1 ? 1 : 0,
    start: 0,
    dur: 5,
    trans: wireTransitionToTrans(block.transition),
  };
  return ui;
}

// A UI block -> a wire block. `controllerId`/`lightId`/`light` are the
// resolved wire targets; `pos` is the position within the scene.
function uiBlockToWireBlock(block, { controllerId, lightId, light, pos }) {
  const wire = {
    // Blocks need a stable id on the wire; generated ones (freshly added
    // timeline blocks) get one here.
    id: block.id || `blk-${Math.random().toString(36).slice(2, 10)}`,
    controller_id: String(controllerId),
    pos,
    color: wireColor(block.color),
  };
  if (block.from) wire.from = wireColor(block.from);
  if (lightId) wire.light_id = lightId;
  if (light !== undefined && light !== null && light >= 0) wire.light = light;
  const transition = transToWireTransition(block.trans);
  if (block.dir === 1) transition.d = 1;
  wire.transition = transition;
  return wire;
}

// Group a wire scene's blocks into UI tracks. `resolve` maps a block to its
// light handle: (block) => lightName | null. Blocks without a resolvable
// light are skipped (their controller/light may no longer exist).
export function sceneToUi(wireScene, resolve) {
  const tracks = [];
  const byLight = new Map();
  const blocks = Array.isArray(wireScene?.blocks) ? wireScene.blocks : [];
  for (const block of blocks) {
    const lightName = resolve(block);
    if (!lightName) continue;
    let track = byLight.get(lightName);
    if (!track) {
      track = { light: lightName, blocks: [] };
      byLight.set(lightName, track);
      tracks.push(track);
    }
    track.blocks.push(wireBlockToUiBlock(block));
  }
  return {
    id: wireScene?.id,
    name: wireScene?.name ?? "",
    groupId: wireScene?.group_id ?? "",
    favorite: Boolean(wireScene?.favorite),
    transition: wireScene?.transition ?? 0,
    tracks,
  };
}

// A UI scene -> a wire scene. `resolve` maps a track's light handle to its
// wire targets: (lightName) => { controllerId, lightId?, light? } | null.
// Tracks whose light cannot be resolved are skipped.
export function uiToWire(uiScene, resolve) {
  const blocks = [];
  for (const track of uiScene?.tracks ?? []) {
    const target = resolve(track.light);
    if (!target) continue;
    track.blocks.forEach((block) => {
      blocks.push(
        uiBlockToWireBlock(block, {
          controllerId: target.controllerId,
          lightId: target.lightId,
          light: target.light,
          pos: blocks.length,
        }),
      );
    });
  }
  return {
    id: uiScene.id,
    name: uiScene.name,
    group_id: uiScene.groupId ?? "",
    favorite: Boolean(uiScene.favorite),
    icon: uiScene.icon ?? "scene",
    transition: uiScene.transition ?? 0,
    blocks,
  };
}

export { clone };