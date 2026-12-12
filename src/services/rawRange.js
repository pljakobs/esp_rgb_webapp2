/**
 * RAW channel range advertised by the controller.
 *
 * The firmware exposes the accepted RAW range in the info response as
 * `rgbww.raw_max` (with `rgbww.raw_bits` alongside it). Older firmware does
 * not advertise either and only accepts the classic 10-bit 0..1023 range, so
 * that stays the fallback. Keeping the range in one place stops the UI from
 * hardcoding 1023 once higher-bit-width controllers exist.
 */
export const DEFAULT_RAW_MAX = 1023;

/**
 * Resolve the RAW channel maximum from an /info payload.
 * @param {object|null|undefined} info
 * @returns {number} inclusive upper bound for RAW channel values
 */
export function rawMaxFromInfo(info) {
  const rgbww = info?.rgbww;
  if (rgbww) {
    const rawMax = Number(rgbww.raw_max);
    if (Number.isFinite(rawMax) && rawMax > 0) {
      return Math.floor(rawMax);
    }

    const rawBits = Number(rgbww.raw_bits);
    if (Number.isInteger(rawBits) && rawBits > 0 && rawBits <= 16) {
      return 2 ** rawBits - 1;
    }
  }

  return DEFAULT_RAW_MAX;
}
