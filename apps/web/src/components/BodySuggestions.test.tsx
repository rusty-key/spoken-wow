// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { BodySuggestion } from "@/lib/npc/suggestions";
import type { RosterData } from "@/lib/voices/roster";

import BodySuggestions from "./BodySuggestions";
import { LangProvider } from "./LangProvider";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const row: BodySuggestion = {
  id: 7, npcKind: "creature", npcId: 4947, npcName: "Theramore Lieutenant", suggestedName: null,
  race: "human", sex: 2, gender: "male", flavor: "standard", provenance: "client",
  current: { race: "human", gender: "female", flavor: "warrior" }, bodies: [], lines: 3,
  evidence: [{
    modelFileId: 1000764, model: { race: "human", gender: "female" }, sex: 2, displayIds: [],
    builds: ["1.60.1/70638"], locales: ["deDE"], sightings: 4,
  }],
};
const roster: RosterData = { races: [], genders: [], flavors: [], voices: [], assignments: [] } as never;

const show = (rows: BodySuggestion[]) =>
  render(<LangProvider lang="enUS"><BodySuggestions initial={rows} roster={roster} /></LangProvider>);

test("warns where the model and the reported sex disagree, and sends the answer it was decided against", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  show([row]);
  expect(screen.getByText(/model and the reported sex disagree/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Add as a body" }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ id: 7, action: "add", flavor: "standard", current: row.current, name: null });
  expect(await screen.findByText("Added")).toBeTruthy();
});

test("shows a refusal and keeps the row to decide", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: "changed meanwhile" }, { status: 409 }));
  show([row]);
  await userEvent.click(screen.getByRole("button", { name: "Replace" }));
  expect(await screen.findByText("changed meanwhile")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
});

test("sends an unnamed NPC's reported name as corrected", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
  show([{ ...row, npcName: null, suggestedName: { name: "Donerfaust", lang: "deDE" } }]);
  const input = screen.getByRole("textbox", { name: /Reported name/ });
  await userEvent.clear(input);
  await userEvent.type(input, "Donnerfaust");
  await userEvent.click(screen.getByRole("button", { name: "Replace" }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).name).toEqual({ name: "Donnerfaust", lang: "deDE" });
});

test("offers no replacement for an NPC that is split", () => {
  show([{ ...row, bodies: [{ race: "human", gender: "female", flavor: "warrior" }, { race: "dwarf", gender: "male", flavor: null }] }]);
  expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
});
