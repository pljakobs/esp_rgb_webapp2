// Internal command format for scenes and presets (#361/#363).
//
// The user abstraction is per LIGHT; the firmware API is per CONTROLLER with an
// optional light index. This module owns the mapping:
//
//   light name  --resolveLight-->  { controller, lightIndex }
//   track       --trackToCmds-->   firmware `cmds` batch (one entry per block)
//
// The firmware `/color` endpoint accepts a `cmds` batch executed in sequence;
// each entry is one timeline BLOCK. There are no absolute timestamps on the
// wire: a block's fade is its `ramp` (ms), and the queue runs entries back to
// back. The UI's `start`/`dur` are derived from cumulative ramps plus holds.
//
// Queue capacity is SoC-dependent: 100 on ESP32, 20 on ESP8266
// (RGBWW_ANIMATIONQSIZE, firmware Components/RGBWWLed/RGBWWconst.h).

export const QUEUE_LIMITS = { esp32: 100, esp8266: 20 };

export function queueLimitFor(controller) {
  return controller?.soc === "esp8266"
    ? QUEUE_LIMITS.esp8266
    : QUEUE_LIMITS.esp32;
}

// Resolve a light-name handle to its controller + light index.
// 5.0 controllers expose a single implicit light (index 0); 5.1+ virtual
// lights are addressed by index within the controller.
export function resolveLight(lightName, controllers) {
  for (const c of controllers) {
    const idx = (c.lights ?? []).findIndex((l) => l.name === lightName);
    if (idx >= 0) return { controller: c, lightIndex: idx };
    if (!c.lights?.length && c.defaultLight === lightName) {
      return { controller: c, lightIndex: 0 };
    }
  }
  return null;
}

// Expand a scene's track list with the lights of the scene's group: every
// light the group owns that has no track yet gets an empty track, so the
// timeline shows all group lights and blocks can be added to them. Tracks
// whose light is not a group member are kept as-is.
export function expandTracksForGroup(scene, groups, controllers) {
  const tracks = [...(scene.tracks ?? [])];
  const group = (groups ?? []).find((g) => g.id === scene.groupId);
  if (!group) return tracks;
  for (const name of group.lights ?? []) {
    if (tracks.some((t) => t.light === name)) continue;
    const resolved = resolveLight(name, controllers ?? []);
    if (!resolved) continue;
    tracks.push({ light: name, blocks: [] });
  }
  return tracks;
}

// Normalize a picker result into the block's native color format. The picker
// semantics define the format: the HSV picker emits hsvct (stored as
// `{ hsv: {h, s, v, ct?} }`), the RAW picker emits raw channels (stored as
// `{ raw: {r, g, b, ww, cw} }`), and the preset picker emits the preset.
// Single-channel lights emit `{ raw: [level] }` (indexed), normalized to the
// first channel.
export function pickerResultToColor(result) {
  if (!result) return null;
  if (result.hsv) {
    const hsv = {
      h: result.hsv.h ?? 0,
      s: result.hsv.s ?? 0,
      v: result.hsv.v ?? 0,
    };
    if (result.hsv.ct !== undefined) hsv.ct = result.hsv.ct;
    else if (result.ct !== undefined) hsv.ct = result.ct;
    return { hsv };
  }
  if (Array.isArray(result.raw)) {
    return { raw: { r: result.raw[0] ?? 0, g: 0, b: 0, ww: 0, cw: 0 } };
  }
  if (result.raw && typeof result.raw === "object") {
    return {
      raw: {
        r: result.raw.r ?? 0,
        g: result.raw.g ?? 0,
        b: result.raw.b ?? 0,
        ww: result.raw.ww ?? 0,
        cw: result.raw.cw ?? 0,
      },
    };
  }
  return null;
}

// Display-only hex for a block color (timeline blocks, swatches). HSV colors
// convert via HSV -> RGB; RAW colors approximate the RGB channels (white/cw
// channels are not visible in a plain swatch).
export function colorToHex(color) {
  if (!color) return null;
  if (color.hsv) {
    const { h, s, v } = color.hsv;
    const n = hsvToRgb({ h: h ?? 0, s: s ?? 0, v: v ?? 0 });
    return (
      "#" +
      [n.r, n.g, n.b]
        .map((c) => Math.round(c).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  if (color.raw) {
    const clamp = (c) => Math.max(0, Math.min(255, Math.round(c ?? 0)));
    return (
      "#" +
      [clamp(color.raw.r), clamp(color.raw.g), clamp(color.raw.b)]
        .map((c) => c.toString(16).padStart(2, "0"))
        .join("")
    );
  }
  return null;
}

// HSV -> RGB (h 0..360, s/v 0..100), matching the app's HSV convention.
function hsvToRgb({ h, s, v }) {
  const sat = s / 100;
  const val = v / 100;
  const c = val * sat;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) {
    r = c;
    g = x;
  } else if (hp < 2) {
    r = x;
    g = c;
  } else if (hp < 3) {
    g = c;
    b = x;
  } else if (hp < 4) {
    g = x;
    b = c;
  } else if (hp < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const m = val - c;
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

// One timeline block -> one firmware command entry.
// Block shape (internal, stored in appData and sent as-is per light):
//   { label, color, from?, dir?, start, dur, trans }
// `color` (end point) and `from` (start point) carry the picker's native
// format: `{ hsv: {h, s, v, ct?} }` or `{ raw: {r, g, b, ww, cw} }`. The
// firmware fades within one representation (`hsv.from` / `raw.from`); there is
// no direct hsvct <-> raw conversion, so a from/to fade requires both points
// in the same format. `dir` 1 = reverse maps to the firmware `d` field
// (hue-rotation direction). `start` is UI-derived (cumulative); on the wire
// only the ramp and the hold matter.
export function blockToCommand(block) {
  const cmd = {
    cmd: "fade",
    t: Math.round((block.trans ?? 0) * 1000),
    q: "back",
  };
  const color = block.color;
  const from = block.from;
  if (color?.hsv) {
    cmd.hsv = { ...color.hsv };
    if (from?.hsv) cmd.hsv.from = { ...from.hsv };
  } else if (color?.raw) {
    cmd.raw = { ...color.raw };
    if (from?.raw) cmd.raw.from = { ...from.raw };
  }
  if (block.dir === 1) cmd.d = 1;
  if (block.label) cmd.name = block.label;
  return cmd;
}

// A track -> the `cmds` batch for one light. `lightIndex` is resolved from the
// light name by the caller (resolveLight); -1/undefined means the controller's
// single implicit light (5.0 shape).
export function trackToCmds(track, lightIndex) {
  const cmds = track.blocks.map(blockToCommand);
  if (lightIndex >= 0) {
    for (const c of cmds) c.light = lightIndex;
  }
  return cmds;
}

// A scene -> the full per-controller payload:
//   { [controllerId]: { addr, cmds: [...] } }
// Blocks of all lights on the same controller are concatenated into one batch
// (the firmware queue is per controller; light targeting rides on each entry).
export function sceneToControllerPayloads(scene, controllers) {
  const payloads = {};
  for (const track of scene.tracks) {
    const resolved = resolveLight(track.light, controllers);
    if (!resolved) continue;
    const { controller, lightIndex } = resolved;
    const entry =
      payloads[controller.id] ??
      (payloads[controller.id] = { addr: controller.addr, cmds: [] });
    entry.cmds.push(...trackToCmds(track, lightIndex));
  }
  return payloads;
}

// Derived UI timing from a track's blocks: each block starts where the previous
// one's hold ends. `dur` is the block's measured time (hold + fade-in) and is
// NOT changed by editing the fade: the fade-in overlaps the previous block's
// hold, so adding a fade never shifts this block or the ones after it.
export function recomputeStarts(track) {
  let t = 0;
  return track.blocks.map((b) => {
    const out = { ...b, start: t };
    t += b.dur;
    return out;
  });
}

export function trackDuration(track) {
  return track.blocks.reduce((sum, b) => sum + b.dur, 0);
}

// The timeline ends where the longest track ends; shorter tracks hold their
// last color until then (a light without a new command keeps its setting).
export function sceneEnd(scene) {
  return scene.tracks.reduce((max, t) => Math.max(max, trackDuration(t)), 0);
}

// A light without a new command keeps its last setting, so the last block of
// a track is open-ended: it visually extends to the end of the timeline.
export function blockEnd(track, i, sceneEndSec) {
  const b = track.blocks[i];
  if (!b) return 0;
  if (i < track.blocks.length - 1) return b.start + b.dur;
  return Math.max(b.start + b.dur, sceneEndSec ?? trackDuration(track));
}

// Presets use the same internal format: a preset is a single-block "scene"
// (one fade/solid command series), stored per light in appData. `color` is a
// picker-native color object (see blockToCommand).
export function presetToCommands(preset, lightIndex) {
  const block = {
    label: preset.name,
    color: preset.color,
    from: preset.from ?? null,
    dir: preset.dir ?? 0,
    start: 0,
    dur: 0,
    trans: preset.fade ?? 0,
  };
  return trackToCmds({ blocks: [block] }, lightIndex);
}