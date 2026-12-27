/**
 * Needs DATABASE_URL, migrations applied and the quest corpus imported.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { acceptCorrection } from "@/lib/contributions/correction";
import { resolveContribution } from "@/lib/contributions/accept";
import { storeSubmission } from "@/lib/contributions/intake";
import { lineStates } from "@/lib/contributions/known";
import { closeDb } from "@/lib/db";
import { asSystem } from "@/lib/teams/testing";

import { recordSightings } from "@/lib/quests/sightings";

import { getBodies, getResolution, nameIfUnnamed, upsertBody, upsertResolution } from "./store";
import { listBodySuggestions } from "./suggestions";

const ADMIN = "test-npc-suggestions";

vi.mock("@/lib/generation/authz", () => ({
  requireAdmin: async () => ({ lang: "enUS", session: { user: { id: ADMIN } }, denied: null }),
}));

vi.mock("./store", async (original) => {
  const store = await original<typeof import("./store")>();
  return { ...store, nameIfUnnamed: vi.fn(store.nameIfUnnamed) };
});

import { POST } from "@/app/api/npcs/suggestions/route";

const npcId = 800_000_000 + Math.floor(Math.random() * 99_999_999);
const questId = npcId;
// humanfemale.m2 in character-models.json.
const WOMAN = "119563";
const nobody = { body: null, name: null, email: null, userId: null, ip: null };

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Admin', $2, false)
     on conflict ("id") do nothing`,
    [ADMIN, `${ADMIN}@example.invalid`],
  );
});

beforeEach(async () => {
  await upsertResolution("classic", {
    npcKind: "creature", npcId, npcName: "Test Guard", race: "human", gender: "male", flavor: "official",
    provenance: "corpus", confirmed: true, doubtful: false, modelFileId: null, sex: null,
    creatureType: null, build: null, note: null, resolvedBy: null,
  });
});

afterEach(async () => {
  await asSystem.query(`delete from "quest_line_speaker" where "npcId" = $1`, [npcId]);
  await asSystem.query(`delete from "quest_line" where "questId" = $1`, [questId]);
  await asSystem.query(`delete from "contribution" where "raw" = $1`, [`raw:${npcId}`]);
  await asSystem.query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
  await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcId]);
  await asSystem.query(`delete from "activity" where "actorId" = $1`, [ADMIN]);
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = $1`, [ADMIN]);
  await closeDb();
});

async function upload({ event = "accept", text = "Bring me six wolf pelts.", sex = "3", model = WOMAN } = {}): Promise<number> {
  const dedup = `suggestions-${Math.random().toString(36).slice(2)}`;
  await storeSubmission(
    "classic",
    {
      source: "quests", key: `${questId}:${event}`, locale: "enUS", build: "1.15.7/61582", text,
      meta: { quest: String(questId), event, title: "A Test Quest", kind: "creature", npc: `${npcId} Test Guard`, sex, model },
      raw: `raw:${npcId}`, dedup,
    },
    nobody,
  );
  const { rows } = await asSystem.query<{ id: number }>(`select "id" from "contribution" where "dedup" = $1`, [dedup]);
  return rows[0].id;
}

async function accept(id: number) {
  expect(await resolveContribution("classic", id, "accepted", ADMIN)).toMatchObject({ ok: true });
}

const mine = async () => (await listBodySuggestions("classic")).filter((row) => row.npcId === npcId);

async function decide(body: Record<string, unknown>): Promise<number> {
  const response = await POST(new Request("https://example.com/api/npcs/suggestions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ current: { race: "human", gender: "male" }, ...body }),
  }));
  return response.status;
}

describe("a body seen in a contribution", () => {
  it("changes nothing on upload, and is only suggested once the contribution is accepted", async () => {
    const id = await upload();
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
    expect(await mine()).toEqual([]);

    await accept(id);
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
    expect(await getResolution("classic", "creature", npcId)).toMatchObject({ race: "human", gender: "male", flavor: "official" });
    expect(await mine()).toMatchObject([{
      race: "human", sex: 3, provenance: "client", lines: 1,
      current: { race: "human", gender: "male", flavor: "official" },
      evidence: [{ modelFileId: Number(WOMAN), model: { race: "human", gender: "female" }, sex: 3, sightings: 1, locales: ["enUS"] }],
    }]);
  });

  it("is suggested by an accepted correction too", async () => {
    await accept(await upload({ sex: "2", model: "" }));
    expect(await mine()).toEqual([]);
    expect(await acceptCorrection("classic", await upload({ text: "Bring me seven wolf pelts." }), ADMIN)).toMatchObject({ ok: true });
    expect(await mine()).toMatchObject([{ race: "human", sex: 3 }]);
  });

  it("gathers the evidence of every accepted contribution under one suggestion", async () => {
    await accept(await upload());
    await accept(await upload({ event: "complete" }));
    const rows = await mine();
    expect(rows).toHaveLength(1);
    expect(rows[0].evidence).toMatchObject([{ sightings: 2 }]);
  });
});

describe("a contribution taken back", () => {
  it("is no evidence, and its body no longer waits", async () => {
    const id = await upload();
    await accept(id);
    const [{ id: suggestion }] = await mine();
    const greeting = {
      source: "quests" as const, locale: "enUS", text: "Well met, traveler.",
      meta: { kind: "creature", npc: `${npcId} Test Guard`, sex: "3", model: WOMAN },
    };
    await asSystem.query(
      `insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText", "questId")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'gossip', $1, 'Well met, traveler.', 'Well met, traveler.', $2)`,
      [`g:test-suggestions-${npcId}`, questId],
    );
    await asSystem.query(
      `insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       values ($1, 0, 'enUS', $2, 'creature', $2, 'Test Guard', 'human', 'male', 'human-male')`,
      [`g:test-suggestions-${npcId}`, npcId],
    );
    expect(await lineStates("classic", [greeting])).toMatchObject([{ kind: "known" }]);

    expect(await resolveContribution("classic", id, "rejected", ADMIN, undefined, true)).toMatchObject({ ok: true });
    await asSystem.query(`delete from "line_ignore" where "reason" = $1`, [`Rejected contribution #${id}`]);
    expect(await mine()).toEqual([]);
    expect(await lineStates("classic", [greeting])).toEqual([{ kind: "missing" }]);
    expect(await decide({ id: suggestion, action: "add", flavor: "warrior" })).toBe(404);
  });
});

describe("POST /api/npcs/suggestions", () => {
  it("adds the NPC's own body where it is split without it", async () => {
    for (const sex of [2, 3] as const) {
      await upsertBody("classic", {
        npcKind: "creature", npcId, race: "gnome", sex, weight: null, flavor: null, provenance: "corpus",
        confirmed: true, doubtful: false, note: null, resolvedBy: null,
      });
    }
    await accept(await upload({ sex: "2", model: "" }));
    const [{ id }] = await mine();
    expect(await decide({ id, action: "add", flavor: "warrior" })).toBe(200);
    expect(await getBodies("classic", "creature", npcId)).toHaveLength(3);
    expect(await mine()).toEqual([]);
  });

  it("refuses a second body for an NPC that is no man or woman any more, and still replaces it", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    await asSystem.query(`update "npc" set "race" = 'beast', "gender" = null where "npcId" = $1`, [npcId]);
    const current = { race: "beast", gender: null };
    expect(await decide({ id, action: "add", flavor: "warrior", current })).toBe(409);
    expect(await decide({ id, action: "replace", flavor: "warrior", current })).toBe(200);
  });

  it("adds the body beside the NPC's own", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    expect(await decide({ id, action: "add", flavor: "warrior" })).toBe(200);
    expect((await getBodies("classic", "creature", npcId)).map((row) => [row.race, row.sex, row.flavor, row.provenance])).toEqual([
      ["human", 2, "official", "moderator"],
      ["human", 3, "warrior", "moderator"],
    ]);
    expect(await mine()).toEqual([]);
    expect(await decide({ id, action: "reject" })).toBe(404);
  });

  it("replaces the NPC's answer", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    expect(await decide({ id, action: "replace", flavor: "warrior" })).toBe(200);
    expect(await getResolution("classic", "creature", npcId)).toMatchObject({
      race: "human", gender: "female", flavor: "warrior", provenance: "moderator", confirmed: true,
    });
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
  });

  describe("for an NPC with no name", () => {
    const current = { race: null, gender: null };
    const name = { name: "Thunderfist", lang: "enUS" };
    const nameNow = async () => (await getResolution("classic", "creature", npcId))?.npcName;

    beforeEach(async () => {
      await asSystem.query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcId]);
      await recordSightings("classic", [{
        npcType: "creature", npcId, zones: [], locale: "enUS", name: "Thunderfsit", body: { race: "orc", gender: "male" },
      }], "a");
    });

    it("keeps the name as the admin corrected it", async () => {
      const [{ id }] = await mine();
      expect(await decide({ id, action: "replace", flavor: "standard", current, name })).toBe(200);
      expect(await nameNow()).toBe("Thunderfist");
    });

    it("still waits when the name fails to save, and approving again completes it", async () => {
      const [{ id }] = await mine();
      vi.mocked(nameIfUnnamed).mockRejectedValueOnce(new Error("connection lost"));
      await expect(decide({ id, action: "replace", flavor: "standard", current, name })).rejects.toThrow("connection lost");
      expect(await decide({ id, action: "replace", flavor: "standard", current, name })).toBe(200);
      expect(await nameNow()).toBe("Thunderfist");
    });

    it("writes no name when it is cleared or the body rejected", async () => {
      const [{ id }] = await mine();
      expect(await decide({ id, action: "reject", name })).toBe(200);
      expect(await nameNow()).toBeNull();
      await asSystem.query(`update "npc_body_suggestion" set "status" = 'new' where "id" = $1`, [id]);
      expect(await decide({ id, action: "replace", flavor: "standard", current, name: null })).toBe(200);
      expect(await nameNow()).toBeNull();
    });
  });

  it("leaves the name of an NPC that has one", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    expect(await decide({ id, action: "replace", flavor: "warrior", name: { name: "Vandal", lang: "deDE" } })).toBe(200);
    expect(await getResolution("classic", "creature", npcId, "deDE")).toMatchObject({ npcName: "Test Guard" });
  });

  it("keeps a rejected body rejected when it is seen again", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    expect(await decide({ id, action: "reject" })).toBe(200);
    await accept(await upload({ event: "complete" }));
    expect(await mine()).toEqual([]);
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
  });

  it("refuses an approval of an answer the NPC no longer has, or a flavor nothing voices", async () => {
    await accept(await upload());
    const [{ id }] = await mine();
    expect(await decide({ id, action: "add", flavor: "warrior", current: { race: "dwarf", gender: "male" } })).toBe(409);
    expect(await decide({ id, action: "add", flavor: "nonsense" })).toBe(400);
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
    expect(await mine()).toHaveLength(1);
  });
});
