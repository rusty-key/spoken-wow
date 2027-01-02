import { expect, it } from "vitest";

import { EN } from "@/lib/ui-text/en";

import { describe as describeRow, target } from "./ActivityTable";

type Row = Parameters<typeof describeRow>[0];

it.each(["text.edited", "text.restored", "story.archived", "story.unarchived"])("%s names the story and links to it", (kind) => {
  const row = { kind, source: "stories", subject: "old-hatreds", lineId: null, detail: { version: 2 } } as unknown as Row;
  expect(describeRow(row, EN.activity.events).quote).toBe("old-hatreds");
  expect(target(row, EN.activity.events.links)).toEqual({ href: "/stories/old-hatreds", label: "old-hatreds" });
});

it("a change of tellers names them, and links to no story", () => {
  const row = { kind: "story.tellers", source: "stories", subject: "tellers", lineId: null, detail: { on: ["orc-male"], off: ["troll-male"] } } as unknown as Row;
  expect(describeRow(row, EN.activity.events).quote).toBe("+orc-male, −troll-male");
  expect(target(row, EN.activity.events.links)).toBeNull();
});

it.each([
  ["text.edited", "old-hatreds", "/stories/old-hatreds"],
  ["take.acked", "old-hatreds/ab12cd34-orc-male", "/stories/old-hatreds"],
  ["batch.queued", "5f0c8a1e-0000-4000-8000-000000000000", undefined],
  ["batch.stopped", "5f0c8a1e-0000-4000-8000-000000000000", undefined],
])("%s of %s links to %s", (kind, subject, href) => {
  const row = { kind, source: "stories", subject, lineId: null, detail: {} } as unknown as Row;
  expect(target(row, EN.activity.events.links)?.href).toBe(href);
});
