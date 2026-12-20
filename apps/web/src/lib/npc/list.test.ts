import { describe, expect, it } from "vitest";

import { Roster } from "../voices/roster";
import { filtersOf, nextSort, pageOfNpcs, PAGE_SIZE, sortOf, sortParam, type NameState, type NpcRow } from "./list";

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
    client: null,
    bodies: [],
    direction: null,
    languageDirection: null,
    englishName: null,
    ...overrides,
  };
}

const view = (query: Record<string, string>, defaultName?: NameState) => filtersOf((name) => query[name], defaultName);

describe("pageOfNpcs", () => {
  it("sends one page of what matches, and counts all of it", () => {
    const rows = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => npc(i + 1));
    const second = pageOfNpcs(rows, roster, view({ page: "2" }), "enUS");
    expect(second).toMatchObject({ total: PAGE_SIZE + 5, page: 2, pages: 2 });
    expect(second.rows.map((row) => row.npcId)).toEqual([101, 102, 103, 104, 105]);
  });

  it("answers a page past the end with the last one", () => {
    expect(pageOfNpcs([npc(1)], roster, view({ page: "9" }), "enUS")).toMatchObject({ page: 1, pages: 1, total: 1 });
  });

  it("matches the query in the id or the name", () => {
    const rows = [npc(12, { npcName: "Old Jug" }), npc(345, { npcName: "Guard" }), npc(7, { npcName: null })];
    expect(pageOfNpcs(rows, roster, view({ q: "jug" }), "enUS").rows.map((row) => row.npcId)).toEqual([12]);
    expect(pageOfNpcs(rows, roster, view({ q: "34" }), "enUS").rows.map((row) => row.npcId)).toEqual([345]);
  });

  it("tells unfinished, doubtful and finished apart", () => {
    const rows = [
      npc(1, { flavor: null }),
      npc(2, { doubtful: true }),
      npc(3),
      // Settled as having no type, not a blank.
      npc(4, { race: null, gender: null, flavor: null, confirmed: true }),
    ];
    const ids = (progress: string) => pageOfNpcs(rows, roster, view({ progress }), "enUS").rows.map((row) => row.npcId);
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
    expect(pageOfNpcs(rows, roster, view({ voice: "human-male-guard" }), "enUS").rows.map((row) => row.npcId)).toEqual([5]);
  });

  it("keeps the focus clients and the extract's NPCs by default", () => {
    const rows = [npc(1, { client: null }), npc(2, { client: "forever" }), npc(3, { client: "retail" })];
    expect(pageOfNpcs(rows, roster, view({}), "enUS").rows.map((row) => row.npcId)).toEqual([1, 2]);
    expect(pageOfNpcs(rows, roster, view({ client: "all" }), "enUS").total).toBe(3);
  });

  it("sorts by name with the unnamed last either way", () => {
    const rows = [npc(1, { npcName: "B" }), npc(2, { npcName: null }), npc(3, { npcName: "A" })];
    expect(pageOfNpcs(rows, roster, view({ sort: "name" }), "enUS").rows.map((row) => row.npcId)).toEqual([3, 1, 2]);
    expect(pageOfNpcs(rows, roster, view({ sort: "-name" }), "enUS").rows.map((row) => row.npcId)).toEqual([1, 3, 2]);
  });
});

describe("names in the page's language", () => {
  const rows = [
    npc(1, { npcName: "Guardia", npcNameLang: "esES", englishName: "Guard" }),
    npc(2, { npcName: "Defias Thug", npcNameLang: "enUS", englishName: "Defias Thug" }),
    npc(3, { npcName: null }),
  ];
  const ids = (result: { rows: NpcRow[] }) => result.rows.map((row) => row.npcId);

  it("filters by whether the language has its own name, and counts those that do not", () => {
    expect(ids(pageOfNpcs(rows, roster, view({ name: "other" }), "esES"))).toEqual([2]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "own" }), "esES"))).toEqual([1]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "none" }), "esES"))).toEqual([3]);
    expect(pageOfNpcs(rows, roster, view({}), "esES").unnamed).toBe(1);
  });

  it("takes the default when the URL says nothing, and all when it says all", () => {
    expect(ids(pageOfNpcs(rows, roster, view({}, "other"), "esES"))).toEqual([2]);
    expect(ids(pageOfNpcs(rows, roster, view({ name: "all" }, "other"), "esES"))).toEqual([1, 2, 3]);
  });

  it("finds an NPC by its English name too", () => {
    expect(ids(pageOfNpcs(rows, roster, view({ q: "guard" }), "esES"))).toEqual([1]);
  });
});

describe("sort params", () => {
  it("leaves the default unsaid and flips the column in force", () => {
    expect(sortParam(sortOf(undefined))).toBeUndefined();
    expect(sortParam(nextSort(sortOf("name"), "name"))).toBe("-name");
    expect(sortParam(nextSort(sortOf("-name"), "id"))).toBeUndefined();
  });
});
