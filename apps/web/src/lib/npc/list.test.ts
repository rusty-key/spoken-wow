import { describe, expect, it } from "vitest";

import { Roster } from "../voices/roster";
import { filtersOf, nameStateOf, nextSort, pageOfNpcs, PAGE_SIZE, sortOf, sortParam, type NameFilter, type NpcRow } from "./list";

const roster = new Roster({
  races: [{ key: "human", genders: ["male", "female"] }, { key: "gameobject", genders: [] }],
  flavors: [{ race: "human", gender: "male", flavor: "guard" }],
  voices: [{ name: "human-male-guard", race: "human", gender: "male" }],
  assignments: [{ race: "human", gender: "male", flavor: "guard", voice: "human-male-guard" }],
});

function npc(npcId: number, overrides: Partial<NpcRow> = {}): NpcRow {
  return {
    npcKind: "creature",
    npcId,
    npcName: `NPC ${npcId}`,
    race: "human",
    gender: "male",
    flavor: "guard",
    provenance: "corpus",
    confirmed: true,
    doubtful: false,
    flavorOptions: [],
    conflict: [],
    clients: [],
    bodies: [],
    direction: null,
    languageDirection: null,
    englishName: null,
    nameState: "own",
    ...overrides,
  };
}

const view = (query: Record<string, string>, defaultName?: NameFilter) => filtersOf((name) => query[name], defaultName);

describe("pageOfNpcs", () => {
  it("sends one page of what matches, and counts all of it", () => {
    const rows = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => npc(i + 1));
    const second = pageOfNpcs(rows, roster, view({ page: "2" }));
    expect(second).toMatchObject({ total: PAGE_SIZE + 5, page: 2, pages: 2 });
    expect(second.rows.map((row) => row.npcId)).toEqual([101, 102, 103, 104, 105]);
  });

  it("answers a page past the end with the last one", () => {
    expect(pageOfNpcs([npc(1)], roster, view({ page: "9" }))).toMatchObject({ page: 1, pages: 1, total: 1 });
  });

  it("matches the query in the id or the name", () => {
    const rows = [npc(12, { npcName: "Old Jug" }), npc(345, { npcName: "Guard" }), npc(7, { npcName: null })];
    expect(pageOfNpcs(rows, roster, view({ q: "jug" })).rows.map((row) => row.npcId)).toEqual([12]);
    expect(pageOfNpcs(rows, roster, view({ q: "34" })).rows.map((row) => row.npcId)).toEqual([345]);
  });

  it("tells unfinished, doubtful and finished apart", () => {
    const rows = [
      npc(1, { flavor: null }),
      npc(2, { doubtful: true }),
      npc(3),
      // Settled as having no type, not a blank.
      npc(4, { race: null, gender: null, flavor: null, confirmed: true }),
    ];
    const ids = (progress: string) => pageOfNpcs(rows, roster, view({ progress })).rows.map((row) => row.npcId);
    expect(ids("unfinished")).toEqual([1]);
    expect(ids("doubtful")).toEqual([2]);
    expect(ids("finished")).toEqual([3, 4]);
  });

  it("finds an NPC by a body's voice", () => {
    const split = npc(5, {
      race: "human",
      gender: "female",
      flavor: null,
      bodies: [{ npcKind: "creature", npcId: 5, race: "human", sex: 2, gender: "male", weight: null, flavor: "guard",
        provenance: "moderator", confirmed: true, doubtful: false, note: null, resolvedBy: null, updatedAt: "" }],
    });
    const rows = [split, npc(6, { race: "gameobject", gender: null, flavor: null })];
    expect(pageOfNpcs(rows, roster, view({ voice: "human-male-guard" })).rows.map((row) => row.npcId)).toEqual([5]);
  });

  it("keeps the focus clients and the extract's NPCs by default", () => {
    const rows = [npc(1), npc(2, { clients: ["forever"] }), npc(3, { clients: ["retail"] })];
    expect(pageOfNpcs(rows, roster, view({})).rows.map((row) => row.npcId)).toEqual([1, 2]);
    expect(pageOfNpcs(rows, roster, view({ client: "all" })).total).toBe(3);
  });

  it("lists an NPC under every client it is in", () => {
    const rows = [npc(10181, { clients: ["anniversary", "forever"] })];
    const total = (client: string) => pageOfNpcs(rows, roster, view({ client })).total;
    expect(["focus", "forever", "anniversary", "era", "low-effort"].map(total)).toEqual([1, 1, 1, 0, 0]);
  });

  it("sorts by name with the unnamed last either way", () => {
    const rows = [npc(1, { npcName: "B" }), npc(2, { npcName: null }), npc(3, { npcName: "A" })];
    expect(pageOfNpcs(rows, roster, view({ sort: "name" })).rows.map((row) => row.npcId)).toEqual([3, 1, 2]);
    expect(pageOfNpcs(rows, roster, view({ sort: "-name" })).rows.map((row) => row.npcId)).toEqual([1, 3, 2]);
  });
});

describe("names in the page's language", () => {
  const named = (npcId: number, npcName: string | null, npcNameLang: string | null, englishName: string | null) => {
    const row = npc(npcId, { npcName, npcNameLang, englishName });
    return { ...row, nameState: nameStateOf(row, "esES") };
  };
  const rows = [named(1, "Guardia", "esES", "Guard"), named(2, "Defias Thug", "enUS", "Defias Thug"), named(3, null, null, null)];
  const ids = (result: { rows: NpcRow[] }) => result.rows.map((row) => row.npcId);

  it("tells the language's own name from another's and from none", () => {
    expect(rows.map((row) => row.nameState)).toEqual(["own", "other", "none"]);
  });

  it("filters by name state", () => {
    expect(ids(pageOfNpcs(rows, roster, view({ name: "other" })))).toEqual([2]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "own" })))).toEqual([1]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "none" })))).toEqual([3]);
  });

  it("takes the default when the URL says nothing, and all when it says all", () => {
    expect(ids(pageOfNpcs(rows, roster, view({}, "other")))).toEqual([2]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "all" }, "other")))).toEqual([1, 2, 3]);
  });

  it("finds an NPC by its English name too", () => {
    expect(ids(pageOfNpcs(rows, roster, view({ q: "guard" })))).toEqual([1]);
  });
});

describe("sort params", () => {
  it("leaves the default unsaid and flips the column in force", () => {
    expect(sortParam(sortOf(undefined))).toBeUndefined();
    expect(sortParam(nextSort(sortOf("name"), "name"))).toBe("-name");
    expect(sortParam(nextSort(sortOf("-name"), "id"))).toBeUndefined();
  });
});
