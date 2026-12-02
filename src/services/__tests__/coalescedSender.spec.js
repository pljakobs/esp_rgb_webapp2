import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createCoalescedSender } from "../coalescedSender";

describe("createCoalescedSender", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the first payload immediately", async () => {
    const sendFn = vi.fn().mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 80 });

    const done = sender.send({ hsv: { h: 1 } });
    await vi.runAllTimersAsync();
    await done;

    expect(sendFn).toHaveBeenCalledTimes(1);
    expect(sendFn.mock.calls[0][0]).toEqual({ hsv: { h: 1 } });
  });

  it("drops stale intermediates while a request is in flight and sends only the latest", async () => {
    let resolveFirst;
    const sendFn = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 0 });

    sender.send({ hsv: { h: 1 } });
    // Simulated fast slider drag while request 1 is still pending
    sender.send({ hsv: { h: 2 } });
    sender.send({ hsv: { h: 3 } });
    const done = sender.send({ hsv: { h: 4 } });

    expect(sendFn).toHaveBeenCalledTimes(1);
    resolveFirst();
    await vi.runAllTimersAsync();
    await done;

    // Only the first and the latest value hit the wire; 2 and 3 are dropped.
    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ hsv: { h: 4 } });
    expect(sender.busy).toBe(false);
  });

  it("throttles consecutive sends to minIntervalMs", async () => {
    const sendFn = vi.fn().mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 100 });

    sender.send({ v: 1 });
    await vi.advanceTimersByTimeAsync(10);
    const done = sender.send({ v: 2 });

    await vi.advanceTimersByTimeAsync(50);
    expect(sendFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60);
    await done;
    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ v: 2 });
  });

  it("always delivers the trailing (final) value", async () => {
    const sent = [];
    const sendFn = vi.fn(async (payload) => {
      sent.push(payload);
    });
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 50 });

    let done;
    for (let i = 1; i <= 20; i++) {
      done = sender.send({ v: i });
      await vi.advanceTimersByTimeAsync(5);
    }
    await vi.runAllTimersAsync();
    await done;

    expect(sent.length).toBeLessThan(20);
    expect(sent[sent.length - 1]).toEqual({ v: 20 });
  });

  it("merges queued payloads with the provided merge function", async () => {
    let resolveFirst;
    const sendFn = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValue(undefined);
    const merge = (prev, next) =>
      prev?.raw && next?.raw
        ? { raw: { ...prev.raw, ...next.raw } }
        : next;
    const sender = createCoalescedSender(sendFn, {
      minIntervalMs: 0,
      merge,
    });

    sender.send({ raw: { r: 100 } });
    sender.send({ raw: { g: 200 } });
    const done = sender.send({ raw: { r: 300 } });

    resolveFirst();
    await vi.runAllTimersAsync();
    await done;

    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ raw: { r: 300, g: 200 } });
  });

  it("reports pending state to sendFn via hasPending", async () => {
    const observed = [];
    let release;
    const sendFn = vi.fn(async (payload, { hasPending }) => {
      await new Promise((resolve) => (release = resolve));
      observed.push(hasPending());
    });
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 0 });

    sender.send({ v: 1 });
    const done = sender.send({ v: 2 }); // queued behind in-flight request
    release();
    await vi.runAllTimersAsync();
    release();
    await vi.runAllTimersAsync();
    await done;

    // First send saw a newer pending value, second (final) send did not.
    expect(observed).toEqual([true, false]);
  });

  it("keeps sending after a failed request", async () => {
    const sendFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 0 });

    const first = sender.send({ v: 1 });
    await vi.runAllTimersAsync();
    await first;

    const second = sender.send({ v: 2 });
    await vi.runAllTimersAsync();
    await second;

    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ v: 2 });
  });

  it("sends an immediate (release) value right away, bypassing the throttle window", async () => {
    const sendFn = vi.fn().mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 100 });

    sender.send({ v: 1 });
    await vi.advanceTimersByTimeAsync(10);
    sender.send({ v: 2 }); // throttled, waiting for the window
    expect(sendFn).toHaveBeenCalledTimes(1);

    const done = sender.send({ v: 3 }, { immediate: true }); // slider release
    await vi.advanceTimersByTimeAsync(0);
    await done;

    // The release value superseded the pending one and went out immediately.
    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ v: 3 });
  });

  it("immediate send still respects the one-in-flight rule", async () => {
    let resolveFirst;
    const sendFn = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 100 });

    sender.send({ v: 1 });
    const done = sender.send({ v: 2 }, { immediate: true });
    // Must not fire a parallel request while the first is in flight.
    expect(sendFn).toHaveBeenCalledTimes(1);

    resolveFirst();
    // Flush only elapsed (0ms) time: if the release were incorrectly parked
    // behind the 100ms throttle window, the second call would not have
    // happened yet and this assertion would fail immediately.
    await vi.advanceTimersByTimeAsync(0);
    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sendFn.mock.calls[1][0]).toEqual({ v: 2 });
    await done;
  });

  it("tracks busy state and activity timestamps for echo suppression", async () => {
    let resolveFirst;
    const sendFn = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValue(undefined);
    const sender = createCoalescedSender(sendFn, { minIntervalMs: 0 });

    expect(sender.busy).toBe(false);
    const before = Date.now();
    const done = sender.send({ v: 1 });
    expect(sender.busy).toBe(true);
    expect(sender.lastActivityAt).toBeGreaterThanOrEqual(before);

    resolveFirst();
    await vi.runAllTimersAsync();
    await done;
    expect(sender.busy).toBe(false);
    expect(sender.lastActivityAt).toBeGreaterThanOrEqual(before);
  });
});
