import { describe, expect, it } from "vitest";

import { withPointers } from "./pointers";

describe("withPointers", () => {
  const named = new Map([["orc-male-grim", "named-grim"], ["orc-male-shady", "named-shady"]]);

  it("voices a pointed slot with the pointed voice when the account holds it", () => {
    const voices = withPointers(named, new Map([["orc-male-grim", "designed"]]), new Set(["named-grim", "designed"]));
    expect(voices.get("orc-male-grim")).toBe("designed");
    expect(voices.get("orc-male-shady")).toBe("named-shady");
  });

  it("keeps the named voice when the account no longer holds the pointed one", () => {
    expect(withPointers(named, new Map([["orc-male-grim", "gone"]]), new Set(["named-grim"])).get("orc-male-grim")).toBe("named-grim");
  });

  it("fills a slot that has no named voice", () => {
    expect(withPointers(named, new Map([["dwarf-female-guard", "designed"]]), new Set(["designed"])).get("dwarf-female-guard")).toBe("designed");
  });
});
