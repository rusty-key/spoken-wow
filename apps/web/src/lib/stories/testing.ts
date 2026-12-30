/** For tests: stories of their own, removed at the end. */
import { asSystem } from "@/lib/teams/testing";

import type { LineKind } from "./types";

const made: string[] = [];

export function newStoryId(): string {
  const id = `test-${Math.random().toString(36).slice(2, 10)}`;
  made.push(id);
  return id;
}

export async function removeStories(): Promise<void> {
  await asSystem.query(`delete from "activity" where "source" = 'stories' and "subject" = any($1)`, [made]);
  for (const table of ["story_line_key", "story_version"]) {
    await asSystem.query(`delete from "${table}" where "storyId" = any($1)`, [made]);
  }
  await asSystem.query(`delete from "story" where "id" = any($1)`, [made]);
}

/** A story of one part that says `lines`, as somebody uploads it. */
export function storyInput(...lines: string[]) {
  return {
    title: "A Tale",
    teaser: "It happened once.",
    teller: "any",
    kind: "local",
    length: "short",
    places: ["The Barrens"],
    races: ["orc"],
    sources: [],
    parts: [{ title: "One", lines: lines.map((say): Partial<Record<LineKind, string>> => ({ say })) }],
  };
}
