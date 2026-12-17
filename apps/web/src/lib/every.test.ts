import { afterEach, describe, expect, it, vi } from "vitest";

import { every } from "./every";

afterEach(() => {
  vi.useRealTimers();
});

describe("every", () => {
  it("starts the first round at once with `now`, and after the interval without", async () => {
    vi.useFakeTimers();
    const soon = vi.fn(async () => {});
    const later = vi.fn(async () => {});
    const a = every(1_000, "x", soon, { now: true });
    const b = every(1_000, "x", later);
    expect(soon).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(soon).toHaveBeenCalledTimes(2);
    expect(later).toHaveBeenCalledTimes(1);
    await Promise.all([a.stop(), b.stop()]);
  });

  it("waits on stop() for the round `now` started", async () => {
    let finish!: () => void;
    const tick = every(60_000, "x", () => new Promise<void>((resolve) => (finish = resolve)), { now: true });
    let stopped = false;
    const stopping = tick.stop().then(() => (stopped = true));
    await Promise.resolve();
    expect(stopped).toBe(false);
    finish();
    await stopping;
    expect(stopped).toBe(true);
  });
});
