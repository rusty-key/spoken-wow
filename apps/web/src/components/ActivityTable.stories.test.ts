import { expect, it } from "vitest";

import { EN } from "@/lib/ui-text/en";

import { describe as describeRow, target } from "./ActivityTable";

type Row = Parameters<typeof describeRow>[0];

it.each(["text.edited", "text.restored", "story.archived", "story.unarchived"])("%s names the story and links to it", (kind) => {
  const row = { kind, source: "stories", subject: "old-hatreds", lineId: null, detail: { version: 2 } } as unknown as Row;
  expect(describeRow(row, EN.activity.events).quote).toBe("old-hatreds");
  expect(target(row, EN.activity.events.links)).toEqual({ href: "/stories/old-hatreds", label: "old-hatreds" });
});
