import { describe, expect, it } from "vitest";
import { DEFAULT_RAW_MAX, rawMaxFromInfo } from "../rawRange";

describe("rawMaxFromInfo", () => {
  it("falls back to the classic 10-bit range", () => {
    expect(rawMaxFromInfo()).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo(null)).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo({})).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo({ rgbww: {} })).toBe(DEFAULT_RAW_MAX);
  });

  it("prefers the advertised raw_max", () => {
    expect(rawMaxFromInfo({ rgbww: { raw_max: 4095 } })).toBe(4095);
    expect(
      rawMaxFromInfo({ rgbww: { raw_max: 2047.9, raw_bits: 8 } }),
    ).toBe(2047);
  });

  it("derives the range from raw_bits when raw_max is absent", () => {
    expect(rawMaxFromInfo({ rgbww: { raw_bits: 12 } })).toBe(4095);
    expect(rawMaxFromInfo({ rgbww: { raw_bits: 16 } })).toBe(65535);
  });

  it("ignores invalid advertised ranges", () => {
    expect(rawMaxFromInfo({ rgbww: { raw_max: 0 } })).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo({ rgbww: { raw_max: -5 } })).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo({ rgbww: { raw_max: "nope" } })).toBe(
      DEFAULT_RAW_MAX,
    );
    expect(rawMaxFromInfo({ rgbww: { raw_bits: 0 } })).toBe(DEFAULT_RAW_MAX);
    expect(rawMaxFromInfo({ rgbww: { raw_bits: 32 } })).toBe(DEFAULT_RAW_MAX);
  });
});
