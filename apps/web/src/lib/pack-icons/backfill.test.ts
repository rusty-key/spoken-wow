/** Needs DATABASE_URL and migrations through 0154. */
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem, ownTeam, systemRows } from "@/lib/teams/testing";

import { backfillPackIcons } from "./backfill";
import { decodeIcon } from "./tga";

const ROOT = join(__dirname, "../../../../..");

let de: Awaited<ReturnType<typeof ownTeam>>;

const rows = (team: string) =>
  systemRows<{ section: string; tga: Buffer; source: Buffer | null }>(
    `select "section", "tga", "source" from "pack_icon" where "teamId" = $1 order by "section"`,
    [team],
  );

beforeAll(async () => {
  de = await ownTeam("deDE");
});

afterAll(async () => {
  await asSystem.query(`delete from "pack_icon" where "teamId" = $1`, [de.team]);
  await de.restore();
  await closeDb();
});

describe("backfillPackIcons", () => {
  it("writes nothing on a dry run, but says what it would", async () => {
    const would = await backfillPackIcons(ROOT, { dryRun: true, team: de.team });
    expect(would.map((row) => row.section)).toEqual(["bosses", "places", "quests", "readables"]);
    expect(would[1].path).toBe("pipelines/places/assets/spoken-zones-deDE-512.png");
    expect(await rows(de.team)).toEqual([]);
  });

  it("gives an official team the language's art, kept at 512 and shipped at 128, and keeps an icon the team set", async () => {
    const own = Buffer.alloc(18 + 64 * 64 * 4, 9);
    await asSystem.query(`insert into "pack_icon" ("teamId", "lang", "section", "tga") values ($1, 'deDE', 'quests', $2)`, [de.team, own]);
    const done = await backfillPackIcons(ROOT, { team: de.team });
    expect(done.map((row) => row.section)).toEqual(["bosses", "places", "readables"]);
    const stored = await rows(de.team);
    expect(stored.find((row) => row.section === "quests")?.tga).toEqual(own);
    const places = stored.find((row) => row.section === "places")!;
    expect(decodeIcon(places.tga)?.size).toBe(128);
    expect(places.source?.length).toBeGreaterThan(0);

    expect(await backfillPackIcons(ROOT, { team: de.team })).toEqual([]);
  });
});
