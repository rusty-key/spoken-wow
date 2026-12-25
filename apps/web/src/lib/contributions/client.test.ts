import { describe, expect, it } from "vitest";

import {
  buildFilterOf, buildOptions, clientFilterOf, clientOf, clientsLabel, clientsOf, matchesBuild, matchesClient, matchesClients,
  sentFrom,
} from "./client";

describe("the build filter", () => {
  it("reads only a build number off the query string", () => {
    expect(buildFilterOf("70790")).toBe("70790");
    expect(buildFilterOf("latest")).toBeUndefined();
    expect(buildFilterOf(undefined)).toBeUndefined();
  });

  it("keeps every row when no build is picked, and only that build's when one is", () => {
    const row = [clientOf("1.60.1/70790")];
    expect(matchesBuild(row, undefined)).toBe(true);
    expect(matchesBuild(row, "70790")).toBe(true);
    expect(matchesBuild(row, "69913")).toBe(false);
    expect(matchesBuild([clientOf(undefined)], "70790")).toBe(false);
  });

  it("offers each build once, newest first, with its row count", () => {
    expect(buildOptions(["1.60.1/9999", "1.60.1/70790", "1.60.1/70790", "?/?"].map(clientOf))).toEqual([
      { value: "70790", label: "70790 · Forever 1.60.1 (2)" },
      { value: "9999", label: "9999 · Forever 1.60.1 (1)" },
    ]);
  });
});

describe("a contribution sent from several clients", () => {
  const row = { build: "2.5.6/70006", otherBuilds: ["1.60.1/70790", "1.60.1/70938"] };

  it("is in view under each of them, and in focus when one is", () => {
    const shown = (["focus", "forever", "anniversary", "era", "low-effort"] as const).map((filter) => sentFrom(clientsOf(row), filter));
    expect(shown).toEqual([true, true, true, false, false]);
  });

  it("is found by any of their builds", () => {
    expect(matchesBuild(clientsOf(row), "70938")).toBe(true);
    expect(matchesBuild(clientsOf(row), "70006")).toBe(true);
    expect(matchesBuild(clientsOf(row), "61582")).toBe(false);
  });

  it("names each client once, and the build only of a single one", () => {
    expect(clientsLabel(clientsOf(row), "enUS")).toBe("TBC Anniversary 2.5.6, Forever 1.60.1 · enUS");
    expect(clientsLabel(clientsOf({ build: "1.60.1/70790", otherBuilds: [] }), "enUS")).toBe("Forever 1.60.1 · enUS · 70790");
  });
});

describe("clientOf", () => {
  it.each([
    ["1.15.7/61582", "era", "Classic Era 1.15.7"],
    ["1.60.1/69913", "forever", "Forever 1.60.1"],
    ["2.5.5/64796", "anniversary", "TBC Anniversary 2.5.5"],
    ["12.0.5/66102", "retail", "Retail 12.0.5"],
    ["1.12.1/5875", "legacy", "Legacy client 1.12.1"],
    ["2.4.3/8606", "legacy", "Legacy client 2.4.3"],
    ["3.3.5/12340", "legacy", "Legacy client 3.3.5"],
    ["5.5.1/63000", "other", "Other 5.5.1"],
  ])("classifies %s as %s", (build, family, label) => {
    const client = clientOf(build);
    expect(client.family).toBe(family);
    expect(client.label).toBe(label);
  });

  it("keeps the two halves of the build apart", () => {
    expect(clientOf("1.60.1/69913")).toMatchObject({ version: "1.60.1", buildNumber: "69913" });
  });

  // GetBuildInfo missing on the client is written as "?/?" by every addon's envelope, and an
  // envelope from before `build` was a required field stores "".
  it.each(["?/?", "", null, undefined])("says unknown for %s rather than guessing", (build) => {
    expect(clientOf(build)).toMatchObject({ family: "other", label: "Unknown client", version: null });
  });
});

describe("client filters", () => {
  it.each([undefined, "", "forever-ish", ["era"]])("falls back to Era and Forever for %s", (value) => {
    expect(clientFilterOf(value)).toBe("focus");
  });

  it.each(["focus", "low-effort", "era", "retail", "all"])("reads %s as itself", (value) => {
    expect(clientFilterOf(value)).toBe(value);
  });

  it("puts Era and Forever in focus and every other family in low effort", () => {
    for (const family of ["era", "forever"] as const) {
      expect(matchesClient(family, "focus")).toBe(true);
      expect(matchesClient(family, "low-effort")).toBe(false);
    }
    for (const family of ["anniversary", "retail", "legacy", "other"] as const) {
      expect(matchesClient(family, "focus")).toBe(false);
      expect(matchesClient(family, "low-effort")).toBe(true);
    }
  });

  // An NPC only the extract names was sent by no client, and must not vanish from the default view.
  it("keeps a row no client sent in focus and all only", () => {
    expect(matchesClient(null, "focus")).toBe(true);
    expect(matchesClient(null, "all")).toBe(true);
    expect(matchesClient(null, "low-effort")).toBe(false);
    expect(matchesClient(null, "era")).toBe(false);
  });

  it("narrows to one family", () => {
    expect(matchesClient("retail", "retail")).toBe(true);
    expect(matchesClient("era", "retail")).toBe(false);
  });
});

describe("matchesClients", () => {
  // Sylvanas: a TBC Anniversary player sent her first, then Forever players did.
  it("shows an NPC under every client that sent it", () => {
    const families = ["anniversary", "forever"] as const;
    expect(matchesClients(families, "forever")).toBe(true);
    expect(matchesClients(families, "anniversary")).toBe(true);
    expect(matchesClients(families, "era")).toBe(false);
  });

  it("keeps an NPC in focus when any of its clients is Era or Forever", () => {
    expect(matchesClients(["anniversary", "forever"], "focus")).toBe(true);
    expect(matchesClients(["anniversary", "forever"], "low-effort")).toBe(false);
    expect(matchesClients(["anniversary", "retail"], "focus")).toBe(false);
    expect(matchesClients(["anniversary", "retail"], "low-effort")).toBe(true);
  });

  it("reads an NPC no client sent as a row with no client", () => {
    for (const filter of ["focus", "low-effort", "era", "all"] as const) {
      expect(matchesClients([], filter)).toBe(matchesClient(null, filter));
    }
  });
});
