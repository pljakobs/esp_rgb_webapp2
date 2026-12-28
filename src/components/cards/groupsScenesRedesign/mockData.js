import { reactive } from "vue";

// Mock data for the groups & scenes redesign prototype (#361).
// Deliberately shows both firmware shapes: a 5.1 controller with multiple
// virtual lights and a 5.0 controller with a single light (arch doc Q10).

export const mockControllers = [
  {
    id: "led-tr",
    name: "led-tr",
    version: "5.1",
    soc: "esp32",
    addr: "192.168.29.224",
    online: true,
    syncStatus: "synchronized", // synchronized | stale | offline
    // `type` drives the light profile (color picker sections): tunable white,
    // RGB, or single-channel brightness (arch doc Q10).
    lights: [
      { name: "Ceiling", type: "WWCW", color: "#ffb26b" },
      { name: "Counter", type: "WWCW", color: "#fff3d6" },
      { name: "Window", type: "RGB", color: "#7fb3ff" },
    ],
  },
  {
    id: "living-rgbww",
    name: "living-rgbww",
    version: "5.0",
    soc: "esp32",
    addr: "192.168.29.225",
    online: true,
    syncStatus: "stale",
    lights: [{ name: "Main", type: "RGBWW", color: "#e8a0ff" }],
  },
  {
    id: "facade-1",
    name: "facade-1",
    version: "5.1",
    soc: "esp8266",
    addr: "192.168.29.226",
    online: false,
    syncStatus: "offline",
    lights: [
      { name: "Strip A", type: "SINGLE", color: "#66e0c2" },
      { name: "Strip B", type: "SINGLE", color: "#66c2e0" },
    ],
  },
  {
    id: "desk-1",
    name: "desk-1",
    version: "5.1",
    soc: "esp32c3",
    addr: "192.168.29.227",
    online: true,
    syncStatus: "synchronized",
    // One light of each remaining type: tunable white (brightness + CT
    // sliders) and single-channel (brightness-only control).
    lights: [
      { name: "Desk Panel", type: "WWCW", color: "#ffe9c9" },
      { name: "Accent LED", type: "SINGLE", color: "#e0c266" },
    ],
  },
];

// Block/preset colors use the picker's native format: `{ hsv: {h, s, v, ct?} }`
// for HSV-picked colors, `{ raw: {r, g, b, ww, cw} }` for RAW-picked colors.
// The hex `color` on lights above is display-only (track swatches).

export const mockGroups = [
  {
    id: "kitchen",
    name: "Kitchen",
    lights: ["Ceiling", "Counter", "Window"], // light names = handles (Q10)
  },
  {
    id: "facade",
    name: "Facade",
    lights: ["Strip A", "Strip B"],
  },
  {
    id: "desk",
    name: "Desk",
    lights: ["Desk Panel", "Accent LED"],
  },
];

export const mockScenes = reactive([
  {
    id: "dinner",
    name: "Dinner",
    groupId: "kitchen",
    favorite: true,
    transition: 2,
    tracks: [
      {
        light: "Ceiling",
        blocks: [
          { label: "Warm", color: { hsv: { h: 28, s: 58, v: 100, ct: 2700 } }, start: 0, dur: 10, trans: 0 },
          { label: "Dim", color: { hsv: { h: 28, s: 66, v: 54, ct: 2700 } }, start: 10, dur: 10, trans: 3 },
        ],
      },
      {
        light: "Counter",
        blocks: [
          { label: "White", color: { hsv: { h: 45, s: 16, v: 100, ct: 3000 } }, start: 0, dur: 6, trans: 0 },
          { label: "Off", color: { hsv: { h: 0, s: 0, v: 16, ct: 3000 } }, start: 6, dur: 14, trans: 2 },
        ],
      },
      {
        light: "Window",
        blocks: [{ label: "Blue", color: { hsv: { h: 215, s: 50, v: 100 } }, start: 0, dur: 20, trans: 0 }],
      },
    ],
  },
  {
    id: "movie-night",
    name: "Movie Night",
    groupId: "kitchen",
    favorite: false,
    transition: 3,
    tracks: [
      {
        light: "Ceiling",
        blocks: [{ label: "Deep dim", color: { hsv: { h: 251, s: 35, v: 36, ct: 2700 } }, start: 0, dur: 20, trans: 3 }],
      },
      {
        light: "Counter",
        blocks: [{ label: "Off", color: { hsv: { h: 252, s: 36, v: 22, ct: 3000 } }, start: 0, dur: 20, trans: 0 }],
      },
      {
        light: "Window",
        blocks: [{ label: "Night blue", color: { hsv: { h: 222, s: 55, v: 18 } }, start: 0, dur: 20, trans: 2 }],
      },
    ],
  },
  {
    id: "welcome",
    name: "Welcome",
    groupId: "facade",
    favorite: true,
    transition: 0,
    tracks: [
      {
        light: "Strip A",
        blocks: [{ label: "Mint", color: { raw: { r: 102, g: 224, b: 194, ww: 0, cw: 0 } }, start: 0, dur: 15, trans: 0 }],
      },
      {
        light: "Strip B",
        blocks: [{ label: "Cyan", color: { raw: { r: 102, g: 194, b: 224, ww: 0, cw: 0 } }, start: 0, dur: 15, trans: 0 }],
      },
    ],
  },
  {
    id: "focus",
    name: "Focus",
    groupId: "desk",
    favorite: false,
    transition: 2,
    tracks: [
      {
        // Tunable white: brightness + CT, stored as hsvct.
        light: "Desk Panel",
        blocks: [
          { label: "Cool", color: { hsv: { h: 0, s: 0, v: 100, ct: 5000 } }, start: 0, dur: 10, trans: 0 },
          { label: "Warm", color: { hsv: { h: 0, s: 0, v: 80, ct: 2700 } }, start: 10, dur: 10, trans: 3 },
        ],
      },
      {
        // Single channel: brightness-only, stored as raw.
        light: "Accent LED",
        blocks: [{ label: "Half", color: { raw: { r: 512, g: 0, b: 0, ww: 0, cw: 0 } }, start: 0, dur: 20, trans: 0 }],
      },
    ],
  },
]);

export const mockPresets = [
  { name: "Warm White", color: { hsv: { h: 45, s: 16, v: 100, ct: 3000 } }, favorite: true },
  { name: "Sunset Orange", color: { hsv: { h: 22, s: 76, v: 100 } }, favorite: true },
  { name: "Deep Blue", color: { hsv: { h: 227, s: 74, v: 69 } }, favorite: false },
  { name: "Soft Pink", color: { hsv: { h: 336, s: 32, v: 95 } }, favorite: false },
  { name: "Mint", color: { raw: { r: 102, g: 224, b: 194, ww: 0, cw: 0 } }, favorite: false },
];

export function lightColor(lightName) {
  for (const c of mockControllers) {
    const l = c.lights.find((x) => x.name === lightName);
    if (l) return l.color;
  }
  return "#8a93a3";
}

export function sceneDuration(scene) {
  let max = 0;
  for (const t of scene.tracks) {
    for (const b of t.blocks) max = Math.max(max, b.start + b.dur);
  }
  return max;
}