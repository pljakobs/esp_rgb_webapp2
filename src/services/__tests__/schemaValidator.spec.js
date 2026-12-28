import { describe, it, expect } from "vitest";
import {
  validatePreset,
  validateScene,
  validateGroup,
  validateHSV,
  validateRaw,
  validateTransition,
  validateBatch,
} from "../schemaValidator.js";

describe("schemaValidator", () => {
  describe("validateHSV", () => {
    it("should validate a correct HSV color", () => {
      const hsv = { h: 180, s: 50, v: 75, ct: 5000 };
      const result = validateHSV(hsv);
      expect(result).toEqual({ h: 180, s: 50, v: 75, ct: 5000 });
    });

    it("should coerce float values to integers", () => {
      const hsv = { h: 180.7, s: 50.3, v: 75.9, ct: 5000.2 };
      const result = validateHSV(hsv);
      expect(result).toEqual({ h: 180, s: 50, v: 75, ct: 5000 });
    });

    it("should clamp h to valid range (0-359)", () => {
      expect(validateHSV({ h: 400, s: 50, v: 75 })).toMatchObject({ h: 359 });
      expect(validateHSV({ h: -10, s: 50, v: 75 })).toMatchObject({ h: 0 });
    });

    it("should clamp s and v to valid range (0-100)", () => {
      expect(validateHSV({ h: 180, s: 150, v: 75 })).toMatchObject({ s: 100 });
      expect(validateHSV({ h: 180, s: -10, v: 75 })).toMatchObject({ s: 0 });
      expect(validateHSV({ h: 180, s: 50, v: 150 })).toMatchObject({ v: 100 });
      expect(validateHSV({ h: 180, s: 50, v: -10 })).toMatchObject({ v: 0 });
    });

    it("should clamp ct to valid range (0-10000)", () => {
      expect(validateHSV({ h: 180, s: 50, v: 75, ct: 15000 })).toMatchObject({
        ct: 10000,
      });
      expect(validateHSV({ h: 180, s: 50, v: 75, ct: -100 })).toMatchObject({
        ct: 0,
      });
    });

    it("should default ct to 0 if not provided", () => {
      const result = validateHSV({ h: 180, s: 50, v: 75 });
      expect(result.ct).toBe(0);
    });

    it("should throw error if h, s, or v is missing", () => {
      expect(() => validateHSV({ s: 50, v: 75 })).toThrow(
        "HSV color must have h, s, and v",
      );
      expect(() => validateHSV({ h: 180, v: 75 })).toThrow(
        "HSV color must have h, s, and v",
      );
      expect(() => validateHSV({ h: 180, s: 50 })).toThrow(
        "HSV color must have h, s, and v",
      );
    });
  });

  describe("validateRaw", () => {
    it("should validate a correct raw color", () => {
      const raw = { r: 512, g: 256, b: 128, ww: 64, cw: 32 };
      const result = validateRaw(raw);
      expect(result).toEqual({ r: 512, g: 256, b: 128, ww: 64, cw: 32 });
    });

    it("should coerce float values to integers", () => {
      const raw = { r: 512.7, g: 256.3, b: 128.9, ww: 64.2, cw: 32.8 };
      const result = validateRaw(raw);
      expect(result).toEqual({ r: 512, g: 256, b: 128, ww: 64, cw: 32 });
    });

    it("should clamp values to valid range (0-1023)", () => {
      expect(
        validateRaw({ r: 1500, g: 256, b: 128, ww: 64, cw: 32 }),
      ).toMatchObject({ r: 1023 });
      expect(
        validateRaw({ r: -10, g: 256, b: 128, ww: 64, cw: 32 }),
      ).toMatchObject({ r: 0 });
      expect(
        validateRaw({ r: 512, g: 1500, b: 128, ww: 64, cw: 32 }),
      ).toMatchObject({ g: 1023 });
      expect(
        validateRaw({ r: 512, g: 256, b: -10, ww: 64, cw: 32 }),
      ).toMatchObject({ b: 0 });
    });

    it("should clamp values to an advertised higher RAW range", () => {
      expect(
        validateRaw(
          { r: 5000, g: 4000, b: 128, ww: 64, cw: 32 },
          4095,
        ),
      ).toMatchObject({ r: 4095, g: 4000 });
    });

    it("should default ww and cw to 0 if not provided", () => {
      const result = validateRaw({ r: 512, g: 256, b: 128 });
      expect(result.ww).toBe(0);
      expect(result.cw).toBe(0);
    });

    it("should throw error if r, g, or b is missing", () => {
      expect(() => validateRaw({ g: 256, b: 128 })).toThrow(
        "Raw color must have r, g, and b",
      );
      expect(() => validateRaw({ r: 512, b: 128 })).toThrow(
        "Raw color must have r, g, and b",
      );
      expect(() => validateRaw({ r: 512, g: 256 })).toThrow(
        "Raw color must have r, g, and b",
      );
    });
  });

  describe("validateTransition", () => {
    it("should validate a correct transition", () => {
      const transition = {
        cmd: "fade",
        d: 1000,
        t: 500,
        s: 250,
        q: "0",
        r: false,
      };
      const result = validateTransition(transition);
      expect(result).toEqual({
        cmd: "fade",
        d: 1000,
        t: 500,
        s: 250,
        q: "0",
        r: false,
      });
    });

    it("should coerce d, t, s to integers", () => {
      const transition = {
        cmd: "fade",
        d: 1000.7,
        t: 500.3,
        s: 250.9,
        q: "0",
        r: false,
      };
      const result = validateTransition(transition);
      expect(result).toMatchObject({ d: 1000, t: 500, s: 250 });
    });

    it("should handle missing optional fields", () => {
      const transition = { cmd: "fade", d: 1000 };
      const result = validateTransition(transition);
      expect(result.cmd).toBe("fade");
      expect(result.d).toBe(1000);
    });

    it("should throw error if cmd is missing", () => {
      expect(() => validateTransition({ d: 1000 })).toThrow(
        "Transition must have a cmd",
      );
    });
  });

  describe("validatePreset", () => {
    it("validates indexed RAW metadata without a legacy color union", () => {
      const preset = {
        id: "raw", name: "Mix", raw_channels: [250, 750], light_type: "WWCW",
        light_favorites: [{ light_id: "white", favorite: false }],
      };
      const result = validatePreset(preset);
      expect(result.raw_channels).toEqual([250, 750]);
      expect(result.raw_channels).not.toBe(preset.raw_channels);
      expect(result.light_favorites).toEqual(preset.light_favorites);
    });

    it("accepts indexed RAW values up to an advertised higher maximum", () => {
      const preset = {
        id: "raw",
        name: "Mix",
        raw_channels: [250, 4000],
        light_type: "WWCW",
      };
      expect(validatePreset(preset, 4095).raw_channels).toEqual([250, 4000]);
      expect(() => validatePreset(preset, 3000)).toThrow(/0 to 3000/);
    });

    it.each([
      { raw_channels: [250], light_type: "WWCW" },
      { raw_channels: [250, 750], light_type: "unknown" },
      { raw_channels: [-1, 750], light_type: "WWCW" },
      { raw_channels: [250, 1024], light_type: "WWCW" },
      { raw_channels: [250, 0.5], light_type: "WWCW" },
      { raw_channels: [250, true], light_type: "WWCW" },
      { raw_channels: "250,750", light_type: "WWCW" },
    ])("rejects invalid indexed RAW metadata: %j", (metadata) => {
      expect(() => validatePreset({ id: "raw", name: "Mix", ...metadata })).toThrow();
    });

    it.each([null, {}, [{ light_id: "white", favorite: 1 }], [{ favorite: true }]])(
      "rejects malformed per-light overrides: %j", (light_favorites) => {
        expect(() => validatePreset({
          id: "hsv", name: "Color", color: { hsv: { h: 0, s: 0, v: 50 } },
          light_favorites,
        })).toThrow("light_favorites");
      },
    );

    it("should validate a correct preset with HSV color", () => {
      const preset = {
        id: "preset-1",
        name: "Test Preset",
        ts: 1234567890,
        favorite: true,
        icon: "palette",
        color: {
          hsv: { h: 180, s: 50, v: 75, ct: 5000 },
        },
      };
      const result = validatePreset(preset);
      expect(result.id).toBe("preset-1");
      expect(result.name).toBe("Test Preset");
      expect(result.ts).toBe(1234567890);
      expect(result.favorite).toBe(true);
      expect(result.color.hsv).toEqual({ h: 180, s: 50, v: 75, ct: 5000 });
    });

    it("should validate a correct preset with raw color", () => {
      const preset = {
        id: "preset-2",
        name: "Raw Preset",
        color: {
          raw: { r: 512, g: 256, b: 128, ww: 64, cw: 32 },
        },
      };
      const result = validatePreset(preset);
      expect(result.color.raw).toEqual({
        r: 512,
        g: 256,
        b: 128,
        ww: 64,
        cw: 32,
      });
    });

    it("should coerce ts to integer", () => {
      const preset = {
        id: "preset-3",
        name: "Float TS",
        ts: 1234567890.567,
        color: { hsv: { h: 180, s: 50, v: 75 } },
      };
      const result = validatePreset(preset);
      expect(result.ts).toBe(1234567890);
    });

    it("should generate ts if not provided", () => {
      const preset = {
        id: "preset-4",
        name: "No TS",
        color: { hsv: { h: 180, s: 50, v: 75 } },
      };
      const result = validatePreset(preset);
      expect(result.ts).toBeGreaterThan(0);
      expect(Number.isInteger(result.ts)).toBe(true);
    });

    it('should default icon to "palette" if not provided', () => {
      const preset = {
        id: "preset-5",
        name: "No Icon",
        color: { hsv: { h: 180, s: 50, v: 75 } },
      };
      const result = validatePreset(preset);
      expect(result.icon).toBe("palette");
    });

    it("should coerce favorite to boolean", () => {
      const preset1 = {
        id: "preset-6",
        name: "Truthy Favorite",
        favorite: "yes",
        color: { hsv: { h: 180, s: 50, v: 75 } },
      };
      expect(validatePreset(preset1).favorite).toBe(true);

      const preset2 = {
        id: "preset-7",
        name: "Falsy Favorite",
        favorite: 0,
        color: { hsv: { h: 180, s: 50, v: 75 } },
      };
      expect(validatePreset(preset2).favorite).toBe(false);
    });

    it("should coerce color HSV values to integers", () => {
      const preset = {
        id: "preset-8",
        name: "Float HSV",
        color: { hsv: { h: 180.7, s: 50.3, v: 75.9, ct: 5000.2 } },
      };
      const result = validatePreset(preset);
      expect(result.color.hsv).toEqual({ h: 180, s: 50, v: 75, ct: 5000 });
    });

    it("should coerce color raw values to integers", () => {
      const preset = {
        id: "preset-9",
        name: "Float Raw",
        color: { raw: { r: 512.7, g: 256.3, b: 128.9, ww: 64.2, cw: 32.8 } },
      };
      const result = validatePreset(preset);
      expect(result.color.raw).toEqual({
        r: 512,
        g: 256,
        b: 128,
        ww: 64,
        cw: 32,
      });
    });

    it("should throw error if id is missing", () => {
      expect(() =>
        validatePreset({
          name: "No ID",
          color: { hsv: { h: 180, s: 50, v: 75 } },
        }),
      ).toThrow("Preset must have a string id");
    });

    it("should throw error if name is missing", () => {
      expect(() =>
        validatePreset({
          id: "no-name",
          color: { hsv: { h: 180, s: 50, v: 75 } },
        }),
      ).toThrow("Preset must have a string name");
    });

    it("should throw error if color is missing", () => {
      expect(() =>
        validatePreset({ id: "no-color", name: "No Color" }),
      ).toThrow("Preset must have a color");
    });

    it("should throw error if color has neither hsv nor raw", () => {
      expect(() =>
        validatePreset({ id: "bad-color", name: "Bad Color", color: {} }),
      ).toThrow("Preset color must have either hsv or raw");
    });
  });

  describe("validateScene", () => {
    it("should validate a correct scene", () => {
      const scene = {
        id: "scene-1",
        name: "Test Scene",
        group_id: "group-1",
        ts: 1234567890,
        icon: "scene",
        transition: { cmd: "fade", d: 1000, t: 500, s: 250, q: "0", r: false },
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0,
            color: { hsv: { h: 180, s: 50, v: 75, ct: 5000 } },
          },
        ],
      };
      const result = validateScene(scene);
      expect(result.id).toBe("scene-1");
      expect(result.name).toBe("Test Scene");
      expect(result.group_id).toBe("group-1");
      expect(result.ts).toBe(1234567890);
      expect(result.transition.d).toBe(1000);
      expect(result.blocks[0].pos).toBe(0);
      expect(result.blocks[0].color.hsv).toEqual({
        h: 180,
        s: 50,
        v: 75,
        ct: 5000,
      });
    });

    it("should coerce ts to integer", () => {
      const scene = {
        id: "scene-2",
        name: "Float TS",
        group_id: "group-1",
        ts: 1234567890.567,
        blocks: [],
      };
      const result = validateScene(scene);
      expect(result.ts).toBe(1234567890);
    });

    it("should generate ts if not provided", () => {
      const scene = {
        id: "scene-3",
        name: "No TS",
        group_id: "group-1",
        blocks: [],
      };
      const result = validateScene(scene);
      expect(result.ts).toBeGreaterThan(0);
      expect(Number.isInteger(result.ts)).toBe(true);
    });

    it('should default icon to "scene" if not provided', () => {
      const scene = {
        id: "scene-4",
        name: "No Icon",
        group_id: "group-1",
        blocks: [],
      };
      const result = validateScene(scene);
      expect(result.icon).toBe("scene");
    });

    it("should validate transition integers", () => {
      const scene = {
        id: "scene-5",
        name: "Float Transition",
        group_id: "group-1",
        transition: { cmd: "fade", d: 1000.7, t: 500.3, s: 250.9 },
        blocks: [],
      };
      const result = validateScene(scene);
      expect(result.transition).toMatchObject({ d: 1000, t: 500, s: 250 });
    });

    it("should validate setting pos as integer", () => {
      const scene = {
        id: "scene-6",
        name: "Float Pos",
        group_id: "group-1",
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0.7,
            color: { hsv: { h: 180, s: 50, v: 75 } },
          },
        ],
      };
      const result = validateScene(scene);
      expect(result.blocks[0].pos).toBe(0);
    });

    it("should validate setting color HSV integers", () => {
      const scene = {
        id: "scene-7",
        name: "Float Color",
        group_id: "group-1",
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0,
            color: { hsv: { h: 180.7, s: 50.3, v: 75.9, ct: 5000.2 } },
          },
        ],
      };
      const result = validateScene(scene);
      expect(result.blocks[0].color.hsv).toEqual({
        h: 180,
        s: 50,
        v: 75,
        ct: 5000,
      });
    });

    it("should validate setting transition integers", () => {
      const scene = {
        id: "scene-8",
        name: "Float Setting Transition",
        group_id: "group-1",
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0,
            transition: { cmd: "fade", d: 1000.7, t: 500.3, s: 250.9 },
          },
        ],
      };
      const result = validateScene(scene);
      expect(result.blocks[0].transition).toMatchObject({
        d: 1000,
        t: 500,
        s: 250,
      });
    });

    it.each([-1, 0, 7, 65535])(
      "preserves valid target index %s and stable identity",
      (light) => {
        const scene = {
          id: "scene-light",
          name: "Light Target",
          group_id: "group-1",
          blocks: [
            {
              id: "block-1",
              controller_id: "ctrl-1",
              pos: 0,
              light,
              light_id: "light-uuid",
            },
          ],
        };
        const result = validateScene(scene);
        expect(result.blocks[0]).toEqual({
          id: "block-1",
          controller_id: "ctrl-1",
          pos: 0,
          light,
          light_id: "light-uuid",
        });
      },
    );

    it.each([-2, 65536, 1.5, "7", null, NaN, Infinity])(
      "rejects invalid index %s rather than routing to a default",
      (light) => {
        expect(() =>
          validateScene({
            id: "scene-light",
            name: "Light Target",
            group_id: "group-1",
            blocks: [
              { id: "block-1", controller_id: "ctrl-1", pos: 0, light },
            ],
          }),
        ).toThrow("light must be an integer");
      },
    );

    it.each([null, "", "light-uuid"])(
      "preserves firmware light_id value %s",
      (lightId) => {
        const result = validateScene({
          id: "scene-light",
          name: "Light Target",
          group_id: "group-1",
          blocks: [
            { id: "block-1", controller_id: "ctrl-1", pos: 0, light_id: lightId },
          ],
        });
        expect(result.blocks[0].light_id).toBe(lightId);
      },
    );

    it.each([7, {}, false])(
      "rejects non-string light identity %s",
      (lightId) => {
        expect(() =>
          validateScene({
            id: "scene-light",
            name: "Light Target",
            group_id: "group-1",
            blocks: [
              { id: "block-1", controller_id: "ctrl-1", pos: 0, light_id: lightId },
            ],
          }),
        ).toThrow("light_id must be a string or null");
      },
    );

    it("leaves unqualified 5.0 steps unqualified and does not mutate input colours", () => {
      const scene = {
        id: "scene-legacy",
        name: "Legacy Step",
        group_id: "group-1",
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0,
            color: { hsv: { h: 1.5, s: 50, v: 10, ct: 2700 } },
          },
          {
            id: "block-2",
            controller_id: "ctrl-1",
            pos: 1,
            color: { Preset: { id: "removed-step" } },
          },
        ],
      };
      const original = JSON.parse(JSON.stringify(scene));
      const validated = validateScene(scene);
      expect(scene).toEqual(original);
      expect(validated.blocks[0]).not.toHaveProperty("light");
      expect(validated.blocks[0]).not.toHaveProperty("light_id");
      expect(validated.blocks[0].color.hsv.h).toBe(1);
      expect(validated.blocks[1].color).toEqual({
        Preset: { id: "removed-step" },
      });
    });

    it("converts flattened references to the ConfigDB tagged shape without losing metadata", () => {
      const result = validateScene({
        id: "scene-flat",
        name: "Flat Reference",
        group_id: "group-1",
        blocks: [
          {
            id: "block-1",
            controller_id: "ctrl-1",
            pos: 0,
            color: { id: "preset", extension: true },
          },
        ],
      });
      expect(result.blocks[0].color).toEqual({
        Preset: { id: "preset" },
        extension: true,
      });
    });

    it("should throw error if id is missing", () => {
      expect(() =>
        validateScene({ name: "No ID", group_id: "group-1", blocks: [] }),
      ).toThrow("Scene must have a string id");
    });

    it("should throw error if name is missing", () => {
      expect(() =>
        validateScene({ id: "no-name", group_id: "group-1", blocks: [] }),
      ).toThrow("Scene must have a string name");
    });

    it("should throw error if group_id is missing", () => {
      expect(() =>
        validateScene({ id: "no-group", name: "No Group", blocks: [] }),
      ).toThrow("Scene must have a string group_id");
    });

    it("should throw error if blocks is not an array", () => {
      expect(() =>
        validateScene({
          id: "bad-blocks",
          name: "Bad Settings",
          group_id: "group-1",
          blocks: "not-array",
        }),
      ).toThrow("Scene must have a blocks array");
    });

    it("should throw error if block has no controller_id", () => {
      expect(() =>
        validateScene({
          id: "no-ctrl",
          name: "No Controller",
          group_id: "group-1",
          blocks: [{ id: "block-1", pos: 0, color: { hsv: { h: 180, s: 50, v: 75 } } }],
        }),
      ).toThrow("Scene block must have a string controller_id");
    });

    it("should throw error if block has no id", () => {
      expect(() =>
        validateScene({
          id: "no-block-id",
          name: "No Block ID",
          group_id: "group-1",
          blocks: [{ controller_id: "ctrl-1", pos: 0 }],
        }),
      ).toThrow("Scene block must have a string id");
    });
  });

  describe("validateGroup", () => {
    it("should validate a correct group", () => {
      const group = {
        id: "group-1",
        name: "Test Group",
        controller_ids: ["ctrl-1", "ctrl-2"],
        ts: 1234567890,
        icon: "light_groups",
      };
      const result = validateGroup(group);
      expect(result.id).toBe("group-1");
      expect(result.name).toBe("Test Group");
      expect(result.controller_ids).toEqual(["ctrl-1", "ctrl-2"]);
      expect(result.ts).toBe(1234567890);
      expect(result.icon).toBe("light_groups");
    });

    it("should coerce ts to integer", () => {
      const group = {
        id: "group-2",
        name: "Float TS",
        controller_ids: ["ctrl-1"],
        ts: 1234567890.567,
      };
      const result = validateGroup(group);
      expect(result.ts).toBe(1234567890);
    });

    it("should generate ts if not provided", () => {
      const group = {
        id: "group-3",
        name: "No TS",
        controller_ids: ["ctrl-1"],
      };
      const result = validateGroup(group);
      expect(result.ts).toBeGreaterThan(0);
      expect(Number.isInteger(result.ts)).toBe(true);
    });

    it('should default icon to "light_groups" if not provided', () => {
      const group = {
        id: "group-4",
        name: "No Icon",
        controller_ids: ["ctrl-1"],
      };
      const result = validateGroup(group);
      expect(result.icon).toBe("light_groups");
    });

    it("should coerce controller_ids elements to strings", () => {
      const group = {
        id: "group-5",
        name: "Numeric IDs",
        controller_ids: [1, 2, 3],
      };
      const result = validateGroup(group);
      expect(result.controller_ids).toEqual(["1", "2", "3"]);
    });

    it("should throw error if id is missing", () => {
      expect(() =>
        validateGroup({ name: "No ID", controller_ids: ["ctrl-1"] }),
      ).toThrow("Group must have a string id");
    });

    it("should throw error if name is missing", () => {
      expect(() =>
        validateGroup({ id: "no-name", controller_ids: ["ctrl-1"] }),
      ).toThrow("Group must have a string name");
    });

    it("should throw error if controller_ids is missing", () => {
      expect(() =>
        validateGroup({ id: "no-controllers", name: "No Controllers" }),
      ).toThrow("Group must have a controller_ids array");
    });

    it("should throw error if controller_ids is not an array", () => {
      expect(() =>
        validateGroup({
          id: "bad-controllers",
          name: "Bad Controllers",
          controller_ids: "not-array",
        }),
      ).toThrow("Group must have a controller_ids array");
    });
  });

  describe("validateBatch", () => {
    it("should validate a batch of valid presets", () => {
      const presets = [
        {
          id: "p1",
          name: "Preset 1",
          color: { hsv: { h: 180, s: 50, v: 75 } },
        },
        {
          id: "p2",
          name: "Preset 2",
          color: { hsv: { h: 270, s: 60, v: 80 } },
        },
      ];
      const result = validateBatch(presets, validatePreset);
      expect(result.valid).toHaveLength(2);
      expect(result.invalid).toHaveLength(0);
    });

    it("should collect invalid items with error messages", () => {
      const presets = [
        { id: "p1", name: "Valid", color: { hsv: { h: 180, s: 50, v: 75 } } },
        { name: "No ID", color: { hsv: { h: 270, s: 60, v: 80 } } },
        { id: "p3", color: { hsv: { h: 90, s: 40, v: 70 } } },
      ];
      const result = validateBatch(presets, validatePreset);
      expect(result.valid).toHaveLength(1);
      expect(result.invalid).toHaveLength(2);
      expect(result.invalid[0].index).toBe(1);
      expect(result.invalid[0].error).toContain("Preset must have a string id");
      expect(result.invalid[1].index).toBe(2);
      expect(result.invalid[1].error).toContain(
        "Preset must have a string name",
      );
    });

    it("should validate with type coercion", () => {
      const presets = [
        {
          id: "p1",
          name: "Float Values",
          ts: 123.456,
          color: { hsv: { h: 180.7, s: 50.3, v: 75.9 } },
        },
      ];
      const result = validateBatch(presets, validatePreset);
      expect(result.valid).toHaveLength(1);
      expect(result.valid[0].ts).toBe(123);
      expect(result.valid[0].color.hsv).toEqual({
        h: 180,
        s: 50,
        v: 75,
        ct: 0,
      });
    });
  });
});
