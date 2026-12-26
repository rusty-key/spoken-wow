import { describe, expect, it } from "vitest";

import { audioStateFromParams, byState, rewrittenState } from "./audio-state";

const read = (query: string) => audioStateFromParams(new URLSearchParams(query));

describe("audioStateFromParams", () => {
  it("reads the state places and readables links carry", () => {
    expect(read("state=untranslated")).toBe("untranslated");
    expect(read("state=missing")).toBe("missing");
    expect(read("state=stale")).toBe("stale");
    expect(read("state=current")).toBe("current");
  });

  it("still opens a quests link made with the old checkboxes", () => {
    expect(read("missing=1")).toBe("missing");
    expect(read("outdated=1")).toBe("stale");
  });

  it("prefers state over an old key the same URL still carries", () => {
    expect(read("state=current&missing=1")).toBe("current");
  });

  it("drops a value it does not know rather than matching nothing", () => {
    expect(read("state=bogus")).toBeUndefined();
    expect(read("")).toBeUndefined();
  });
});

describe("byState", () => {
  it("counts a line with no state in all alone", () => {
    const lines = [{ state: "untranslated" }, { state: "missing" }, { state: null }] as const;
    const { counts, matched } = byState([...lines], "missing");
    expect(counts).toEqual({ all: 3, untranslated: 1, missing: 1, stale: 0, current: 0 });
    expect(matched).toEqual([{ state: "missing" }]);
  });
});

describe("rewrittenState", () => {
  it("makes a first translation voiceable, and a take outdated", () => {
    expect(rewrittenState("untranslated")).toBe("missing");
    expect(rewrittenState("current")).toBe("stale");
    expect(rewrittenState("missing")).toBe("missing");
    expect(rewrittenState(null)).toBeNull();
  });
});
