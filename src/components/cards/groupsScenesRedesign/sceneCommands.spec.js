import { describe, it, expect } from "vitest";
import {
  resolveLight,
  blockToCommand,
  trackToCmds,
  sceneToControllerPayloads,
  expandTracksForGroup,
  recomputeStarts,
  trackDuration,
  sceneEnd,
  blockEnd,
  presetToCommands,
  queueLimitFor,
  QUEUE_LIMITS,
  pickerResultToColor,
  colorToHex,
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

  it("resolves the tunable-white and single-channel lights of desk-1", () => {
    const tw = resolveLight("Desk Panel", mockControllers);
    expect(tw.controller.id).toBe("desk-1");
    expect(tw.lightIndex).toBe(0);
    const single = resolveLight("Accent LED", mockControllers);
    expect(single.controller.id).toBe("desk-1");
    expect(single.lightIndex).toBe(1);
  });

  it("returns null for an unknown light name", () => {
    expect(resolveLight("Nope", mockControllers)).toBeNull();
  });
});

describe("blockToCommand", () => {
  it("maps an hsvct block to a fade command with ramp in ms", () => {
    const cmd = blockToCommand({
      label: "Dim",
      color: { hsv: { h: 28, s: 58, v: 100, ct: 2700 } },
      start: 10,
      dur: 10,
      trans: 3,
    });
    expect(cmd.cmd).toBe("fade");
    expect(cmd.t).toBe(3000);
    expect(cmd.q).toBe("back");
    expect(cmd.name).toBe("Dim");
    expect(cmd.hsv).toEqual({ h: 28, s: 58, v: 100, ct: 2700 });
    expect(cmd).not.toHaveProperty("raw");
  });

  it("maps a raw block to a raw fade command", () => {
    const cmd = blockToCommand({
      color: { raw: { r: 102, g: 224, b: 194, ww: 0, cw: 0 } },
      dur: 5,
    });
    expect(cmd.raw).toEqual({ r: 102, g: 224, b: 194, ww: 0, cw: 0 });
    expect(cmd).not.toHaveProperty("hsv");
  });

  it("treats a missing fade as instant", () => {
    const cmd = blockToCommand({ color: { hsv: { h: 0, s: 0, v: 100 } }, dur: 5 });
    expect(cmd.t).toBe(0);
  });

  it("maps an explicit hsvct start point to hsv.from (from/to fade)", () => {
    const cmd = blockToCommand({
      color: { hsv: { h: 120, s: 100, v: 100 } },
      from: { hsv: { h: 0, s: 100, v: 100 } },
      dur: 5,
      trans: 2,
    });
    expect(cmd.hsv).toEqual({ h: 120, s: 100, v: 100, from: { h: 0, s: 100, v: 100 } });
  });

  it("maps an explicit raw start point to raw.from (from/to fade)", () => {
    const cmd = blockToCommand({
      color: { raw: { r: 0, g: 255, b: 0, ww: 0, cw: 0 } },
      from: { raw: { r: 255, g: 0, b: 0, ww: 0, cw: 0 } },
      dur: 5,
    });
    expect(cmd.raw).toEqual({
      r: 0,
      g: 255,
      b: 0,
      ww: 0,
      cw: 0,
      from: { r: 255, g: 0, b: 0, ww: 0, cw: 0 },
    });
  });

  it("omits the nested from when no start point is set", () => {
    const cmd = blockToCommand({ color: { hsv: { h: 0, s: 0, v: 100 } }, dur: 5 });
    expect(cmd.hsv).not.toHaveProperty("from");
  });

  it("maps reverse direction to the firmware d field", () => {
    const color = { hsv: { h: 120, s: 100, v: 100 } };
    expect(blockToCommand({ color, dir: 1, dur: 5 }).d).toBe(1);
    expect(blockToCommand({ color, dir: 0, dur: 5 })).not.toHaveProperty("d");
    expect(blockToCommand({ color, dur: 5 })).not.toHaveProperty("d");
  });
});

describe("trackToCmds", () => {
  it("emits one command per block, tagged with the light index", () => {
    const track = {
      light: "Ceiling",
      blocks: [
        { label: "Warm", color: { hsv: { h: 28, s: 58, v: 100 } }, start: 0, dur: 10, trans: 0 },
        { label: "Dim", color: { hsv: { h: 28, s: 66, v: 54 } }, start: 10, dur: 10, trans: 3 },
      ],
    };
    const cmds = trackToCmds(track, 0);
    expect(cmds).toHaveLength(2);
    expect(cmds.every((c) => c.light === 0)).toBe(true);
    expect(cmds.map((c) => c.t)).toEqual([0, 3000]);
  });

  it("omits the light field for the implicit single light", () => {
    const track = { light: "Main", blocks: [{ color: { hsv: { h: 300, s: 37, v: 100 } }, dur: 5 }] };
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
        { light: "Ghost", blocks: [{ color: { hsv: { h: 0, s: 0, v: 0 } }, dur: 1 }] },
        {
          light: "Main",
          blocks: [{ color: { hsv: { h: 300, s: 37, v: 100 } }, dur: 1 }],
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
      { name: "Warm White", color: { hsv: { h: 45, s: 16, v: 100, ct: 3000 } }, fade: 2 },
      1,
    );
    expect(cmds).toHaveLength(1);
    expect(cmds[0].t).toBe(2000);
    expect(cmds[0].light).toBe(1);
    expect(cmds[0].name).toBe("Warm White");
    expect(cmds[0].hsv).toEqual({ h: 45, s: 16, v: 100, ct: 3000 });
  });
});

describe("pickerResultToColor", () => {
  it("keeps an HSV picker result in its native hsvct format", () => {
    expect(
      pickerResultToColor({ hsv: { h: 28, s: 58, v: 100 }, ct: 2700 }),
    ).toEqual({ hsv: { h: 28, s: 58, v: 100, ct: 2700 } });
    expect(pickerResultToColor({ hsv: { h: 0, s: 0, v: 50 } })).toEqual({
      hsv: { h: 0, s: 0, v: 50 },
    });
  });

  it("keeps a named RAW picker result in its native format", () => {
    expect(
      pickerResultToColor({ raw: { r: 10, g: 20, b: 30, ww: 40, cw: 50 } }),
    ).toEqual({ raw: { r: 10, g: 20, b: 30, ww: 40, cw: 50 } });
  });

  it("normalizes a single-channel indexed RAW result", () => {
    expect(pickerResultToColor({ raw: [512] })).toEqual({
      raw: { r: 512, g: 0, b: 0, ww: 0, cw: 0 },
    });
  });

  it("returns null for empty or unknown results", () => {
    expect(pickerResultToColor(null)).toBeNull();
    expect(pickerResultToColor({})).toBeNull();
  });
});

describe("colorToHex", () => {
  it("converts an hsvct color to a display hex", () => {
    expect(colorToHex({ hsv: { h: 0, s: 100, v: 100 } })).toBe("#ff0000");
    expect(colorToHex({ hsv: { h: 120, s: 100, v: 100 } })).toBe("#00ff00");
    expect(colorToHex({ hsv: { h: 0, s: 0, v: 50 } })).toBe("#808080");
  });

  it("approximates a raw color by its RGB channels", () => {
    expect(colorToHex({ raw: { r: 255, g: 0, b: 0, ww: 0, cw: 0 } })).toBe("#ff0000");
    expect(colorToHex({ raw: { r: 0, g: 0, b: 0, ww: 255, cw: 0 } })).toBe("#000000");
  });

  it("returns null for empty colors", () => {
    expect(colorToHex(null)).toBeNull();
    expect(colorToHex({})).toBeNull();
  });
});

describe("queue limits", () => {
  it("ESP32 allows 100, ESP8266 only 20", () => {
    expect(queueLimitFor({ soc: "esp32" })).toBe(QUEUE_LIMITS.esp32);
    expect(queueLimitFor({ soc: "esp8266" })).toBe(20);
    expect(queueLimitFor(undefined)).toBe(QUEUE_LIMITS.esp32);
  });
});

describe("expandTracksForGroup", () => {
  const groups = [
    { id: "g1", name: "Büro", lights: ["Ceiling", "Counter", "Ghost"] },
  ];

  it("adds an empty track per group light without one", () => {
    const scene = {
      groupId: "g1",
      tracks: [{ light: "Ceiling", blocks: [{ dur: 1 }] }],
    };
    const tracks = expandTracksForGroup(scene, groups, mockControllers);
    expect(tracks.map((t) => t.light)).toEqual(["Ceiling", "Counter"]);
    // The existing track is untouched; new tracks start empty.
    expect(tracks[0].blocks).toHaveLength(1);
    expect(tracks[1].blocks).toHaveLength(0);
  });

  it("keeps tracks as-is without a group or unknown group", () => {
    const scene = { groupId: "", tracks: [{ light: "Main", blocks: [] }] };
    expect(expandTracksForGroup(scene, groups, mockControllers)).toEqual(
      scene.tracks,
    );
    const unknown = { groupId: "nope", tracks: [{ light: "Main", blocks: [] }] };
    expect(expandTracksForGroup(unknown, groups, mockControllers)).toEqual(
      unknown.tracks,
    );
  });

  it("does not mutate the original track list", () => {
    const scene = { groupId: "g1", tracks: [] };
    const tracks = expandTracksForGroup(scene, groups, mockControllers);
    expect(scene.tracks).toHaveLength(0);
    expect(tracks).not.toBe(scene.tracks);
  });
});