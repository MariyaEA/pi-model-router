import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnDeadline } from "../../src/routing/turn-deadline.ts";

afterEach(() => vi.useRealTimers());

describe("TurnDeadline", () => {
  it("cancels the watchdog and detaches the abort listener on user cancellation", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, "addEventListener");
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const timeout = vi.fn();
    const deadline = new TurnDeadline(15_000, () => Date.now(), timeout);
    deadline.bind(controller.signal);

    controller.abort();
    vi.advanceTimersByTime(15_000);

    expect(deadline.active).toBe(false);
    expect(addListener).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledExactlyOnceWith("abort", addListener.mock.calls[0]?.[1]);
    expect(vi.getTimerCount()).toBe(0);
    expect(timeout).not.toHaveBeenCalled();
  });

  it("keeps one deadline across signal replacement and emits timeout only once", () => {
    vi.useFakeTimers();
    const first = new AbortController();
    const retry = new AbortController();
    const timeout = vi.fn();
    const deadline = new TurnDeadline(15_000, () => Date.now(), timeout);
    deadline.bind(first.signal);
    vi.advanceTimersByTime(10_000);
    deadline.bind(retry.signal);
    first.abort();
    expect(deadline.active).toBe(true);
    vi.advanceTimersByTime(5_000);
    expect(deadline.check("before_dispatch")).toBe(false);
    retry.abort();

    expect(timeout).toHaveBeenCalledExactlyOnceWith("watchdog", 15_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
