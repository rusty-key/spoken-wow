import { describe, expect, it } from "vitest";

import { withPointers, type VoicePointer } from "./pointers";

const pointer = (slot: string, voiceId: string, userId = "u1"): VoicePointer => ({ slot, voiceId, userId, setAt: "2026-11-29T00:00:00Z" });

describe("withPointers", () => {
  const named = new Map([["orc-male-grim", "named-grim"], ["orc-male-shady", "named-shady"]]);

  it("voices a pointed slot with the pointed voice when the account holds it", () => {
    const voices = withPointers(named, [pointer("orc-male-grim", "designed")], new Set(["named-grim", "designed"]));
    expect(voices.get("orc-male-grim")).toBe("designed");
    expect(voices.get("orc-male-shady")).toBe("named-shady");
  });

  it("keeps the named voice for an account that does not hold the pointed one", () => {
    const voices = withPointers(named, [pointer("orc-male-grim", "theirs")], new Set(["named-grim"]));
    expect(voices.get("orc-male-grim")).toBe("named-grim");
  });

  it("fills a slot that has no named voice", () => {
    expect(withPointers(named, [pointer("dwarf-female-guard", "designed")], new Set(["designed"])).get("dwarf-female-guard")).toBe("designed");
  });

  it("takes the newest pointer of two the account holds", () => {
    const pointers = [pointer("orc-male-grim", "newer", "u2"), pointer("orc-male-grim", "older", "u1")];
    expect(withPointers(named, pointers, new Set(["newer", "older"])).get("orc-male-grim")).toBe("newer");
  });
});
