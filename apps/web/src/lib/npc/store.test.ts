/**
 * The store, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied:
 *   deploy/web/bin/migrate.sh "$PWD/apps/web"
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

import {
  deleteBody, getBodies, getResolution, getResolutionsById, listBodies, listResolutions, PROVENANCES, unsplit, upsertBody,
  upsertResolution,
} from "./store";

// A bucket no other run shares: these ids are the primary key, so a fixed one would collide
// between concurrent runs against the shared dev database.
let npcId: number;

beforeEach(() => {
  npcId = 900_000_000 + Math.floor(Math.random() * 90_000_000);
});

afterEach(async () => {
  await db().query(`delete from "npc" where "npcId" = $1`, [npcId]);
  await db().query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
});

afterAll(async () => {
  await closeDb();
});

function resolution(overrides: Record<string, unknown> = {}) {
  return {
    npcKind: "creature" as const,
    npcId,
    npcName: "Boarton Shadetotem",
    race: "tauren",
    gender: "male",
    flavor: "standard",
    provenance: "client" as const,
    confirmed: false,
    doubtful: false,
    modelFileId: 122055,
    sex: 2,
    creatureType: "Humanoid",
    build: "1.60.1/69913",
    note: null,
    resolvedBy: null,
    ...overrides,
  };
}

describe("upsertResolution", () => {
  it("stores one and reads it back", async () => {
    await upsertResolution("classic", resolution());
    const row = await getResolution("classic", "creature", npcId);
    expect(row?.race).toBe("tauren");
    expect(row?.provenance).toBe("client");
    expect(row?.confirmed).toBe(false);
  });

  it("names the npc in the language it was named in, not in English", async () => {
    await upsertResolution("classic", { ...resolution({ npcName: "Eberton Schattentotem" }), nameLang: "deDE" });
    const { rows } = await db().query<{ lang: string; name: string }>(
      `select "lang", "name" from "entity_name" where "kind" = 'creature' and "entityId" = $1`,
      [String(npcId)],
    );
    expect(rows).toEqual([{ lang: "deDE", name: "Eberton Schattentotem" }]);
  });

  it("replaces an earlier answer for the same npc", async () => {
    await upsertResolution("classic", resolution());
    await upsertResolution("classic", 
      resolution({ race: "highmountaintauren", provenance: "moderator", confirmed: true }),
    );
    const row = await getResolution("classic", "creature", npcId);
    expect(row?.race).toBe("highmountaintauren");
    expect(row?.confirmed).toBe(true);
  });

  // The reason the key is a pair: the same number in the other space is a different thing.
  it("keeps a gameobject with the same id as its own row", async () => {
    await upsertResolution("classic", resolution());
    await upsertResolution("classic", resolution({ npcKind: "gameobject", race: null, npcName: "A Sign" }));
    expect((await getResolution("classic", "creature", npcId))?.race).toBe("tauren");
    expect((await getResolution("classic", "gameobject", npcId))?.race).toBe(null);
    await db().query(`delete from "npc" where "npcId" = $1`, [npcId]);
    await db().query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
  });

  it("answers null for an npc nobody has resolved", async () => {
    expect(await getResolution("classic", "creature", npcId)).toBe(null);
  });
});

describe("upsertResolution provenance precedence", () => {
  it("lets a client write over a client row update", async () => {
    await upsertResolution("classic", resolution({ race: "tauren" }));
    const result = await upsertResolution("classic", resolution({ race: "orc" }));
    expect(result.race).toBe("orc");
    expect((await getResolution("classic", "creature", npcId))?.race).toBe("orc");
  });

  it("leaves a moderator row untouched by a later client write, and returns the moderator row", async () => {
    await upsertResolution("classic", 
      resolution({ race: "highmountaintauren", provenance: "moderator", confirmed: true }),
    );
    const result = await upsertResolution("classic", resolution({ race: "orc", provenance: "client" }));
    expect(result.race).toBe("highmountaintauren");
    expect(result.provenance).toBe("moderator");
    expect(result.confirmed).toBe(true);
    const row = await getResolution("classic", "creature", npcId);
    expect(row?.race).toBe("highmountaintauren");
    expect(row?.provenance).toBe("moderator");
  });

  it("lets a moderator write over a moderator row update", async () => {
    await upsertResolution("classic", 
      resolution({ race: "highmountaintauren", provenance: "moderator", confirmed: true }),
    );
    const result = await upsertResolution("classic", 
      resolution({ race: "tauren", provenance: "moderator", confirmed: true }),
    );
    expect(result.race).toBe("tauren");
    expect((await getResolution("classic", "creature", npcId))?.race).toBe("tauren");
  });

  // The concrete failure the rank was built for: an older addon that sends no model at all
  // resolves to "none", and must not wipe out the race a mapped model id already gave us.
  it("does not let a bare 'none' write wipe a client row's race", async () => {
    await upsertResolution("classic", resolution({ race: "tauren", provenance: "client" }));
    const result = await upsertResolution("classic", 
      resolution({ race: null, gender: null, flavor: null, provenance: "none" }),
    );
    expect(result.race).toBe("tauren");
    expect(result.provenance).toBe("client");
    const row = await getResolution("classic", "creature", npcId);
    expect(row?.race).toBe("tauren");
    expect(row?.provenance).toBe("client");
  });

  // The other shape of the same bug: a model-id guess is not license to overwrite the corpus's
  // exact answer, which carries a flavor nothing else can supply.
  it("does not let a client write overwrite a corpus row", async () => {
    await upsertResolution("classic", 
      resolution({ race: "tauren", flavor: "grizzled", provenance: "corpus" }),
    );
    const result = await upsertResolution("classic", 
      resolution({ race: "orc", flavor: "standard", provenance: "client" }),
    );
    expect(result.race).toBe("tauren");
    expect(result.flavor).toBe("grizzled");
    expect(result.provenance).toBe("corpus");
    const row = await getResolution("classic", "creature", npcId);
    expect(row?.race).toBe("tauren");
    expect(row?.provenance).toBe("corpus");
  });

  it("lets a corpus write over a client row update", async () => {
    await upsertResolution("classic", resolution({ race: "orc", provenance: "client" }));
    const result = await upsertResolution("classic", 
      resolution({ race: "tauren", flavor: "grizzled", provenance: "corpus" }),
    );
    expect(result.race).toBe("tauren");
    expect((await getResolution("classic", "creature", npcId))?.provenance).toBe("corpus");
  });

  // Equal rank still updates; a name is the extract's to change, so a second one is not written.
  it("lets a corpus write over a corpus row update, keeping the name it first had", async () => {
    await upsertResolution("classic", 
      resolution({ npcName: "Boarton Shadetotem", provenance: "corpus", flavor: "elder" }),
    );
    const result = await upsertResolution("classic", 
      resolution({ npcName: "Boarton the Elder", provenance: "corpus", flavor: "shaman" }),
    );
    expect(result).toMatchObject({ flavor: "shaman", npcName: "Boarton Shadetotem" });
  });

  // `display` is the game's own voice set for the appearance a player saw: exact, like the
  // corpus, but the corpus is the older authority for the NPCs it carries, so it stays above.
  it("lets a display answer replace a client guess", async () => {
    await upsertResolution("classic", resolution({ flavor: "standard", provenance: "client" }));
    const result = await upsertResolution("classic", 
      resolution({ flavor: "warrior", provenance: "display", confirmed: true }),
    );
    expect(result).toMatchObject({ flavor: "warrior", provenance: "display", confirmed: true });
  });

  it("does not let a client guess from an older addon overwrite a display answer", async () => {
    await upsertResolution("classic", resolution({ flavor: "warrior", provenance: "display", confirmed: true }));
    const result = await upsertResolution("classic", resolution({ flavor: "standard", provenance: "client" }));
    expect(result).toMatchObject({ flavor: "warrior", provenance: "display" });
  });

  it("does not let a display answer overwrite the corpus", async () => {
    await upsertResolution("classic", resolution({ flavor: "grim", provenance: "corpus", confirmed: true }));
    const result = await upsertResolution("classic", 
      resolution({ flavor: "warrior", provenance: "display", confirmed: true }),
    );
    expect(result).toMatchObject({ flavor: "grim", provenance: "corpus" });
  });
});

// Derived from PROVENANCES rather than listing the values by hand: a fifth provenance added to
// the tuple without a matching branch in provenanceRank falls through to the sentinel below
// `none`, so a write of it can never land here either, and this test names exactly which value
// broke instead of relying on a reviewer to notice a missing `case` line in a different file.
describe("upsertResolution ranks every real provenance above 'none'", () => {
  it.each(PROVENANCES.filter((p) => p !== "none"))("%s beats a 'none' row", async (provenance) => {
    await upsertResolution("classic", 
      resolution({ race: null, gender: null, flavor: null, provenance: "none" }),
    );
    const result = await upsertResolution("classic", resolution({ race: "tauren", provenance }));
    expect(result.provenance).toBe(provenance);
    expect(result.race).toBe("tauren");
    expect((await getResolution("classic", "creature", npcId))?.provenance).toBe(provenance);
  });
});

describe("getResolutionsById", () => {
  it("returns the one row an id resolves to", async () => {
    await upsertResolution("classic", resolution());
    const grouped = await getResolutionsById("classic", [npcId]);
    expect(grouped.get(npcId)?.length).toBe(1);
    expect(grouped.get(npcId)?.[0].race).toBe("tauren");
  });

  it("returns both rows when the id is ambiguous between kinds", async () => {
    await upsertResolution("classic", resolution());
    await upsertResolution("classic", resolution({ npcKind: "gameobject", race: null, npcName: "A Sign" }));
    const grouped = await getResolutionsById("classic", [npcId]);
    expect(grouped.get(npcId)?.length).toBe(2);
    expect(grouped.get(npcId)?.map((r) => r.npcKind).sort()).toEqual(["creature", "gameobject"]);
    await db().query(`delete from "npc" where "npcId" = $1`, [npcId]);
    await db().query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
  });

  it("answers nothing for an id nobody has resolved", async () => {
    const grouped = await getResolutionsById("classic", [npcId]);
    expect(grouped.get(npcId)).toBeUndefined();
  });
});

describe("listResolutions", () => {
  it("lists every kind of an id, whatever its provenance", async () => {
    await upsertResolution("classic", resolution());
    await upsertResolution("classic", resolution({ npcKind: "gameobject", provenance: "moderator", confirmed: true }));
    // An item has a type of its own now, and an admin answers it like any NPC.
    await upsertResolution("classic", resolution({ npcKind: "item", provenance: "moderator", confirmed: true }));
    const ours = (await listResolutions("classic")).filter((row) => row.npcId === npcId);
    expect(ours.map((row) => [row.npcKind, row.provenance])).toEqual([
      ["creature", "client"],
      ["gameobject", "moderator"],
      ["item", "moderator"],
    ]);
  });

  it("names each NPC in the language asked for, and in English where that has no name", async () => {
    await upsertResolution("classic", resolution());
    await upsertResolution("classic", resolution({ npcKind: "gameobject" }));
    await db().query(
      `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
       values ('creature', $1, 'deDE', 1, true, 'edited', 'Eberton Schattentotem')`,
      [String(npcId)],
    );
    const names = async (lang?: "deDE") =>
      (await listResolutions("classic", lang)).filter((row) => row.npcId === npcId).map((row) => [row.npcName, row.npcNameLang]);
    expect(await names("deDE")).toEqual([["Eberton Schattentotem", "deDE"], ["Boarton Shadetotem", "enUS"]]);
    expect(await names()).toEqual([["Boarton Shadetotem", "enUS"], ["Boarton Shadetotem", "enUS"]]);
  });
});

describe("npc invariants", () => {
  it("rejects a doubtful row that is not a moderator's", async () => {
    await expect(
      upsertResolution("classic", resolution({ provenance: "client", confirmed: false, doubtful: true })),
    ).rejects.toThrow(/npc_doubtful_provenance_check/);
  });

  it("rejects a client row marked confirmed", async () => {
    await expect(
      db().query(
        `insert into "npc"
           ("npcKind", "npcId", "provenance", "confirmed")
         values ($1, $2, 'client', true)`,
        ["creature", npcId],
      ),
    ).rejects.toThrow(/npc_confirmed_provenance_check/);
  });

  it("rejects a 'none' row carrying a race", async () => {
    await expect(
      db().query(
        `insert into "npc"
           ("npcKind", "npcId", "provenance", "race")
         values ($1, $2, 'none', 'tauren')`,
        ["creature", npcId],
      ),
    ).rejects.toThrow(/npc_none_is_empty_check/);
  });
});

describe("upsertBody", () => {
  function body(overrides: Record<string, unknown> = {}) {
    return {
      npcKind: "creature" as const,
      npcId,
      race: "gnome",
      sex: 3 as const,
      weight: null,
      flavor: null,
      provenance: "corpus" as const,
      confirmed: true,
      doubtful: false,
      note: null,
      resolvedBy: null,
      ...overrides,
    };
  }

  it("answers a body of an NPC, gendered by the sex", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    const stored = await upsertBody("classic", body());
    expect(stored).toMatchObject({ race: "gnome", sex: 3, gender: "female" });
    expect((await listBodies("classic")).get(`creature:${npcId}`)?.map((row) => [row.race, row.sex])).toEqual([["gnome", 3]]);
  });

  it("keeps two races of one sex apart", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    await upsertBody("classic", body({ race: "dwarf", sex: 2, weight: 25 }));
    await upsertBody("classic", body({ race: "gnome", sex: 2, weight: 25 }));
    expect((await getBodies("classic", "creature", npcId)).map((row) => row.race)).toEqual(["dwarf", "gnome"]);
  });

  it("orders a sex's bodies by weight, the unweighted last", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    await upsertBody("classic", body({ race: "gnome", sex: 2, weight: null }));
    await upsertBody("classic", body({ race: "dwarf", sex: 2, weight: 10 }));
    expect((await getBodies("classic", "creature", npcId)).map((row) => row.race)).toEqual(["dwarf", "gnome"]);
  });

  it("refuses a body of an NPC nobody answered for", async () => {
    await expect(upsertBody("classic", body())).rejects.toThrow();
  });

  it("keeps a moderator's body over a client's guess", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    await upsertBody("classic", body({ provenance: "moderator", flavor: "warrior" }));
    const stored = await upsertBody("classic", body({ provenance: "client", confirmed: false, flavor: "standard" }));
    expect(stored).toMatchObject({ provenance: "moderator", flavor: "warrior" });
  });

  it("deleting the second-last body unsplits the NPC", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    await upsertBody("classic", body({ race: "dwarf", sex: 2 }));
    await upsertBody("classic", body({ race: "gnome", sex: 2 }));
    await upsertBody("classic", body({ race: "gnome", sex: 3 }));
    await deleteBody("classic", "creature", npcId, "gnome", 3);
    expect((await getBodies("classic", "creature", npcId)).length).toBe(2);
    await deleteBody("classic", "creature", npcId, "gnome", 2);
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
  });

  it("goes with the NPC, and unsplit takes every body away", async () => {
    await upsertResolution("classic", resolution({ race: "dwarf", gender: "male" }));
    await upsertBody("classic", body({ race: "dwarf", sex: 2 }));
    await upsertBody("classic", body());
    await unsplit("classic", "creature", npcId);
    expect(await getBodies("classic", "creature", npcId)).toEqual([]);
  });
});
