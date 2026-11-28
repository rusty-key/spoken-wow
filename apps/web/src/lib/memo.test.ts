import { describe, expect, it } from "vitest";

import { isCollected } from "./heap-testing";
import { memoByLang, memoOn } from "./memo";

describe("memoByLang", () => {
  it("builds once per version and language", () => {
    const key = Symbol("test");
    let builds = 0;
    const build = () => ++builds;
    expect(memoByLang(key, "enUS", "v1", build)).toBe(1);
    expect(memoByLang(key, "enUS", "v1", build)).toBe(1);
    expect(memoByLang(key, "ptBR", "v1", build)).toBe(2);
    expect(memoByLang(key, "enUS", "v2", build)).toBe(3);
  });

  it("does not keep a build that failed", async () => {
    const key = Symbol("test");
    const failing = memoByLang(key, "enUS", "v1", () => Promise.reject(new Error("timeout")));
    await expect(failing).rejects.toThrow("timeout");

    const retried = memoByLang(key, "enUS", "v1", () => Promise.resolve("built"));
    await expect(retried).resolves.toBe("built");
  });
});

describe("memoOn", () => {
  it("builds once per source", () => {
    const key = Symbol("test");
    const first = [1];
    const second = [2];
    let builds = 0;
    const build = () => ++builds;
    expect(memoOn(key, first, build)).toBe(1);
    expect(memoOn(key, first, build)).toBe(1);
    expect(memoOn(key, second, build)).toBe(2);
    expect(memoOn(key, first, build)).toBe(1);
  });

  it("takes no async build, whose rejection it would keep", () => {
    // @ts-expect-error a promise is refused
    expect(() => memoOn(Symbol("test"), [], async () => 1)).not.toThrow();
  });

  it("lets a source go once nothing else holds it", async () => {
    const key = Symbol("test");
    expect(
      await isCollected(() => {
        const source = Array.from({ length: 1000 }, (_, i) => ({ i }));
        memoOn(key, source, () => new Map(source.map((row) => [row.i, row])));
        return source;
      }),
    ).toBe(true);
  });
});
