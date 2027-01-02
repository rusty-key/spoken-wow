// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PendingChange, PendingView } from "@/lib/releases/sections";

import ReleaseReview, { bumped } from "./ReleaseReview";

describe("bumped", () => {
  it("bumps each part and resets the ones after it", () => {
    expect(bumped("1.9.3", "patch")).toBe("1.9.4");
    expect(bumped("1.9.3", "minor")).toBe("1.10.0");
    expect(bumped("1.9.3", "major")).toBe("2.0.0");
  });

  it("has nothing to count from without a three-part version", () => {
    expect(bumped(null, "patch")).toBeNull();
    expect(bumped(undefined, "patch")).toBeNull();
    expect(bumped("1.2", "patch")).toBeNull();
    expect(bumped("1.x.0", "patch")).toBeNull();
  });
});

describe("the lines going out", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const change = (over: Partial<PendingChange>): PendingChange => ({
    file: "a",
    lineId: "q:5942:accept",
    version: 1,
    at: "2027-01-02T10:00:00Z",
    byId: null,
    by: null,
    kind: "new",
    title: "The Wolf",
    text: "A wolf.",
    ...over,
  });

  async function show(changes: PendingChange[]) {
    const pending: PendingView = { since: null, count: changes.length, restored: 0, textChanges: 0, icon: false, people: [], changes };
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify({ pending }))));
    render(
      <ReleaseReview open onOpenChange={() => {}} section="quests" lang="koKR" pending={{ ...pending, changes: [] }} version="1.0.0" bumpable onRelease={() => {}} />,
    );
    await screen.findAllByRole("button", { name: /^Play/ });
  }

  it("says a line is without text only when it is, and numbers a quest nobody has named", async () => {
    await show([change({ title: null }), change({ file: "b", lineId: "q:7:accept", title: null, text: null })]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.firstChild?.textContent)).toEqual(["Quest 5942", "Without text yet"]);
  });

  it("names the voice of a take in one more voice", async () => {
    await show([change({ lineId: "q:5942:accept~human-female-kid" })]);
    expect(screen.getByText("Accept · human-female-kid · v1")).toBeTruthy();
  });

  it("shows the whole text from the chevron or the row, and not from Play", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    await show([change({ text: "One.\n\nTwo." })]);
    await userEvent.click(screen.getByRole("button", { name: "Show the whole line" }));
    const collapse = screen.getByRole("button", { name: "Collapse this line" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(screen.getByText(/One\./));
    expect(screen.queryByRole("button", { name: "Collapse this line" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Play The Wolf" }));
    expect(screen.queryByRole("button", { name: "Collapse this line" })).toBeNull();
  });
});
