/** Every translation matches the binding English clause for clause, or the page pairs them wrong. */
import { describe, expect, it } from "vitest";

import { allLangs } from "@/lib/lang";

import { AGREEMENT_VERSION, ENGLISH, translationFor } from "./text";

describe("translations", () => {
  const shown = allLangs().map((lang) => translationFor(lang)).filter((t) => t !== null);

  it("include German, checked against this version", () => {
    expect(translationFor("deDE")?.version).toBe(AGREEMENT_VERSION);
  });

  it.each(shown.map((t) => [t.lang, t] as const))("%s has every clause, paragraph for paragraph", (_lang, translation) => {
    expect(translation.sections.map((s) => s.body.length)).toEqual(ENGLISH.sections.map((s) => s.body.length));
  });

  it("leaves English pages with English alone", () => {
    expect(translationFor("enUS")).toBeNull();
  });
});
