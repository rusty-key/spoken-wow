/**
 * The query string the explorer writes and the two search endpoints read.
 *
 * Worth its own test for the reason links.test.ts exists: a param one side writes and the
 * other does not read produces an unfiltered corpus with a 200 and no error anywhere.
 */
import { describe, expect, it, vi } from "vitest";

import { everyVoiceHref } from "./links";
import { filtersFromParams } from "./search-request";

// The zones on offer are the vouched sightings'; one is enough to read a zone by.
vi.mock("@/lib/quests/sightings", () => ({ offeredZones: async () => [{ uiMapID: 1411, name: "Durotar" }] }));

describe("filtersFromParams", () => {
  it("reads the line id a report links with", async () => {
    expect((await filtersFromParams(new URLSearchParams("line=q:374:accept"), "enUS")).line).toBe(
      "q:374:accept",
    );
  });

  it("leaves the line filter out when the param is absent or empty", async () => {
    expect((await filtersFromParams(new URLSearchParams(""), "enUS")).line).toBeUndefined();
    expect((await filtersFromParams(new URLSearchParams("line="), "enUS")).line).toBeUndefined();
  });

  it("reads the every-voice flag a Missing audio link carries", async () => {
    const { searchParams } = new URL(everyVoiceHref("q:374:accept"), "https://spoken.quest");
    expect(await filtersFromParams(searchParams, "enUS")).toMatchObject({ line: "q:374:accept", everyVoice: true });
    expect((await filtersFromParams(new URLSearchParams("line=q:374:accept"), "enUS")).everyVoice).toBe(false);
  });

  it("reads the filter that leaves out narrator lines", async () => {
    expect((await filtersFromParams(new URLSearchParams("nonarrator=1"), "enUS")).noNarrator).toBe(true);
    expect((await filtersFromParams(new URLSearchParams(""), "enUS")).noNarrator).toBe(false);
  });

  it("reads the reported-only filter the explorer writes as fb=open", async () => {
    expect((await filtersFromParams(new URLSearchParams("fb=open"), "enUS")).reports).toBe("open");
    expect((await filtersFromParams(new URLSearchParams("fb=closed"), "enUS")).reports).toBeUndefined();
  });

  it("reads several sources, comma-separated, and drops the ones that are not sources", async () => {
    expect((await filtersFromParams(new URLSearchParams("source=gossip,accept"), "enUS")).source).toEqual(["accept", "gossip"]);
    expect((await filtersFromParams(new URLSearchParams("source=gossip,zones"), "enUS")).source).toEqual(["gossip"]);
    expect((await filtersFromParams(new URLSearchParams("source=zones"), "enUS")).source).toBeUndefined();
  });

  it("reads the follow-up source by its value, not by the label the dropdown shows", async () => {
    // SOURCE_LABELS spells it "Follow-up" for people; the URL carries the corpus value, and a
    // hyphenated one would fall outside SOURCES and silently unfilter the search.
    expect((await filtersFromParams(new URLSearchParams("source=followup"), "enUS")).source).toEqual([
      "followup",
    ]);
    expect(
      (await filtersFromParams(new URLSearchParams("source=follow-up"), "enUS")).source,
    ).toBeUndefined();
  });

  it("reads level bounds, keeps 0, and drops what is not a level", async () => {
    const read = async (query: string) => {
      const { minLevel, maxLevel } = await filtersFromParams(new URLSearchParams(query), "enUS");
      return [minLevel, maxLevel];
    };
    expect(await read("minLevel=0&maxLevel=10")).toEqual([0, 10]);
    expect(await read("maxLevel=10")).toEqual([undefined, 10]);
    expect(await read("minLevel=abc&maxLevel=-1")).toEqual([undefined, undefined]);
    expect(await read("minLevel=&maxLevel=1000")).toEqual([undefined, undefined]);
  });

  it("reads the client bin, Era + Forever when absent or unknown", async () => {
    const client = async (query: string) => (await filtersFromParams(new URLSearchParams(query), "enUS")).client;
    expect(await client("")).toBe("focus");
    expect(await client("client=nonsense")).toBe("focus");
    expect(await client("client=anniversary")).toBe("anniversary");
    expect(await client("client=all")).toBe("all");
  });

  it("reads a zone on offer by its uiMapID, and nothing else", async () => {
    expect((await filtersFromParams(new URLSearchParams("zone=1411"), "enUS")).zone).toBe(1411);
    expect((await filtersFromParams(new URLSearchParams("zone=1414"), "enUS")).zone).toBeUndefined();
    expect((await filtersFromParams(new URLSearchParams("zone=Durotar"), "enUS")).zone).toBeUndefined();
    expect((await filtersFromParams(new URLSearchParams("zone=01411"), "enUS")).zone).toBeUndefined();
  });
});
