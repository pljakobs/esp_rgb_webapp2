/**
 * Coalescing "latest wins" sender for high-frequency UI updates (sliders).
 *
 * Guarantees:
 * - at most ONE request is in flight at any time
 * - while a request is in flight (or the throttle window has not elapsed),
 *   new payloads replace/merge into a single pending payload — stale
 *   intermediate values are dropped instead of being queued
 * - the latest payload is always sent (trailing edge), so the final slider
 *   position is guaranteed to reach the device
 *
 * @param {(payload: any, ctx: { hasPending: () => boolean }) => Promise<any>} sendFn
 *   Performs the actual transmission. `hasPending()` reports whether a newer
 *   payload is already waiting, so callers can skip follow-up work mid-drag.
 * @param {{ minIntervalMs?: number, merge?: (prev: any, next: any) => any }} options
 *   `minIntervalMs` throttles the send rate (default 80 ms ≈ 12 updates/s).
 *   `merge` combines a queued payload with a newer one (default: newest wins).
 */
export function createCoalescedSender(sendFn, options = {}) {
  const minIntervalMs = options.minIntervalMs ?? 80;
  const merge = options.merge ?? ((previous, next) => next);

  let pending = null; // { payload } — the single queued (latest) payload
  let inFlight = false;
  let timer = null;
  let lastSentAt = 0;
  let lastActivityAt = 0;
  let urgent = false; // next dispatch skips the throttle window (release send)
  let waiters = [];

  const settleWaiters = () => {
    const resolvers = waiters;
    waiters = [];
    for (const resolve of resolvers) resolve();
  };

  const dispatch = async () => {
    timer = null;
    if (inFlight || !pending) return;

    const waitMs = urgent ? 0 : lastSentAt + minIntervalMs - Date.now();
    if (waitMs > 0) {
      timer = setTimeout(dispatch, waitMs);
      return;
    }

    const { payload } = pending;
    pending = null;
    inFlight = true;
    urgent = false;
    lastSentAt = Date.now();
    lastActivityAt = lastSentAt;

    try {
      await sendFn(payload, { hasPending: () => pending !== null });
    } catch (error) {
      console.error("coalescedSender: send failed", error);
    } finally {
      inFlight = false;
      lastActivityAt = Date.now();
      if (pending) {
        dispatch();
      } else {
        settleWaiters();
      }
    }
  };

  return {
    /**
     * Queue a payload for sending. Returns a promise that resolves once the
     * sender has drained, i.e. this payload (or a newer one superseding it)
     * has been transmitted.
     *
     * `immediate: true` marks an authoritative end-of-interaction value
     * (e.g. slider release): it supersedes any pending intermediate and
     * bypasses the throttle window, but still respects the one-in-flight
     * rule (it is sent as soon as the current request, if any, completes).
     */
    send(payload, { immediate = false } = {}) {
      pending = pending
        ? { payload: merge(pending.payload, payload) }
        : { payload };
      lastActivityAt = Date.now();

      if (immediate) {
        urgent = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      }

      const done = new Promise((resolve) => waiters.push(resolve));
      if (!inFlight && !timer) {
        dispatch();
      }
      return done;
    },

    /** True while a payload is queued or a request is in flight. */
    get busy() {
      return inFlight || pending !== null;
    },

    /** Timestamp of the most recent queue/send/completion activity. */
    get lastActivityAt() {
      return lastActivityAt;
    },
  };
}
