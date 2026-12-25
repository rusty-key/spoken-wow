import { describe, expect, it } from "vitest";

import { isCollected } from "./heap-testing";
import { forgetLang, memoByLang, memoOn, memoOnWith } from "./memo";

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
    memoOn(Symbol("test"), [], async () => 1);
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

describe("memoOnWith", () => {
  it("builds again only when a dependency is another one", () => {
    const key = Symbol("test");
    const source = {};
    const dep = {};
    let builds = 0;
    const build = () => ++builds;
    expect(memoOnWith(key, source, [dep, "a"], build)).toBe(1);
    expect(memoOnWith(key, source, [dep, "a"], build)).toBe(1);
    expect(memoOnWith(key, source, [dep, "b"], build)).toBe(2);
    expect(memoOnWith(key, source, [{}, "b"], build)).toBe(3);
    expect(memoOnWith(key, {}, [dep, "a"], build)).toBe(4);
  });

  it("shares an async build, and does not keep one that failed", async () => {
    const key = Symbol("test");
    const source = {};
    const built = memoOnWith(key, source, [1], () => Promise.resolve("built"));
    expect(memoOnWith(key, source, [1], () => Promise.resolve("again"))).toBe(built);

    await expect(memoOnWith(key, source, [2], () => Promise.reject(new Error("timeout")))).rejects.toThrow("timeout");
    await expect(memoOnWith(key, source, [2], () => Promise.resolve("retried"))).resolves.toBe("retried");
  });
});

describe("forgetLang", () => {
  it("drops every team's slot of the language and keeps the others'", () => {
    const key = Symbol("test");
    let builds = 0;
    const read = (slot: string) => memoByLang(key, slot, "v1", () => ++builds);
    ["a:deDE", "b:deDE", "a:enUS"].forEach(read);
    forgetLang(key, "deDE");
    expect(["a:deDE", "b:deDE", "a:enUS"].map(read)).toEqual([4, 5, 3]);
  });
});
