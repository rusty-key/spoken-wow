import { describe, expect, it } from "vitest";

import { VOICE_NAME } from "../../../../pipelines/lib/original-text.mjs";
import { assertOriginal, OriginalTextError } from "./original-text";
import { VOICE_NAME_PATTERN } from "@/lib/voices/voices";

describe("assertOriginal", () => {
  it("reads a voice's name as the site names voices", () => {
    expect(VOICE_NAME).toBe(VOICE_NAME_PATTERN);
  });

  it("names what it refuses and points to the override", () => {
    const save = () => assertOriginal("[calm] Geht. _orc-male_ Zug.", "deDE", { game: [] });
    expect(save).toThrow(OriginalTextError);
    expect(save).toThrow(/^\[calm\] _orc-male_ .*override/);
  });

  it("lets a damaged token through only where a player's client showed it", () => {
    const text = "Eres $gdigno:digna de esto.";
    expect(() => assertOriginal(text, "esES", { game: [] })).toThrow(/\$gdigno:digna/);
    expect(() => assertOriginal(text, "esES", { game: [], sent: true })).not.toThrow();
  });
});
