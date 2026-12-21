import { describe, it, expect } from "vitest";
import {
  resolveLight,
  blockToCommand,
  trackToCmds,
  sceneToControllerPayloads,
  recomputeStarts,
  trackDuration,
  sceneEnd,
  blockEnd,
  presetToCommands,
  queueLimitFor,
  QUEUE_LIMITS,
  pickerResultToHex,
} from "./sceneCommands";
import { mockControllers, mockScenes } from "./mockData";

describe("resolveLight", () => {
  it("resolves a 5.1 virtual light to controller + index", () => {
    const r = resolveLight("Counter", mockControllers);
    expect(r.controller.id).toBe("led-tr");
    expect(r.lightIndex).toBe(1);
  });

  it("resolves the single light of a 5.0 controller", () => {
    const r = resolveLight("Main", mockControllers);
    expect(r.controller.id).toBe("living-rgbww");
    expect(r.lightIndex).toBe(0);
  });

  it("returns null for an unknown light name", () => {
    expect(resolveLight("Nope", mockControllers)).toBeNull();
  });
});

describe("blockToCommand", () => {
  it("maps a block to a fade command with ramp in ms", () => {
    const cmd = blockToCommand({
      label: "Dim",
      color: "#ffb26b",
      start: 10,
      dur: 10,
      trans: 3,
    });
    expect(cmd.cmd).toBe("fade");
    expect(cmd.ramp).toBe(3000);
    expect(cmd.queue).toBe("back");
    expect(cmd.name).toBe("Dim");
    expect(cmd.raw).toEqual({ r: 255, g: 178, b: 107, ww: 0, cw: 0 });
  });

  it("treats a missing fade as instant", () => {
    const cmd = blockToCommand({ color: "#fff3d6", dur: 5 });
    expect(cmd.ramp).toBe(0);
  });

  it("maps an explicit start point to rawFrom (from/to fade)", () => {
    const cmd = blockToCommand({
      color: "#00ff00",
      from: "#ff0000",
      dur: 5,
      trans: 2,
    });
    expect(cmd.raw).toEqual({ r: 0, g: 255, b: 0, ww: 0, cw: 0 });
    expect(cmd.rawFrom).toEqual({ r: 255, g: 0, b: 0, ww: 0, cw: 0 });
  });

  it("omits rawFrom when no start point is set", () => {
    const cmd = blockToCommand({ color: "#00ff00", dur: 5 });
    expect(cmd).not.toHaveProperty("rawFrom");
  });

  it("maps reverse direction to the firmware direction field", () => {
    expect(blockToCommand({ color: "#00ff00", dir: 1, dur: 5 }).direction).toBe(1);
    expect(blockToCommand({ color: "#00ff00", dir: 0, dur: 5 })).not.toHaveProperty("direction");
    expect(blockToCommand({ color: "#00ff00", dur: 5 })).not.toHaveProperty("direction");
  });
});

describe("trackToCmds", () => {
  it("emits one command per block, tagged with the light index", () => {
    const track = {
      light: "Ceiling",
      blocks: [
        { label: "Warm", color: "#ffb26b", start: 0, dur: 10, trans: 0 },
        { label: "Dim", color: "#8a5a2e", start: 10, dur: 10, trans: 3 },
      ],
    };
    const cmds = trackToCmds(track, 0);
    expect(cmds).toHaveLength(2);
    expect(cmds.every((c) => c.light === 0)).toBe(true);
    expect(cmds.map((c) => c.ramp)).toEqual([0, 3000]);
  });

  it("omits the light field for the implicit single light", () => {
    const track = { light: "Main", blocks: [{ color: "#e8a0ff", dur: 5 }] };
    const cmds = trackToCmds(track, -1);
    expect(cmds[0]).not.toHaveProperty("light");
  });
});

describe("sceneToControllerPayloads", () => {
  it("groups tracks by controller and concatenates their batches", () => {
    const payloads = sceneToControllerPayloads(mockScenes[0], mockControllers);
    expect(Object.keys(payloads)).toEqual(["led-tr"]);
    // Ceiling (2 blocks) + Counter (2) + Window (1) = 5 commands
    expect(payloads["led-tr"].cmds).toHaveLength(5);
    expect(payloads["led-tr"].addr).toBe("192.168.29.224");
    const lights = payloads["led-tr"].cmds.map((c) => c.light);
    expect(lights).toEqual([0, 0, 1, 1, 2]);
  });

  it("skips tracks whose light cannot be resolved", () => {
    const scene = {
      tracks: [
        { light: "Ghost", blocks: [{ color: "#000000", dur: 1 }] },
        {
          light: "Main",
          blocks: [{ color: "#e8a0ff", dur: 1 }],
        },
      ],
    };
    const payloads = sceneToControllerPayloads(scene, mockControllers);
    expect(Object.keys(payloads)).toEqual(["living-rgbww"]);
  });
});

describe("recomputeStarts", () => {
  it("derives starts from cumulative hold; fade does not shift timing", () => {
    const track = {
      blocks: [
        { start: 99, dur: 10, trans: 0 },
        { start: 99, dur: 10, trans: 3 },
        { start: 99, dur: 5, trans: 2 },
      ],
    };
    const out = recomputeStarts(track);
    expect(out.map((b) => b.start)).toEqual([0, 10, 20]);
  });

  it("editing the fade of a block leaves its start and dur untouched", () => {
    const track = {
      blocks: [
        { start: 0, dur: 10, trans: 0 },
        { start: 10, dur: 10, trans: 0 },
      ],
    };
    const before = recomputeStarts(track);
    const blocks = track.blocks.map((b, i) => (i === 1 ? { ...b, trans: 5 } : b));
    const after = recomputeStarts({ blocks });
    expect(after.map((b) => b.start)).toEqual(before.map((b) => b.start));
    expect(after[1].dur).toBe(10);
  });

  it("blockEnd extends the last block to the end of the timeline", () => {
    const track = {
      blocks: [
        { start: 0, dur: 10, trans: 0 },
        { start: 10, dur: 10, trans: 0 },
      ],
    };
    // Non-final blocks end at start + dur.
    expect(blockEnd(track, 0)).toBe(10);
    // The last block is open-ended: it reaches the track end.
    expect(blockEnd(track, 1)).toBe(20);
    // A track whose last block already reaches the end is unchanged.
    const longer = {
      blocks: [{ start: 0, dur: 25, trans: 0 }],
    };
    expect(blockEnd(longer, 0)).toBe(25);
    // With an explicit scene end (longer than this track), the open end
    // extends to the scene end instead of the track end.
    expect(blockEnd(track, 1, 30)).toBe(30);
  });

  it("sceneEnd is the longest track duration", () => {
    expect(
      sceneEnd({
        tracks: [
          { blocks: [{ dur: 10, trans: 0 }] },
          { blocks: [{ dur: 25, trans: 0 }, { dur: 5, trans: 0 }] },
        ],
      }),
    ).toBe(30);
  });

  it("trackDuration sums hold across blocks", () => {
    expect(
      trackDuration({
        blocks: [
          { dur: 10, trans: 0 },
          { dur: 10, trans: 3 },
        ],
      }),
    ).toBe(20);
  });
});

describe("presetToCommands", () => {
  it("a preset is a single-block command series", () => {
    const cmds = presetToCommands(
      { name: "Warm White", color: "#fff3d6", fade: 2 },
      1,
    );
    expect(cmds).toHaveLength(1);
    expect(cmds[0].ramp).toBe(2000);
    expect(cmds[0].light).toBe(1);
    expect(cmds[0].name).toBe("Warm White");
  });
});

describe("pickerResultToHex", () => {
  it("converts an HSV picker result to a hex swatch", () => {
    expect(pickerResultToHex({ hsv: { h: 0, s: 100, v: 100 } })).toBe("#ff0000");
    expect(pickerResultToHex({ hsv: { h: 120, s: 100, v: 100 } })).toBe("#00ff00");
    expect(pickerResultToHex({ hsv: { h: 0, s: 0, v: 50 } })).toBe("#808080");
  });

  it("maps a single-channel RAW result to a grey brightness swatch", () => {
    expect(pickerResultToHex({ raw: [1023] })).toBe("#ffffff");
    expect(pickerResultToHex({ raw: [512] })).toBe("#808080");
    expect(pickerResultToHex({ raw: [0] })).toBe("#000000");
  });

  it("returns null for empty or unknown results", () => {
    expect(pickerResultToHex(null)).toBeNull();
    expect(pickerResultToHex({})).toBeNull();
  });
});

describe("queue limits", () => {
  it("ESP32 allows 100, ESP8266 only 20", () => {
    expect(queueLimitFor({ soc: "esp32" })).toBe(QUEUE_LIMITS.esp32);
    expect(queueLimitFor({ soc: "esp8266" })).toBe(20);
    expect(queueLimitFor(undefined)).toBe(QUEUE_LIMITS.esp32);
  });
});