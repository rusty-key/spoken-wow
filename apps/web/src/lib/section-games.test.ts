/** Needs DATABASE_URL and migrations through 0173. */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { baseCatalogue as bosses } from "@/lib/bosses/catalogue";
import { closeDb } from "@/lib/db";
import { DEFAULT_GAME } from "@/lib/game";
import { baseCatalogue as places } from "@/lib/places/catalogue";
import { baseCatalogue as readables } from "@/lib/readables/catalogue";
import { asTeam } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, dropTeam, randomLang, systemRows } from "@/lib/teams/testing";
import { createNarratedFixtures, type NarratedFixtures } from "@/lib/text-api/testing";

const lang = randomLang();
let fx: NarratedFixtures;
let retail: string;

beforeAll(async () => {
  fx = await createNarratedFixtures(DEFAULT_GAME);
  [{ id: retail }] = await systemRows<{ id: string }>(
    `insert into "team" ("slug", "name", "game") values ($1, $1, 'retail') returning "id"`,
    [`sections-${randomUUID().slice(0, 8)}`],
  );
  await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'slug')`, [retail, lang]);
  forgetTeams();
});

afterAll(async () => {
  await dropTeam(retail);
  await fx.remove();
  forgetTeams();
  await closeDb();
});

/** Retail's lines: none where its tables are missing or empty. */
async function retailLines(read: () => Promise<{ id: string }[]>): Promise<{ id: string }[]> {
  try {
    return await asTeam(lang, retail, read);
  } catch (error) {
    if (error instanceof Error && /"retail\.|holds no/.test(error.message)) return [];
    throw error;
  }
}

describe("a section's shared catalogue", () => {
  it.each([
    ["places", places, () => fx.zone],
    ["readables", readables, () => fx.page.lineId],
    ["bosses", bosses, () => fx.boss.lineId],
  ] as const)("of %s never gives Retail's team Classic's lines", async (_name, read, line) => {
    // Another language's build reads English's too, so Classic's English is in memory by now.
    expect((await read("enUS")).map((entry) => entry.id)).toContain(line());
    expect((await retailLines(() => read(lang))).map((entry) => entry.id)).not.toContain(line());
  });
});
