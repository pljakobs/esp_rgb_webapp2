import { describe, expect, it } from "vitest";
import {
  firmwareFeatureMinimums,
  firmwareVersionAtLeast,
  supportsFirmwareFeature,
} from "../firmwareFeatures.js";

describe("firmware feature support", () => {
  it.each([
    ["V5.1.0-42-develop", "V5.1.0-43", false],
    ["V5.1.0-43-develop", "V5.1.0-43", true],
    ["V5.1.0-46-develop", "V5.1.0-45", true],
    ["V5.0-417-develop", "V5.1.0-43", false],
    ["V5.2.0-1-develop", "V5.1.0-46", true],
    ["v5.1.0", "V5.1.0-45", true],
  ])("compares %s against %s", (version, minimum, expected) => {
    expect(firmwareVersionAtLeast(version, minimum)).toBe(expected);
  });

  it.each([
    ["", null],
    [undefined, null],
    ["g1234abc", null],
    ["unknown build", null],
  ])("treats %s as unknown", (version, expected) => {
    expect(
      firmwareVersionAtLeast(version, firmwareFeatureMinimums.configBackup),
    ).toBe(expected);
  });

  it("maps each advertised feature to its first release", () => {
    expect(
      supportsFirmwareFeature("configBackup", "V5.1.0-44-develop"),
    ).toBe(false);
    expect(
      supportsFirmwareFeature("configBackup", "V5.1.0-45-develop"),
    ).toBe(true);
    expect(
      supportsFirmwareFeature("defaultFade", "V5.1.0-42-develop"),
    ).toBe(false);
    expect(
      supportsFirmwareFeature("spreadSpectrumGate", "V5.1.0-45-develop"),
    ).toBe(false);
    expect(
      supportsFirmwareFeature("spreadSpectrumGate", "V5.1.0-46-develop"),
    ).toBe(true);
    expect(supportsFirmwareFeature("unknown", "V5.1.0-46-develop")).toBe(null);
  });
});
