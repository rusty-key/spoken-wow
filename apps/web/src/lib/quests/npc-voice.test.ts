/**
 * A line's voice, read from its speakers' NPCs (migration 0070). Against a real Postgres,
 * because what is being tested is the catalogue's join.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

const { closeDb } = await import("@/lib/db");
const { asSystem } = await import("@/lib/teams/testing");
const { corpus } = await import("./catalogue");

const WHOLE_CORPUS = { timeout: 20_000 };

let questId: number;
let lineId: string;
let npcIds: number[];

beforeEach(() => {
  questId = 950_000_000 + Math.floor(Math.random() * 40_000_000);
  lineId = `q:${questId}:accept`;
  npcIds = [questId, questId + 1, questId + 2];
});

afterEach(async () => {
  await asSystem.query(`delete from "quest_line_speaker" where "lineId" = $1`, [lineId]);
  await asSystem.query(`delete from "quest_line" where "lineId" = $1`, [lineId]);
  await asSystem.query(`delete from "npc" where "npcId" = any($1::int[])`, [npcIds]);
  await asSystem.query(`delete from "entity_name" where "entityId" = any($1::text[])`, [npcIds.map(String)]);
});

afterAll(closeDb);

/** An English line spoken by `speakers`, each written with the voice the extract gave it. */
async function line(
  speakers: { npcId: number; race: string; gender: string; flavor: string | null }[],
  source: "accept" | "gossip" | "progress" = "accept",
) {
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
        "questTitle", "fileName", "text", "originalText", "generatable")
     values ($1, 0, 'enUS', 1, true, 'extracted', $4, $2, 'A Test Quest', $3,
             'Bring me six wolf pelts.', 'Bring me six wolf pelts.', true)`,
    [lineId, source === "accept" ? questId : null, `${questId}-accept`, source],
  );
  for (const [index, speaker] of speakers.entries()) {
    await asSystem.query(
      `insert into "quest_line_speaker"
         ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender",
          "flavor", "voice")
       values ($1, 0, 'enUS', $2, 'creature', $3, 'Test Speaker', $4, $5, $6, $7)`,
      [
        lineId, 1_900_000_000 + (questId % 50_000_000) * 3 + index, speaker.npcId,
        speaker.race, speaker.gender, speaker.flavor,
        [speaker.race, speaker.gender, speaker.flavor].filter(Boolean).join("-"),
      ],
    );
  }
}

async function npc(npcId: number, values: { race: string | null; gender: string | null; flavor: string | null; provenance: string }) {
  await asSystem.query(
    `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance", "confirmed")
     values ('creature', $1, $2, $3, $4, $5, $5 in ('corpus', 'moderator'))`,
    [npcId, values.race, values.gender, values.flavor, values.provenance],
  );
}

/** Each of this line's rows as `lineId fileName voice`, plain or in another voice, by NPC. */
async function spoken(): Promise<string[]> {
  return (await corpus()).lines
    .filter((candidate) => candidate.lineId === lineId || candidate.lineId.startsWith(`${lineId}~`))
    .sort((a, b) => a.npcId - b.npcId)
    .map((l) => `${l.lineId} ${l.fileName} ${l.voice}${l.generatable ? "" : ` (${l.skipReason})`}`);
}

describe("a quest moment's voice", WHOLE_CORPUS, () => {
  it("keeps the file it was made in for an NPC whose voice is the one it was written with", async () => {
    await line([{ npcId: npcIds[0], race: "tauren", gender: "male", flavor: "warrior" }]);
    await npc(npcIds[0], { race: "tauren", gender: "male", flavor: "warrior", provenance: "corpus" });

    expect(await spoken()).toEqual([`${lineId} ${questId}-accept tauren-male-warrior`]);
  });

  it("is a line of its own for an NPC whose voice is another, named after the voice", async () => {
    await line([{ npcId: npcIds[0], race: "tauren", gender: "male", flavor: "warrior" }]);
    await npc(npcIds[0], { race: "tauren", gender: "male", flavor: "elder", provenance: "moderator" });

    expect(await spoken()).toEqual([
      `${lineId}~tauren-male-elder ${questId}-accept-tauren-male-elder tauren-male-elder`,
    ]);
  });

  it("cannot be voiced while its NPC has no flavor", async () => {
    await line([{ npcId: npcIds[0], race: "tauren", gender: "male", flavor: "warrior" }]);
    await npc(npcIds[0], { race: "tauren", gender: "male", flavor: null, provenance: "corpus" });

    expect(await spoken()).toEqual([
      `${lineId}~tauren-male ${questId}-accept-tauren-male tauren-male (no-voice)`,
    ]);
  });

  it("is spoken by NPCs sharing it in each of their own voices, one file per voice", async () => {
    await line(npcIds.map((npcId) => ({ npcId, race: "human", gender: "male", flavor: "official" })));
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "warrior", provenance: "corpus" });
    await npc(npcIds[1], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await npc(npcIds[2], { race: "human", gender: "male", flavor: "warrior", provenance: "corpus" });

    expect(await spoken()).toEqual([
      `${lineId}~human-male-warrior ${questId}-accept-human-male-warrior human-male-warrior`,
      `${lineId} ${questId}-accept human-male-official`,
      `${lineId}~human-male-warrior ${questId}-accept-human-male-warrior human-male-warrior`,
    ]);
  });

  it("cannot be voiced while its NPC has no type, whatever its speaker row says", async () => {
    await line([{ npcId: npcIds[0], race: "orc", gender: "female", flavor: "standard" }]);
    await npc(npcIds[0], { race: null, gender: null, flavor: null, provenance: "none" });

    expect(await spoken()).toEqual([`${lineId} ${questId}-accept orc-female-standard (no-voice)`]);
  });

  it("speaks in a voice given to its NPC's type, with nothing else written", async () => {
    const type = `t${questId}`;
    await line([{ npcId: npcIds[0], race: type, gender: "male", flavor: null }]);
    await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
    await npc(npcIds[0], { race: type, gender: null, flavor: null, provenance: "moderator" });
    try {
      expect(await spoken()).toEqual([`${lineId}~${type} ${questId}-accept-${type} ${type} (no-voice)`]);
      // As the Types tab does it, which writes no speaker and no npc row.
      await asSystem.query(`insert into "voice" ("name", "race", "gender", "teamId") values ($1, $1, '', team_of_lang('enUS'))`, [type]);
      await asSystem.query(`insert into "voice_assignment" ("race", "voice", "teamId") values ($1, $1, team_of_lang('enUS'))`, [type]);
      expect(await spoken()).toEqual([`${lineId}~${type} ${questId}-accept-${type} ${type}`]);
    } finally {
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcIds[0]]);
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "name" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    }
  });

  describe("of a genderless type read by its flavors, whose bare voice is still on file", () => {
    let type: string;

    beforeEach(async () => {
      type = `t${questId}`;
      await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
      await asSystem.query(`insert into "flavor" ("race", "gender", "flavor") values ($1, null, 'earth')`, [type]);
      // Adding the first flavor unassigns the bare voice and keeps its row for its takes.
      await asSystem.query(
        `insert into "voice" ("name", "race", "gender", "teamId")
         values ($1, $2, '', team_of_lang('enUS')), ($2, $2, '', team_of_lang('enUS'))`,
        [`${type}-earth`, type],
      );
      await asSystem.query(
        `insert into "voice_assignment" ("race", "flavor", "voice", "teamId") values ($1, 'earth', $2, team_of_lang('enUS'))`,
        [type, `${type}-earth`],
      );
    });

    afterEach(async () => {
      await asSystem.query(`delete from "npc" where "npcId" = any($1::int[])`, [npcIds]);
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "race" = $1`, [type]);
      await asSystem.query(`delete from "flavor" where "race" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    });

    it("cannot be voiced while its NPC has no flavor", async () => {
      await line([
        { npcId: npcIds[0], race: type, gender: "", flavor: "earth" },
        { npcId: npcIds[1], race: type, gender: "", flavor: "earth" },
      ]);
      await npc(npcIds[0], { race: type, gender: null, flavor: "earth", provenance: "moderator" });
      await npc(npcIds[1], { race: type, gender: null, flavor: null, provenance: "moderator" });

      expect(await spoken()).toEqual([
        `${lineId} ${questId}-accept ${type}-earth`,
        `${lineId}~${type} ${questId}-accept-${type} ${type} (no-voice)`,
      ]);
    });

    it("cannot be voiced again in the bare voice its file was made in", async () => {
      await line([{ npcId: npcIds[0], race: type, gender: "", flavor: null }]);
      await npc(npcIds[0], { race: type, gender: null, flavor: null, provenance: "moderator" });

      expect(await spoken()).toEqual([`${lineId} ${questId}-accept ${type} (no-voice)`]);
    });
  });

  it("keeps the narrator's file for an NPC of a generic type the narrator reads", async () => {
    await line([{ npcId: npcIds[0], race: "narrator", gender: "male", flavor: null }]);
    await npc(npcIds[0], { race: "creature", gender: null, flavor: null, provenance: "moderator" });

    expect(await spoken()).toEqual([`${lineId} ${questId}-accept narrator-male`]);
  });
});

describe("a greeting's voice", WHOLE_CORPUS, () => {
  it("is each speaker's own, one file per voice, as a quest moment's is", async () => {
    await line(npcIds.map((npcId) => ({ npcId, race: "human", gender: "male", flavor: "official" })), "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "warrior", provenance: "corpus" });
    await npc(npcIds[1], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await npc(npcIds[2], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });

    expect(await spoken()).toEqual([
      `${lineId}~human-male-warrior ${questId}-accept-human-male-warrior human-male-warrior`,
      `${lineId} ${questId}-accept human-male-official`,
      `${lineId} ${questId}-accept human-male-official`,
    ]);
  });
});

describe("an NPC split by body", WHOLE_CORPUS, () => {
  async function body(npcId: number, race: string, value: 2 | 3, flavor: string | null) {
    await asSystem.query(
      `insert into "npc_body" ("npcKind", "npcId", "race", "sex", "flavor", "provenance", "confirmed")
       values ('creature', $1, $2, $3, $4, 'corpus', true)`,
      [npcId, race, value, flavor],
    );
  }

  /** As spoken(), with the body each row is the NPC drawn as. */
  async function byBody(): Promise<string[]> {
    return (await corpus()).lines
      .filter((candidate) => candidate.lineId === lineId || candidate.lineId.startsWith(`${lineId}~`))
      .sort((a, b) => a.npcId - b.npcId || (a.npcBody ?? "").localeCompare(b.npcBody ?? ""))
      .map((l) => `${l.npcBody ?? "-"} ${l.lineId} ${l.voice}`);
  }

  it("speaks each line once per body, the other sex's in a file of its own voice", async () => {
    await line([{ npcId: npcIds[0], race: "human", gender: "male", flavor: "official" }], "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await body(npcIds[0], "human", 2, "official");
    await body(npcIds[0], "human", 3, "official");

    expect(await byBody()).toEqual([
      `human-female ${lineId}~human-female-official human-female-official`,
      `human-male ${lineId} human-male-official`,
    ]);
  });

  it("lists a line once when both bodies are read by one voice", async () => {
    await line([{ npcId: npcIds[0], race: "orc", gender: "male", flavor: "guard" }], "gossip");
    await npc(npcIds[0], { race: "orc", gender: "male", flavor: "guard", provenance: "corpus" });
    // A race with no genders is read by one voice whatever the sex.
    const type = `t${questId}`;
    await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
    await asSystem.query(`insert into "voice" ("name", "race", "gender", "teamId") values ($1, $1, '', team_of_lang('enUS'))`, [type]);
    await asSystem.query(`insert into "voice_assignment" ("race", "voice", "teamId") values ($1, $1, team_of_lang('enUS'))`, [type]);
    try {
      await body(npcIds[0], type, 2, null);
      await body(npcIds[0], type, 3, null);
      expect(await byBody()).toEqual([`${type}-male ${lineId}~${type} ${type}`]);
    } finally {
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcIds[0]]);
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "name" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    }
  });

  it("speaks each line once per race of one sex, each in its own voice", async () => {
    await line([{ npcId: npcIds[0], race: "human", gender: "male", flavor: "official" }], "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await body(npcIds[0], "human", 2, "official");
    await body(npcIds[0], "dwarf", 2, "standard");

    expect(await byBody()).toEqual([
      `dwarf-male ${lineId}~dwarf-male-standard dwarf-male-standard`,
      `human-male ${lineId} human-male-official`,
    ]);
  });

  it("lists a line once when two races are read by one voice", async () => {
    await line([{ npcId: npcIds[0], race: "human", gender: "male", flavor: "official" }], "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    const other = `k${questId}`;
    await asSystem.query(`insert into "race" ("key") values ($1)`, [other]);
    await asSystem.query(
      `insert into "voice_assignment" ("race", "gender", "flavor", "voice", "teamId")
       values ($1, 'male', 'official', 'human-male-official', team_of_lang('enUS'))`,
      [other],
    );
    try {
      await body(npcIds[0], "human", 2, "official");
      await body(npcIds[0], other, 2, "official");
      expect(await byBody()).toEqual([`human-male ${lineId} human-male-official`]);
    } finally {
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcIds[0]]);
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [other]);
      await asSystem.query(`delete from "race" where "key" = $1`, [other]);
    }
  });

  it("leaves the NPC's other speakers in one voice", async () => {
    await line(npcIds.slice(0, 2).map((npcId) => ({ npcId, race: "human", gender: "male", flavor: "official" })), "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await npc(npcIds[1], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await body(npcIds[0], "human", 2, "official");
    await body(npcIds[0], "human", 3, "warrior");

    expect(await byBody()).toEqual([
      `human-female ${lineId}~human-female-warrior human-female-warrior`,
      `human-male ${lineId} human-male-official`,
      `- ${lineId} human-male-official`,
    ]);
  });

  it("is not split by one row alone: the NPC's answer voices it", async () => {
    await line([{ npcId: npcIds[0], race: "human", gender: "male", flavor: "official" }], "gossip");
    await npc(npcIds[0], { race: "human", gender: "male", flavor: "official", provenance: "corpus" });
    await body(npcIds[0], "human", 3, "warrior");

    expect(await byBody()).toEqual([`- ${lineId} human-male-official`]);
  });
});

describe("the catalogue", WHOLE_CORPUS, () => {
  it("moves when an NPC's answer changes, so the NPC speaks its new voice's line", async () => {
    await line([{ npcId: npcIds[0], race: "tauren", gender: "male", flavor: "warrior" }]);
    await npc(npcIds[0], { race: "tauren", gender: "male", flavor: "warrior", provenance: "moderator" });
    expect(await spoken()).toEqual([`${lineId} ${questId}-accept tauren-male-warrior`]);

    await asSystem.query(
      `update "npc" set "flavor" = 'elder', "updatedAt" = now() where "npcKind" = 'creature' and "npcId" = $1`,
      [npcIds[0]],
    );
    expect(await spoken()).toEqual([
      `${lineId}~tauren-male-elder ${questId}-accept-tauren-male-elder tauren-male-elder`,
    ]);
  });
});

describe("a speaker's name", () => {
  it("is the NPC's current English name, not the one its English row was written with", WHOLE_CORPUS, async () => {
    await line([{ npcId: npcIds[0], race: "human", gender: "male", flavor: "warrior" }]);
    await asSystem.query(
      `update "entity_name" set "isCurrent" = false where "kind" = 'creature' and "entityId" = $1 and "lang" = 'enUS'`,
      [String(npcIds[0])],
    );
    await asSystem.query(
      `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
       values ('creature', $1, 'enUS', 99, true, 'edited', 'Renamed Speaker')`,
      [String(npcIds[0])],
    );

    const listed = (await corpus()).lines.filter((candidate) => candidate.lineId === lineId);
    expect(listed.map((l) => l.npcName)).toEqual(["Renamed Speaker"]);
  });
});
