/** Needs DATABASE_URL and migrations through 0157 applied. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";

import { TeamError } from "./admin";
import { splitVoiceActors } from "./split";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } from "./testing";

let lang: Lang;
let core = "";
let va = "";
let actor: Awaited<ReturnType<typeof testUser>>;
let actorOnly: Awaited<ReturnType<typeof testUser>>;
let actorAndIgnore: Awaited<ReturnType<typeof testUser>>;

const recording = (team: string, file: string, version: number, deleted = false) =>
  asSystem.query(
    `insert into "recording" ("source", "lang", "file", "version", "format", "archiveFile", "bytes", "durationSec",
                              "credit", "teamId", "deletedAt")
     values ('places', $1, $2, $3, 'ogg', $4, 10, 1, 'Someone', $5, $6)`,
    [lang, file, version, `${file}-${version}.ogg`, team, deleted ? new Date() : null],
  );

const membersOf = (team: string) =>
  systemRows<{ userId: string; capability: string }>(
    `select "userId", "capability" from "team_member" where "teamId" = $1 and "lang" = $2 order by "userId", "capability"`,
    [team, lang],
  );

beforeEach(async () => {
  lang = await uniqueLang();
  core = await newTeamIn(lang, true, "split-core");
  va = await newTeamIn(lang, false, "split-va", "va");
  actor = await testUser("test-split-actor");
  actorOnly = await testUser("test-split-record");
  actorAndIgnore = await testUser("test-split-both");
  await addMember(core, actorOnly.id, lang, "record");
  await addMember(core, actorAndIgnore.id, lang, "record");
  await addMember(core, actorAndIgnore.id, lang, "ignore");
});

afterEach(async () => {
  try {
    for (const team of [core, va]) await dropTeam(team);
  } finally {
    await dropLang(lang);
    for (const user of [actor, actorOnly, actorAndIgnore]) await user.cleanup();
  }
});

afterAll(closeDb);

describe("splitVoiceActors", () => {
  it("moves a member who only records, and keeps one who also has another role", async () => {
    const result = await splitVoiceActors(lang, core, va, actor.id);
    expect(result.moved).toEqual([actorOnly.id]);
    expect(result.kept).toEqual([{ userId: actorAndIgnore.id, capabilities: ["ignore", "record"] }]);
    expect(await membersOf(va)).toEqual([{ userId: actorOnly.id, capability: "record" }]);
    expect(await membersOf(core)).toEqual([
      { userId: actorAndIgnore.id, capability: "ignore" },
      { userId: actorAndIgnore.id, capability: "record" },
    ]);
  });

  it("moves every recording of the language, every version and removed ones too", async () => {
    await recording(core, "a.ogg", 1, true);
    await recording(core, "a.ogg", 2);
    await recording(core, "b.ogg", 1);
    const result = await splitVoiceActors(lang, core, va, actor.id);
    expect(result.recordings).toBe(3);
    const rows = await systemRows<{ teamId: string; file: string; version: number }>(
      `select "teamId", "file", "version" from "recording" where "lang" = $1 order by "file", "version"`,
      [lang],
    );
    expect(rows).toEqual([
      { teamId: va, file: "a.ogg", version: 1 },
      { teamId: va, file: "a.ogg", version: 2 },
      { teamId: va, file: "b.ogg", version: 1 },
    ]);
  });

  it("refuses when the voice actor team already holds a version the move would bring, and changes nothing", async () => {
    await recording(core, "a.ogg", 1);
    await recording(va, "a.ogg", 1);
    await expect(splitVoiceActors(lang, core, va, actor.id)).rejects.toThrow(TeamError);
    expect(await membersOf(va)).toEqual([]);
    expect(
      await systemRows(`select 1 from "recording" where "teamId" = $1 and "lang" = $2`, [core, lang]),
    ).toHaveLength(1);
  });

  it("copies the text overrides and ignores, and the core team keeps its own", async () => {
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text") values ($1, $2, 'places', 'z:1', 'Fixed')`,
      [core, lang],
    );
    await asSystem.query(
      `insert into "line_ignore" ("teamId", "lang", "lineId", "reason") values ($1, $2, 'q:1:accept', 'Not said')`,
      [core, lang],
    );
    const result = await splitVoiceActors(lang, core, va, actor.id);
    expect(result).toMatchObject({ overrides: 1, ignores: 1 });
    for (const team of [core, va]) {
      expect(
        await systemRows(`select "lineId", "text" from "text_override" where "teamId" = $1 and "lang" = $2`, [team, lang]),
      ).toEqual([{ lineId: "z:1", text: "Fixed" }]);
      expect(
        await systemRows(`select "lineId", "reason" from "line_ignore" where "teamId" = $1 and "lang" = $2`, [team, lang]),
      ).toEqual([{ lineId: "q:1:accept", reason: "Not said" }]);
    }
  });

  it("leaves activity and open reports with the core team, and logs the move once", async () => {
    await asSystem.query(
      `insert into "activity" ("lang", "kind", "detail", "actorId", "teamId") values ($1, 'recording.uploaded', '{}', $2, $3)`,
      [lang, actorOnly.id, core],
    );
    await asSystem.query(
      `insert into "report" ("source", "lang", "lineId", "category", "body", "teamId") values ('places', $1, 'z:1', 'other', 'Off', $2)`,
      [lang, core],
    );
    await recording(core, "a.ogg", 1);
    await splitVoiceActors(lang, core, va, actor.id);
    expect(
      await systemRows(`select "teamId" from "activity" where "lang" = $1 and "kind" = 'recording.uploaded'`, [lang]),
    ).toEqual([{ teamId: core }]);
    expect(await systemRows(`select "teamId" from "report" where "lang" = $1`, [lang])).toEqual([{ teamId: core }]);
    const logged = await systemRows<{ teamId: string; actorId: string; detail: unknown }>(
      `select "teamId", "actorId", "detail" from "activity" where "lang" = $1 and "kind" = 'team.voice_actors_moved'`,
      [lang],
    );
    expect(logged).toEqual([
      {
        teamId: va,
        actorId: actor.id,
        detail: expect.objectContaining({ moved: 1, kept: 1, recordings: 1, overrides: 0, ignores: 0 }),
      },
    ]);
  });

  it("moves nothing the second time, and logs nothing more", async () => {
    await recording(core, "a.ogg", 1);
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text") values ($1, $2, 'places', 'z:1', 'Fixed')`,
      [core, lang],
    );
    await splitVoiceActors(lang, core, va, actor.id);
    const again = await splitVoiceActors(lang, core, va, actor.id);
    expect(again).toEqual({
      moved: [],
      kept: [{ userId: actorAndIgnore.id, capabilities: ["ignore", "record"] }],
      recordings: 0,
      overrides: 0,
      ignores: 0,
    });
    expect(
      await systemRows(`select 1 from "activity" where "lang" = $1 and "kind" = 'team.voice_actors_moved'`, [lang]),
    ).toHaveLength(1);
  });

  it("refuses a target that is not a voice actor team, or is the source", async () => {
    const other = await newTeamIn(lang, false, "split-ai");
    try {
      await expect(splitVoiceActors(lang, core, other, actor.id)).rejects.toMatchObject({ status: 409 });
      await expect(splitVoiceActors(lang, core, core, actor.id)).rejects.toMatchObject({ status: 409 });
    } finally {
      await dropTeam(other);
    }
    expect(await membersOf(core)).toHaveLength(3);
  });
});
