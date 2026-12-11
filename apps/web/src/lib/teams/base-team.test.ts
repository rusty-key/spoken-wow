/** Needs DATABASE_URL and migrations applied. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { asSystem, dropTeam, newTeamIn } from "./testing";
import { baseTeam, forgetTeams, NoTeamError } from "./store";

const englishRow = `tl."lang" = 'enUS' and tl."teamId" = (select "id" from "team" where "slug" = 'english')`;

let english: string;
let saved: unknown;
let made: string[] = [];

/** English's team leaves enUS for the test, so English has no team with plain packs. */
async function withoutPlainEnglish(): Promise<void> {
  const { rows } = await asSystem.query(`select row_to_json(tl) as "row" from "team_language" tl where ${englishRow}`);
  saved = rows[0].row;
  await asSystem.query(`delete from "team_language" tl where ${englishRow}`);
  forgetTeams();
}

beforeEach(async () => {
  const { rows } = await asSystem.query(`select "id" from "team" where "slug" = 'english'`);
  english = rows[0].id;
});

afterEach(async () => {
  for (const id of made) await dropTeam(id);
  made = [];
  if (saved) {
    await asSystem.query(
      `insert into "team_language" select * from json_populate_record(null::"team_language", $1)`,
      [JSON.stringify(saved)],
    );
    saved = undefined;
  }
  forgetTeams();
});

describe("baseTeam", () => {
  it("is English's plain team", async () => {
    expect(await baseTeam()).toBe(english);
  });

  it("is English's only team when that team's packs are slugged", async () => {
    await withoutPlainEnglish();
    const only = await newTeamIn("enUS", false);
    made.push(only);
    expect(await baseTeam()).toBe(only);
  });

  it("throws when English has several teams and none has plain packs", async () => {
    await withoutPlainEnglish();
    made.push(await newTeamIn("enUS", false), await newTeamIn("enUS", false));
    await expect(baseTeam()).rejects.toBeInstanceOf(NoTeamError);
  });
});
