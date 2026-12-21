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
];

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
          { label: "Warm", color: "#ffb26b", start: 0, dur: 10, trans: 0 },
          { label: "Dim", color: "#8a5a2e", start: 10, dur: 10, trans: 3 },
        ],
      },
      {
        light: "Counter",
        blocks: [
          { label: "White", color: "#fff3d6", start: 0, dur: 6, trans: 0 },
          { label: "Off", color: "#2a2a2a", start: 6, dur: 14, trans: 2 },
        ],
      },
      {
        light: "Window",
        blocks: [{ label: "Blue", color: "#7fb3ff", start: 0, dur: 20, trans: 0 }],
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
        blocks: [{ label: "Deep dim", color: "#3a2f5b", start: 0, dur: 20, trans: 3 }],
      },
      {
        light: "Counter",
        blocks: [{ label: "Off", color: "#241f38", start: 0, dur: 20, trans: 0 }],
      },
      {
        light: "Window",
        blocks: [{ label: "Night blue", color: "#141b2e", start: 0, dur: 20, trans: 2 }],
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
        blocks: [{ label: "Mint", color: "#66e0c2", start: 0, dur: 15, trans: 0 }],
      },
      {
        light: "Strip B",
        blocks: [{ label: "Cyan", color: "#66c2e0", start: 0, dur: 15, trans: 0 }],
      },
    ],
  },
]);

export const mockPresets = [
  { name: "Warm White", color: "#fff3d6", favorite: true },
  { name: "Sunset Orange", color: "#ff8a3d", favorite: true },
  { name: "Deep Blue", color: "#2e4bb0", favorite: false },
  { name: "Soft Pink", color: "#f2a7c3", favorite: false },
  { name: "Mint", color: "#66e0c2", favorite: false },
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