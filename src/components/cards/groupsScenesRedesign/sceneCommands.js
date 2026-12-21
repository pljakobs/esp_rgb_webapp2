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

// Prototype-only: map a swatch hex to RAW channels. Production will carry HSV
// or RAW directly in the block (see block shape below); the mock data predates
// that, so unknown hexes fall back to a neutral warm white.
export function hexToRaw(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return { r: 255, g: 243, b: 214, ww: 0, cw: 0 };
  const n = parseInt(m[1], 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
    ww: 0,
    cw: 0,
  };
}

// Map a picker result back to the block's hex swatch. HSV results (RGB and
// tunable-white lights) convert via HSV -> RGB; single-channel RAW results are
// shown as a grey brightness swatch. `rawMax` is the controller's RAW ceiling
// (classic 10-bit 1023 when not advertised).
export function pickerResultToHex(result, rawMax = 1023) {
  if (!result) return null;
  if (result.hsv) {
    const { h, s, v } = result.hsv;
    const n = hsvToRgb({ h: h ?? 0, s: s ?? 0, v: v ?? 0 });
    return (
      "#" +
      [n.r, n.g, n.b]
        .map((c) => Math.round(c).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  if (Array.isArray(result.raw)) {
    const level = Math.round(((result.raw[0] ?? 0) / rawMax) * 255);
    const g = Math.max(0, Math.min(255, level));
    return (
      "#" +
      [g, g, g].map((c) => c.toString(16).padStart(2, "0")).join("")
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
// `color` is the END point (firmware default); an explicit `from` start point
// maps to `rawFrom` (from/to fade). `dir` 1 = reverse maps to the firmware
// `direction` field (hue-rotation direction). `start` is UI-derived
// (cumulative); on the wire only `ramp` and the hold matter.
export function blockToCommand(block) {
  const cmd = {
    cmd: "fade",
    raw: hexToRaw(block.color),
    ramp: Math.round((block.trans ?? 0) * 1000),
    queue: "back",
  };
  if (block.from) cmd.rawFrom = hexToRaw(block.from);
  if (block.dir === 1) cmd.direction = 1;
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
// (one fade/solid command series), stored per light in appData.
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