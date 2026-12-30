/** Needs DATABASE_URL and migrations applied. */
import { afterAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem } from "@/lib/teams/testing";

afterAll(closeDb);

type Teller = { race: string; gender: string; side: string; flavor: string | null; enabled: boolean };

describe("the story tables", () => {
  it("seed both sides' tellers with Horde's on", async () => {
    const { rows } = await asSystem.query<Teller>(`select * from "story_teller" order by "position"`);
    expect(rows).toHaveLength(16);
    expect(rows.filter((row) => row.enabled).map((row) => row.side)).toEqual(Array(8).fill("horde"));
    expect(rows.filter((row) => row.flavor === null).map((row) => `${row.race}-${row.gender}`)).toEqual([
      "tauren-male",
      "dwarf-female",
    ]);
    expect(rows.filter((row) => row.flavor !== null).every((row) => row.flavor === "standard")).toBe(true);
  });

  it("hold one current version of a story in a language", async () => {
    const id = `test-${Math.random().toString(36).slice(2, 10)}`;
    const add = (version: number) =>
      asSystem.query(
        `insert into "story_version" ("storyId", "lang", "version", "isCurrent", "doc", "origin")
         values ($1, 'enUS', $2, true, '{}', 'uploaded')`,
        [id, version],
      );
    await asSystem.query(`insert into "story" ("id") values ($1)`, [id]);
    try {
      await add(1);
      await expect(add(2)).rejects.toThrow(/story_version_current_idx/);
    } finally {
      await asSystem.query(`delete from "story_version" where "storyId" = $1`, [id]);
      await asSystem.query(`delete from "story" where "id" = $1`, [id]);
    }
  });
});
