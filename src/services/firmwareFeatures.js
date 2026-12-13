import { compareFirmwareVersions } from "src/services/firmwareApi";

/**
 * First firmware release that exposes each optional capability.
 *
 * These versions are only used for the "requires firmware X" hint and as an
 * early skip for requests that cannot succeed. Live API/config payloads stay
 * authoritative: a custom build may report an older version while carrying
 * the feature, and a 404/absent config key always means "unsupported".
 */
export const firmwareFeatureMinimums = Object.freeze({
  // color.default_fade_ms in the config payload.
  defaultFade: "V5.1.0-43",
  // GET /config/backups and POST /config/backups/restore.
  configBackup: "V5.1.0-45",
  // hardware.pwm.spreadSpectrum.gate in the config payload.
  spreadSpectrumGate: "V5.1.0-46",
});

// Accepts release versions such as V5.1.0-46-develop, V5.1.0 or V5.0-417.
// Anything else (git hashes, free-form build labels) is treated as unknown.
const FIRMWARE_VERSION_PATTERN =
  /^[Vv]?\d+\.\d+(?:\.\d+(?:-\d+)?|-\d+)(?:[-+].*)?$/;

/**
 * Decide whether a firmware version is at least the given minimum.
 *
 * @param {string} version firmware version reported by /info
 * @param {string} minimum minimum release, e.g. V5.1.0-45
 * @returns {boolean|null} true/false when the version is parseable,
 *   null when it is missing or not a recognised release version
 */
export function firmwareVersionAtLeast(version, minimum) {
  if (typeof version !== "string" || typeof minimum !== "string") {
    return null;
  }
  if (!FIRMWARE_VERSION_PATTERN.test(version.trim())) {
    return null;
  }
  return compareFirmwareVersions(version.trim(), minimum) >= 0;
}

/**
 * Check whether a firmware version can be expected to expose a feature.
 *
 * @param {keyof typeof firmwareFeatureMinimums} feature
 * @param {string} version firmware version reported by /info
 * @returns {boolean|null} false only when the version is known to be too
 *   old; null when support cannot be determined from the version alone
 */
export function supportsFirmwareFeature(feature, version) {
  const minimum = firmwareFeatureMinimums[feature];
  if (!minimum) {
    return null;
  }
  return firmwareVersionAtLeast(version, minimum);
}
