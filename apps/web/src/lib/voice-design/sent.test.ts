import { describe, expect, it } from "vitest";

import { sentDesigns } from "./sent";
import type { Design } from "./types";

const version = (n: number, over: Partial<Design> = {}): Design =>
  ({
    id: `d${n}`,
    version: n,
    isPublic: false,
    samples: [{ sha256: "s" }],
    previews: [{ sha256: "p" }],
    showings: [{ id: n, counts: { fits: 1, close: 0, off: 0, skip: 0 }, notes: [{ voter: "a:x", note: "too soft" }] }],
    feedbackSummary: { categories: [] },
    reviews: [],
    ...over,
  }) as unknown as Design;

describe("sentDesigns", () => {
  it("sends the versions on the page and the one below the newest whole, the rest without their audio and votes", () => {
    const { designs, partial } = sentDesigns([version(4), version(3), version(2, { isPublic: true }), version(1)]);
    expect(designs.map((design) => design.samples.length)).toEqual([1, 1, 1, 0]);
    expect(designs[3]).toMatchObject({ previews: [], showings: [], feedbackSummary: null });
    // Trimming versions nobody sees does not make the slot fetch itself.
    expect(partial).toBe(false);
  });

  it("leaves a finished slot's player notes for when it opens, and keeps its counts", () => {
    const good = [{ status: "good" as const }] as Design["reviews"];
    const { designs, partial } = sentDesigns([version(2, { reviews: good, isPublic: true }), version(1)]);
    expect(partial).toBe(true);
    expect(designs[0].showings[0].notes).toEqual([]);
    expect(designs[0].showings[0].counts.fits).toBe(1);
  });

  it("sends a slot still being worked on whole", () => {
    const { designs, partial } = sentDesigns([version(2, { reviews: [{ status: "needs-work" }] as Design["reviews"] })]);
    expect(partial).toBe(false);
    expect(designs[0].showings[0].notes).toHaveLength(1);
  });
});
