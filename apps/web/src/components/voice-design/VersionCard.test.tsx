// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Design } from "@/lib/voice-design/types";

import VersionCard from "./VersionCard";
import { WorkbenchContext, type Workbench } from "./context";
import type { SlotView } from "./Workbench";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

// jsdom has no ResizeObserver, which the settings dialog's sliders measure with.
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // A review in progress is kept per tab: one test's must not reach the next.
  window.sessionStorage.clear();
});

const sample = (position: number, sha: string) => ({ position, sha256: sha.repeat(64), lineId: `q:${position}`, text: `line ${sha}`, npcName: "Grunt", characters: 6, credits: 3 });

const DESIGN: Design = {
  id: "d1",
  lang: "enUS",
  slot: "orc-male-shady",
  version: 2,
  prompt: "p",
  previewText: "t",
  previews: [{ generatedVoiceId: "g", sha256: "f".repeat(64), measures: null }],
  chosenPreview: 0,
  voiceId: "v",
  voiceName: "design-orc-male-shady-v2",
  holderId: "u1",
  holderName: "Ann",
  voiceDeletedAt: null,
  sampleModel: "eleven_v4",
  analysisId: null,
  note: null,
  analysis: null,
  samples: [sample(0, "a"), sample(1, "b"), sample(2, "c")],
  sampledAt: "2026-11-25T00:00:00Z",
  reviews: [{ id: 1, status: "needs-work", note: "", bestPreview: 0, clips: { "sample:2": "off", "preview:0": "good" }, players: [], observations: [], createdBy: "u1", createdByName: "Ann", createdAt: "2026-11-26T00:00:00Z" }],
  isPublic: false,
  playersHearOlderLines: false,
  showings: [],
  feedbackSummary: null,
  createdBy: "u1",
  createdByName: "Ann",
  createdAt: "2026-11-26T00:00:00Z",
};

const context: Workbench = {
  lang: "enUS",
  viewer: { id: "u1", designs: true, admin: false, managesVoices: false },
  keys: { elevenlabs: true, gemini: true, anthropic: false },
  own: { modelId: "eleven_v4", voiceSettings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true }, rate: 0.5 },
  sampleSettings: {},
  setSampleSettings: () => {},
  live: {},
  drafts: {},
  setDraft: () => {},
  updateDesign: () => {},
  removeDesign: () => {},
  pointSlot: () => {},
  dropOffer: vi.fn(),
      fillSlot: () => {},
  remixSettings: { promptStrength: 0.5, guidanceScale: null, loudness: null, seed: 9 },
  setRemixSettings: () => {},
};

/** A verdict button: the sample lines' marks are named Good too. */
const verdict = (name: string) => within(screen.getByRole("textbox", { name: "Note" }).closest(".vd-review-form") as HTMLElement).getByRole("button", { name });

const card = (design: Design, over: Partial<Workbench> = {}, pointedVoiceId: string | null = null, direction = "") => (
  <WorkbenchContext.Provider value={{ ...context, ...over }}>
    <VersionCard design={design} slot={{ name: design.slot, sampleChars: 0, direction, reference: null, previewLines: {}, designs: [design], pointedVoiceId } as unknown as SlotView} newest />
  </WorkbenchContext.Provider>
);

test("drops the marks on lines that a re-sample replaced, and the preview marks nobody can see", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card(DESIGN));
  rerender(card({ ...DESIGN, samples: [sample(0, "d"), sample(1, "e"), sample(2, "f")], sampledAt: "2026-11-27T00:00:00Z" }));

  await userEvent.click(verdict("Good"));
  const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(body.clips).toEqual({});
});

test("saves the preview whose button is pressed, the recommended one marked out", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const measured = (ess: number) => ({ ess, decay: -20, level: -12 });
  const fresh: Design = {
    ...DESIGN,
    voiceId: null,
    voiceName: null,
    holderId: null,
    chosenPreview: null,
    reviews: [],
    samples: [],
    previews: [0, 1, 2].map((n) => ({ generatedVoiceId: `g${n}`, sha256: String(n).repeat(64), measures: measured([0.5, 0.02, 0.4][n]) })),
  };
  render(card(fresh));
  const saves = screen.getAllByRole("button", { name: "Save as voice" });
  expect(saves.map((button) => button.classList.contains("bs-btn-primary"))).toEqual([false, true, false]);

  await userEvent.click(saves[2]);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/voice`);
  expect(JSON.parse(String(init.body))).toEqual({ preview: 2 });
});

test("removes a verdict only after it is confirmed", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: { ...DESIGN, reviews: [] } }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Remove this verdict" }));
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Remove" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/reviews/1`);
  expect(init.method).toBe("DELETE");
});

test("lets the holder save another preview in place of the saved one", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const previews = [0, 1, 2].map((n) => ({ generatedVoiceId: `g${n}`, sha256: String(n).repeat(64), measures: null }));
  render(card({ ...DESIGN, previews, chosenPreview: 2 }));
  const saves = screen.getAllByRole("button", { name: "Save as voice" });
  expect(saves).toHaveLength(2);

  await userEvent.click(saves[1]);
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Replace" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/voice`);
  expect(JSON.parse(String(init.body))).toEqual({ preview: 1 });
});

test("offers no other preview to save while the voice is in someone else's account", () => {
  const previews = [0, 1].map((n) => ({ generatedVoiceId: `g${n}`, sha256: String(n).repeat(64), measures: null }));
  render(card({ ...DESIGN, previews, holderId: "u2", holderName: "Bo" }));
  expect(screen.queryByRole("button", { name: "Save as voice" })).toBeNull();
});

test("points the slot at the saved voice once confirmed, renaming nothing", async () => {
  const fetchMock = vi.fn(async () => Response.json({ voice: DESIGN.slot, voiceId: DESIGN.voiceId }, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const pointSlot = vi.fn();
  render(card(DESIGN, { pointSlot }));

  await userEvent.click(screen.getByRole("button", { name: "Make it the slot's voice" }));
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Make it the slot's voice" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/${DESIGN.slot}/adopt`);
  expect(JSON.parse(String(init.body))).toEqual({ voiceId: DESIGN.voiceId, silent: false });
  expect(pointSlot).toHaveBeenCalledWith(DESIGN.slot, DESIGN.voiceId);
});

test("lets a voice admin keep the old voice's lines current, and offers a member no such choice", async () => {
  const fetchMock = vi.fn(async () => Response.json({ voice: DESIGN.slot, voiceId: DESIGN.voiceId }, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const { unmount } = render(card(DESIGN));
  await userEvent.click(screen.getByRole("button", { name: "Make it the slot's voice" }));
  expect(screen.queryByRole("checkbox", { name: "Keep the lines in the old voice current" })).toBeNull();
  unmount();

  render(card(DESIGN, { viewer: { ...context.viewer, managesVoices: true } }));
  await userEvent.click(screen.getByRole("button", { name: "Make it the slot's voice" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Keep the lines in the old voice current" }));
  await userEvent.click(screen.getByRole("button", { name: "Make it the slot's voice" }));
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ voiceId: DESIGN.voiceId, silent: true });
});

test("says a voice the slot points at is its voice, and offers no delete that would silence it", () => {
  render(card(DESIGN, {}, DESIGN.voiceId));
  expect(screen.getByText("The slot's voice now")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Make it the slot's voice" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete from ElevenLabs" })).toBeNull();
});

test("leaves making a voice the slot's to the account that holds it", () => {
  render(card({ ...DESIGN, holderId: "u2", holderName: "Bo", reviews: [{ ...DESIGN.reviews[0], status: "good" }] }));
  expect(screen.queryByRole("button", { name: "Make it the slot's voice" })).toBeNull();
  expect(screen.getByText(/only they can make it the slot's voice/)).toBeTruthy();
});

test("offers to save another preview once the voice is deleted from ElevenLabs", () => {
  render(card({ ...DESIGN, voiceDeletedAt: "2026-11-26T00:00:00Z" }));
  expect(screen.getAllByRole("button", { name: "Save as voice" })).toHaveLength(DESIGN.previews.length);
});

test("gives a verdict in one press, with the note, and drops the marks of a verdict that was removed", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card(DESIGN));
  rerender(card({ ...DESIGN, reviews: [] }));

  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "sounds female");
  await userEvent.click(verdict("Needs work"));
  const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(body).toMatchObject({ status: "needs-work", note: "sounds female", clips: {} });
});

test("generates the next version from the review in one press: Gemini's prompt, then Voice Design", async () => {
  const revision = { heard: "too noble", prompt: "A colder voice.", preview_text: "y".repeat(120), archetype: "Queen" };
  const fetchMock = vi.fn(async (url: string) => Response.json(url.includes("/revise") ? { revision } : { design: { ...DESIGN, id: "d2", version: 3 }, retired: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Design from review" }));
  const [designUrl, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(designUrl).toMatch(/\/api\/voices\/design(\?|$)/);
  expect(JSON.parse(String(init.body))).toMatchObject({ slot: DESIGN.slot, prompt: "A colder voice.", previewText: "y".repeat(120), revisionHeard: "too noble", archetype: "Queen" });
});

test("rerolls the previews as the next version, from this version's own prompt and preview text", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: { ...DESIGN, id: "d2", version: 3 }, retired: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(card({ ...DESIGN, analysisId: "a1", analysis: { archetype: "Queen", revision_heard: "too noble" } }));

  await userEvent.click(screen.getByRole("button", { name: "Re-roll" }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/api\/voices\/design(\?|$)/);
  expect(JSON.parse(String(init.body))).toEqual({ slot: DESIGN.slot, prompt: "p", previewText: "t", analysisId: "a1", revisionHeard: null, archetype: "Queen" });
});

test("offers no reroll for a voice picked from the account, which has no prompt", () => {
  render(card({ ...DESIGN, prompt: "", previewText: "", previews: [], analysis: { picked: true } }));
  expect(screen.queryByRole("button", { name: "Re-roll" })).toBeNull();
});

test("loads only marks that still apply: none from before the lines were voiced again, none on lines that are gone", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const sent = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body)).clips;

  render(card(DESIGN));
  await userEvent.click(verdict("Good"));
  expect(sent()).toEqual({ "sample:2": "off" });
  cleanup();

  render(card({ ...DESIGN, sampledAt: "2026-11-27T00:00:00Z" }));
  await userEvent.click(verdict("Good"));
  expect(sent()).toEqual({});
  cleanup();

  render(card({ ...DESIGN, samples: [], sampledAt: null }));
  await userEvent.click(verdict("Good"));
  expect(sent()).toEqual({});
});

test("remixes the held voice from the review in one press: Gemini's changes, then Voice Remix with the page's settings", async () => {
  const revision = { heard: "too noble", prompt: "A colder voice.", preview_text: "y".repeat(120), archetype: "Queen", changes: "Make it colder. Keep the accent." };
  const fetchMock = vi.fn(async (url: string) => Response.json(url.includes("/revise") ? { revision } : { design: { ...DESIGN, id: "d2", version: 3 }, retired: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Remix from review" }));
  const [remixUrl, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(remixUrl).toContain(`/api/voices/design/${DESIGN.id}/remix`);
  expect(JSON.parse(String(init.body))).toEqual({
    changes: "Make it colder. Keep the accent.",
    prompt: "A colder voice.",
    previewText: "y".repeat(120),
    settings: { promptStrength: 0.5, guidanceScale: null, loudness: null, seed: 9 },
    revisionHeard: "too noble",
    archetype: "Queen",
  });
});

test("designs and remixes from the review in one press, and names each preview for the call that made it", async () => {
  const revision = { heard: "too noble", prompt: "A colder voice.", preview_text: "y".repeat(120), archetype: "Queen", changes: "Make it colder." };
  const fetchMock = vi.fn(async (url: string) => Response.json(url.includes("/revise") ? { revision } : { design: { ...DESIGN, id: "d2", version: 3 }, retired: [] }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Design and remix from review" }));
  const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/design-and-remix`);
  expect(JSON.parse(String(init.body))).toMatchObject({ changes: "Make it colder.", prompt: "A colder voice.", settings: context.remixSettings });
  cleanup();

  const previews = [0, 1, 2, 3].map((n) => ({ generatedVoiceId: `g${n}`, sha256: String(n).repeat(64), measures: null }));
  const reviews = [{ ...DESIGN.reviews[0], bestPreview: 3 }];
  render(card({ ...DESIGN, previews, reviews, analysis: { remix_of: 1, remix_from: 2, made_problem: "Voice Remix failed, so only Voice Design's previews were kept: down" } }));
  for (const name of ["Preview 1", "Preview 2", "Remix 1", "Remix 2"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  expect(screen.getByText(/best: Remix 2/)).toBeTruthy();
  // The card that was pressed is replaced by the new version's, so the failure is kept on the version.
  expect(screen.getByText(/Voice Remix failed/)).toBeTruthy();
});

test("offers remix only to the voice's holder, while the voice is in their account", () => {
  render(card({ ...DESIGN, holderId: "u2" }));
  expect(screen.queryByRole("button", { name: "Remix from review" })).toBeNull();
  cleanup();
  render(card({ ...DESIGN, voiceDeletedAt: "2026-11-26T00:00:00Z" }));
  expect(screen.queryByRole("button", { name: "Remix from review" })).toBeNull();
});

test("shows a sampled version to players, and still voices it again while they hear it", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: { ...DESIGN, isPublic: true } }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Show to players" }));
  const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/show`);

  rerender(card({ ...DESIGN, isPublic: true }));
  expect(screen.getByText("Players hear this")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Voice the lines again" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByText(/Players still hear the earlier lines/)).toBeNull();

  const earlier = { sha256: "e".repeat(64), text: "Old line.", npcName: "Grunt" };
  const round = { id: 3, createdAt: "2026-11-26T00:00:00Z", createdByName: "Ann", counts: { fits: 0, close: 0, off: 1, skip: 0 }, notes: [], samples: [earlier], linesChanged: true };
  rerender(card({ ...DESIGN, isPublic: true, playersHearOlderLines: true, showings: [round] }));
  expect(screen.getByText(/Players still hear the earlier lines/)).toBeTruthy();
  expect(screen.getByText("Lines players heard")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Line 1" })).toBeTruthy();
  // The verdict comes first: until the version is good, showing it again is not the next step.
  expect(screen.getByRole("button", { name: "Show again" }).classList.contains("bs-btn-primary")).toBe(false);
  const good = { ...DESIGN.reviews[0], id: 2, status: "good" as const };
  rerender(card({ ...DESIGN, isPublic: true, playersHearOlderLines: true, showings: [round], reviews: [...DESIGN.reviews, good] }));
  expect(screen.getByRole("button", { name: "Show again" }).classList.contains("bs-btn-primary")).toBe(true);
});

test("makes only the next step's button the gold one", () => {
  render(card(DESIGN));
  const gold = () => [...document.querySelectorAll(".bs-btn-primary")].map((button) => button.textContent);
  expect(gold()).toEqual(["Design from review"]);
  cleanup();
  const good = { ...DESIGN.reviews[0], status: "good" as const };
  render(card({ ...DESIGN, reviews: [good] }));
  expect(gold()).toEqual(["Show to players"]);
  cleanup();
  render(card({ ...DESIGN, reviews: [good], isPublic: true }));
  expect(gold()).toEqual(["Make it the slot's voice"]);
});

test("leads with the newest verdict and keeps the earlier ones behind a toggle", async () => {
  const older = { ...DESIGN.reviews[0], id: 1, status: "good" as const, note: "first take" };
  const newer = { ...DESIGN.reviews[0], id: 2, status: "needs-work" as const, note: "too noble" };
  render(card({ ...DESIGN, reviews: [older, newer] }));
  const notes = () => [...document.querySelectorAll(".vd-review-note")].map((note) => note.textContent);
  expect(notes()).toEqual(["too noble"]);
  await userEvent.click(screen.getByRole("button", { name: "Earlier verdicts (1)" }));
  expect(notes()).toEqual(["too noble", "first take"]);
});

test("lists players' votes per showing, and hides a note as spam", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const showing = {
    id: 7,
    createdAt: "2026-11-26T00:00:00Z",
    createdByName: "Ann",
    counts: { fits: 2, close: 1, off: 1, skip: 0 },
    samples: null,
    linesChanged: false,
    notes: [{ voter: "a:x", who: null, verdict: "off" as const, note: "too old", at: "2026-11-26T00:00:00Z" }],
  };
  render(card({ ...DESIGN, isPublic: true, showings: [showing] }));

  const counts = within(screen.getByRole("list", { name: "Votes in this round" }));
  expect(counts.getAllByRole("listitem").map((item) => [item.getAttribute("data-verdict"), item.textContent])).toEqual([
    ["fits", "Fits 2"],
    ["close", "Close 1"],
    ["off", "Doesn't fit 1"],
    ["skip", "Skipped 0"],
  ]);
  // Skips are no opinion: 2 of the 4 who answered say it fits.
  expect(screen.getByText("Fits 50%")).toBeTruthy();
  expect(screen.getByText("too old")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Hide the note from anonymous" }));
  // Asks first: hiding has no undo here.
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByText("Hide this note? Its vote still counts.")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Hide" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/feedback`);
  expect(init.method).toBe("DELETE");
  expect(JSON.parse(String(init.body))).toEqual({ showingId: 7, voter: "a:x" });
});

test("takes the tag off the version players heard before, once another is shown", async () => {
  const before = { ...DESIGN, id: "d0", version: 1, isPublic: true };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ design: { ...DESIGN, isPublic: true } })));
  const updateDesign = vi.fn();
  render(
    <WorkbenchContext.Provider value={{ ...context, updateDesign }}>
      <VersionCard design={DESIGN} slot={{ name: DESIGN.slot, sampleChars: 0, direction: "", reference: null, previewLines: {}, designs: [DESIGN, before] } as unknown as SlotView} newest />
    </WorkbenchContext.Provider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Show to players" }));
  expect(updateDesign).toHaveBeenCalledWith(expect.objectContaining({ id: "d0", isPublic: false }));
});

test("voices the same lines again in one press, and other lines from the button's menu", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));
  const sent = () => (fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit]);

  await userEvent.click(screen.getByRole("button", { name: "Voice the lines again" }));
  expect(sent()[0]).toContain("/api/voices/design/d1/samples");
  expect(JSON.parse(String(sent()[1].body))).toEqual({ lines: "same", direction: "" });

  await userEvent.click(screen.getByRole("button", { name: "More ways to voice" }));
  await userEvent.click(await screen.findByRole("button", { name: "Voice other lines" }));
  expect(JSON.parse(String(sent()[1].body))).toEqual({ lines: "other", direction: "" });
});

test("voices one line again, or another line in its place, and keeps the marks on the lines left as they were", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card(DESIGN));
  const sent = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body));

  // Each choice spends credits, so it sits behind the line's menu with its cost.
  await userEvent.click(screen.getByRole("button", { name: "Voice line 2 again" }));
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /^Voice this line again/ }).textContent).toMatch(/About \d+ credits/);
  await userEvent.click(screen.getByRole("button", { name: /^Voice this line again/ }));
  expect(sent()).toEqual({ lines: "same", position: 1, direction: "" });
  await userEvent.click(screen.getByRole("button", { name: "Voice line 1 again" }));
  await userEvent.click(screen.getByRole("button", { name: /^Voice another line here/ }));
  expect(sent()).toEqual({ lines: "other", position: 0, direction: "" });

  rerender(card({ ...DESIGN, samples: [sample(0, "d"), sample(1, "b"), sample(2, "c")], sampledAt: "2026-11-27T00:00:00Z" }));
  await userEvent.click(verdict("Good"));
  expect(sent().clips).toEqual({ "sample:2": "off" });
});

test("offers one line again only to the voice's holder", () => {
  render(card({ ...DESIGN, holderId: "u2" }));
  expect(screen.queryByRole("button", { name: "Voice line 1 again" })).toBeNull();
});

test("says a picked voice came from ElevenLabs, and offers remix but not delete for it", () => {
  render(card({ ...DESIGN, prompt: "", previewText: "", previews: [], chosenPreview: null, voiceName: "Grizzled Orc", analysis: { picked: true } }));
  expect(screen.getByText(/Picked from ElevenLabs: Grizzled Orc/)).toBeTruthy();
  expect(screen.queryByText("Prompt")).toBeNull();
  expect(screen.getByRole("button", { name: "Remix from review" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete from ElevenLabs" })).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Voice line \d again$/ })).toHaveLength(3);
});

test("voices the lines with a direction typed before pressing, as long as it stays typed", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));
  const sent = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body));

  await userEvent.type(screen.getByRole("textbox", { name: "Direction" }), "thick Scottish accent");
  await userEvent.click(screen.getByRole("button", { name: "Voice the lines again" }));
  expect(sent()).toEqual({ lines: "same", direction: "thick Scottish accent" });

  await userEvent.click(screen.getByRole("button", { name: "Voice the lines again" }));
  expect(sent()).toEqual({ lines: "same", direction: "thick Scottish accent" });
});

test("starts the direction from the slot's accent, and voices the lines clean once it is cleared", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN, {}, null, "Scottish accent"));
  const sent = () => JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body));
  const field = screen.getByRole("textbox", { name: "Direction" });
  expect((field as HTMLInputElement).value).toBe("Scottish accent");

  await userEvent.click(screen.getByRole("button", { name: "Voice the lines again" }));
  expect(sent()).toEqual({ lines: "same", direction: "Scottish accent" });

  await userEvent.clear(field);
  await userEvent.click(screen.getByRole("button", { name: "Voice the lines again" }));
  expect(sent()).toEqual({ lines: "same", direction: "" });
});

test("asks Gemini and Claude what differs, side by side, and adds both findings at once as observations with their opposites as the wish", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.by === "gemini") {
      return Response.json({
        difference: {
          by: "gemini",
          summary: "The Scottish accent fades after the first words.",
          note: "scottish accent fades after the first words",
          wish: "keep the scottish accent strong throughout",
          aspects: [{ aspect: "Accent", live: "broad Scots", new: "faint Scots", matters: "high" }],
          fixes: ["Add 'thick Scottish accent throughout'."],
        },
      });
    }
    if (body.by === "claude") {
      return Response.json({
        difference: {
          by: "claude",
          summary: "F0 136 vs 89 Hz in the reference.",
          note: "higher and thinner than the live take",
          wish: "lower and fuller",
          aspects: [{ aspect: "Pitch", live: "110 Hz", new: "136 Hz", reference: "89 Hz" }],
          fixes: ["Add 'deep chest voice'.", "Remove 'bellow'."],
          image: "iVBORw0KGgo=",
        },
      });
    }
    return Response.json({ design: DESIGN });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    card(DESIGN, { keys: { ...context.keys, anthropic: true }, live: { "q:1": { src: "/live/1.mp3", original: null } } }),
  );
  expect(screen.getAllByRole("button", { name: "What's different?" })).toHaveLength(1);

  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  const asked = fetchMock.mock.calls.map(([url, init]) => [url.replace(/\?.*/, ""), JSON.parse(String(init.body))]);
  expect(asked).toEqual([
    ["/api/voices/design/d1/difference", { position: 1, by: "gemini" }],
    ["/api/voices/design/d1/difference", { position: 1, by: "claude" }],
  ]);
  const gemini = await screen.findByRole("region", { name: "Gemini heard" });
  const claude = await screen.findByRole("region", { name: "Claude read" });
  expect(within(gemini).getByText("The Scottish accent fades after the first words.")).toBeTruthy();
  expect(within(gemini).getByText(/faint Scots/)).toBeTruthy();
  expect(within(gemini).getByText("Matters a lot")).toBeTruthy();
  const reference = within(claude).getByText("Reference");
  expect(reference.tagName).toBe("DT");
  expect(reference.nextElementSibling?.textContent).toBe("89 Hz");
  expect(within(claude).getByText("Add 'deep chest voice'.")).toBeTruthy();
  expect((within(claude).getByRole("img") as HTMLImageElement).src).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(screen.getByRole("button", { name: "What's different?" }).compareDocumentPosition(gemini) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const note = screen.getByRole("textbox", { name: "Note" }) as HTMLInputElement;
  await userEvent.type(note, "too young");
  expect(within(gemini).getByText("Add 'thick Scottish accent throughout'.")).toBeTruthy();
  // One button for both judges, so neither finding is left behind.
  expect(screen.getAllByRole("button", { name: "Add to review" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
  // The observation never lands in the note: only its opposite does, for the reviewer to edit.
  expect(note.value).toBe("too young; keep the scottish accent strong throughout; lower and fuller");
  // Pressed again, nothing new: the wishes are not repeated.
  await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
  expect(note.value).toBe("too young; keep the scottish accent strong throughout; lower and fuller");
  const observations = screen.getByRole("list", { name: "Observations" });
  expect(within(observations).getByText("scottish accent fades after the first words")).toBeTruthy();
  expect(within(observations).getByText("Claude, v2 vs live")).toBeTruthy();
  // Each judge's prompt changes come along ticked; one the reviewer disagrees with is left out.
  const [geminiFixes, fixes] = within(observations).getAllByRole("list", { name: "Prompt changes you want" });
  expect(within(geminiFixes).getByRole("checkbox", { name: "Add 'thick Scottish accent throughout'." }).getAttribute("aria-checked")).toBe("true");
  expect(within(fixes).getByRole("checkbox", { name: "Add 'deep chest voice'." }).getAttribute("aria-checked")).toBe("true");
  await userEvent.click(within(fixes).getByRole("checkbox", { name: "Remove 'bellow'." }));

  await userEvent.click(verdict("Needs work"));
  const [, init] = fetchMock.mock.calls.at(-1)!;
  expect(JSON.parse(String(init.body))).toMatchObject({
    status: "needs-work",
    note: "too young; keep the scottish accent strong throughout; lower and fuller",
    observations: [
      { by: "gemini", note: "scottish accent fades after the first words", fixes: ["Add 'thick Scottish accent throughout'."], adopted: true },
      { by: "claude", note: "higher and thinner than the live take", fixes: ["Add 'deep chest voice'."], adopted: true },
    ],
  });
});

test("shows a judge still working beside the one that answered, then its error", async () => {
  let geminiFails: (response: Response) => void = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) =>
      JSON.parse(String(init.body)).by === "gemini"
        ? new Promise<Response>((resolve) => (geminiFails = resolve))
        : Response.json({ difference: { by: "claude", summary: "Higher.", note: "higher", wish: "lower", aspects: [], fixes: [] } }),
    ),
  );
  render(card(DESIGN, { keys: { ...context.keys, anthropic: true }, live: { "q:1": { src: "/live/1.mp3", original: null } } }));

  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(within(await screen.findByRole("region", { name: "Claude read" })).getByText("Higher.")).toBeTruthy();
  const gemini = screen.getByRole("region", { name: "Gemini heard" });
  expect(within(gemini).getByText("Waiting for the answer")).toBeTruthy();
  // Offered only once both are done, so adding never leaves the slow one's finding behind.
  expect(screen.queryByRole("button", { name: "Add to review" })).toBeNull();

  geminiFails(new Response(" " + JSON.stringify({ error: "Gemini failed (503): overloaded" })));
  expect(await within(gemini).findByText(/Gemini failed \(503\): overloaded/)).toBeTruthy();
  expect(within(gemini).queryByText("Waiting for the answer")).toBeNull();
  expect(screen.getByRole("button", { name: "Add to review" })).toBeTruthy();
});

test("gives the verdict while a judge is still answering What's different, and shows the answer when it comes", async () => {
  let answer: (response: Response) => void = () => {};
  const reviewed = { ...DESIGN, reviews: [...DESIGN.reviews, { ...DESIGN.reviews[0], id: 2, status: "good" as const }] };
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "gemini" ? new Promise<Response>((resolve) => (answer = resolve)) : Response.json({ design: reviewed }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const view = (design: Design) => card(design, { live: { "q:1": { src: "/live/1.mp3", original: null } } });
  const { rerender } = render(view(DESIGN));
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(await screen.findByText("Waiting for the answer")).toBeTruthy();

  await userEvent.click(verdict("Good"));
  expect(JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body))).toMatchObject({ status: "good" });
  rerender(view(reviewed));
  answer(Response.json({ difference: { by: "gemini", summary: "Faster.", note: "faster than the live take", wish: "slower", aspects: [], fixes: [] } }));
  expect(await screen.findByText("Faster.")).toBeTruthy();
});

test("keeps a late answer off a line voiced again while the judges were listening to the old take", async () => {
  let answer: (response: Response) => void = () => {};
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "gemini" ? new Promise<Response>((resolve) => (answer = resolve)) : Response.json({ design: DESIGN }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const view = (design: Design) => card(design, { live: { "q:1": { src: "/live/1.mp3", original: null } } });
  const { rerender } = render(view(DESIGN));
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  rerender(view({ ...DESIGN, samples: [sample(0, "a"), sample(1, "e"), sample(2, "c")] }));
  answer(Response.json({ difference: { by: "gemini", summary: "Faster.", note: "faster than the live take", wish: "slower", aspects: [] } }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "What's different?" }).hasAttribute("disabled")).toBe(false));
  expect(screen.queryByRole("region", { name: "Gemini heard" })).toBeNull();
});

test("asks what differs between the reference clip and this version's take of its words, and keeps the finding as one against the clip", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "gemini"
      ? Response.json({ difference: { by: "gemini", summary: "Lighter.", note: "lighter than the game reference", wish: "heavier", aspects: [{ aspect: "Body", live: "huge", new: "light" }], fixes: [] } })
      : Response.json({ design: DESIGN }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const voiced = { ...DESIGN, referenceSample: { sha256: "r".repeat(64), text: "Walk with the Earth Mother.", characters: 27, credits: 27, voicedAt: "2026-11-27T00:00:00Z" } };
  const view = (design: Design) => (
    <WorkbenchContext.Provider value={context}>
      <VersionCard
        design={design}
        slot={{ name: design.slot, sampleChars: 0, direction: "", reference: "/ref.mp3", referenceText: "Walk with the Earth Mother.", previewLines: {}, designs: [design] } as unknown as SlotView}
        newest
      />
    </WorkbenchContext.Provider>
  );
  const { rerender } = render(view(DESIGN));
  // Nothing to compare until the version has said the clip's words.
  expect(screen.queryByRole("button", { name: "What's different?" })).toBeNull();

  rerender(view(voiced));
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(fetchMock.mock.calls.map(([url, init]) => [url.replace(/\?.*/, ""), JSON.parse(String(init.body))])).toEqual([
    ["/api/voices/design/d1/difference", { reference: true, by: "gemini" }],
  ]);
  const gemini = await screen.findByRole("region", { name: "Gemini heard" });
  // The finding names the clip as the side it compares with.
  expect(within(gemini).getByText("Reference clip", { selector: "dt" }).nextElementSibling?.textContent).toBe("huge");
  await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
  expect(within(screen.getByRole("list", { name: "Observations" })).getByText("Gemini, v2 vs reference clip")).toBeTruthy();

  await userEvent.click(verdict("Needs work"));
  expect(JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body)).observations).toEqual([
    { by: "gemini", note: "lighter than the game reference", against: "reference" },
  ]);

  // Voiced again, the answer and the observation describe a take that is gone.
  rerender(view({ ...voiced, referenceSample: { ...voiced.referenceSample, sha256: "s".repeat(64) } }));
  expect(screen.queryByRole("region", { name: "Gemini heard" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Observations" })).toBeNull();
});

test("does not take an observation without a kept fix as the reason for Needs work", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ difference: { by: "gemini", summary: "Lighter.", note: "lighter than the game reference", wish: "heavier", aspects: [], fixes: [] } }),
    ),
  );
  const voiced = { ...DESIGN, referenceSample: { sha256: "r".repeat(64), text: "Walk with the Earth Mother.", characters: 27, credits: 27, voicedAt: "2026-11-27T00:00:00Z" } };
  render(
    <WorkbenchContext.Provider value={context}>
      <VersionCard
        design={voiced}
        slot={{ name: voiced.slot, sampleChars: 0, direction: "", reference: "/ref.mp3", referenceText: "Walk with the Earth Mother.", previewLines: {}, designs: [voiced] } as unknown as SlotView}
        newest
      />
    </WorkbenchContext.Provider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  await screen.findByRole("region", { name: "Gemini heard" });
  await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
  // Adding fills the note with the wish; without it the observation only says how the take sounds.
  await userEvent.clear(screen.getByRole("textbox", { name: "Note" }));
  expect(within(screen.getByRole("list", { name: "Observations" })).getByText("lighter than the game reference")).toBeTruthy();
  expect((verdict("Needs work") as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Needs work takes a note, or a ticked theme or player note.")).toBeTruthy();
});

test("drops the observations added to a review when the lines are voiced again", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "gemini"
      ? Response.json({ difference: { by: "gemini", summary: "Faster.", note: "faster than the live take", wish: "slower", aspects: [], fixes: [] } })
      : Response.json({ design: DESIGN }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const view = (design: Design) => (
    card(design, { live: { "q:1": { src: "/live/1.mp3", original: null } } })
  );
  const { rerender } = render(view(DESIGN));
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  await userEvent.click(await screen.findByRole("button", { name: "Add to review" }));
  expect(screen.getByRole("list", { name: "Observations" })).toBeTruthy();

  rerender(view({ ...DESIGN, samples: [sample(0, "d"), sample(1, "e"), sample(2, "f")] }));
  expect(screen.queryByRole("list", { name: "Observations" })).toBeNull();
});

test("drops the observations when only one line is voiced again: they name no line", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "gemini"
      ? Response.json({ difference: { by: "gemini", summary: "Faster.", note: "faster than the live take", wish: "slower", aspects: [], fixes: [] } })
      : Response.json({ design: DESIGN }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const view = (design: Design) => card(design, { live: { "q:1": { src: "/live/1.mp3", original: null } } });
  const { rerender } = render(view(DESIGN));
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  await userEvent.click(await screen.findByRole("button", { name: "Add to review" }));
  rerender(view({ ...DESIGN, samples: [sample(0, "a"), sample(1, "e"), sample(2, "c")] }));
  expect(screen.queryByRole("list", { name: "Observations" })).toBeNull();
});

test("keeps a verdict's marks on the lines voiced before it, after one line is voiced again and the page reloads", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const at = (s: ReturnType<typeof sample>, voicedAt: string) => ({ ...s, voicedAt });
  render(card({ ...DESIGN, samples: [at(sample(0, "a"), "2026-11-25T00:00:00Z"), at(sample(1, "b"), "2026-11-25T00:00:00Z"), at(sample(2, "d"), "2026-11-27T00:00:00Z")], sampledAt: "2026-11-27T00:00:00Z", reviews: [{ ...DESIGN.reviews[0], clips: { "sample:0": "good", "sample:2": "off" } }] }));
  await userEvent.click(verdict("Good"));
  expect(JSON.parse(String((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body)).clips).toEqual({ "sample:0": "good" });
});

test("goes back from a picked version, but not once players were shown it", () => {
  const older = { ...DESIGN, id: "d0", version: 1 };
  const picked = { ...DESIGN, previews: [], chosenPreview: null, analysis: { picked: true } };
  const withSlot = (design: Design) => (
    <WorkbenchContext.Provider value={context}>
      <VersionCard design={design} slot={{ name: design.slot, sampleChars: 0, direction: "", reference: null, previewLines: {}, designs: [design, older] } as unknown as SlotView} newest />
    </WorkbenchContext.Provider>
  );
  render(withSlot(picked));
  expect(screen.getByRole("button", { name: "Delete and go back to v1" })).toBeTruthy();
  cleanup();
  render(withSlot({ ...picked, showings: [{ id: 1, createdAt: "2026-11-27T00:00:00Z", createdByName: "Ann", counts: { fits: 0, close: 0, off: 0, skip: 0 }, notes: [], samples: null, linesChanged: false }] }));
  expect(screen.queryByRole("button", { name: "Delete and go back to v1" })).toBeNull();
});

test("shows one judge's failure beside the other's answer, and asks only the judges the viewer has a key for", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    JSON.parse(String(init.body)).by === "claude"
      ? Response.json({ error: "Claude reads a picture and measurements of the takes, and the site could not make either" }, { status: 503 })
      : Response.json({ difference: { by: "gemini", summary: "Faster.", note: "faster", wish: "slower", aspects: [], fixes: [] } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(
    card(DESIGN, { keys: { ...context.keys, anthropic: true }, live: { "q:1": { src: "/live/1.mp3", original: null } } }),
  );
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(await screen.findByText("Faster.")).toBeTruthy();
  expect(within(await screen.findByRole("region", { name: "Claude read" })).getByRole("alert").textContent).toMatch(/^Claude: .*could not make either/);

  fetchMock.mockClear();
  rerender(
    card(DESIGN, { keys: { ...context.keys, gemini: false, anthropic: true }, live: { "q:1": { src: "/live/1.mp3", original: null } } }),
  );
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)).by)).toEqual(["claude"]);
});

test("labels a verdict's observations apart from the reviewer's note", () => {
  const reviewed = {
    ...DESIGN,
    reviews: [
      {
        ...DESIGN.reviews[0],
        note: "faster, more assertive",
        observations: [
          { by: "gemini" as const, note: "slower pace and breathier texture" },
          { by: "claude" as const, note: "higher than the live take", fixes: ["Add 'low alto'."], adopted: true },
        ],
      },
    ],
  };
  render(card(reviewed));
  const observations = screen.getByRole("list", { name: "Observations" });
  expect(within(observations).getByText("Gemini, v2 vs live")).toBeTruthy();
  expect(within(observations).getByText("slower pace and breathier texture")).toBeTruthy();
  const fixes = within(observations).getByRole("list", { name: "Prompt changes you want" });
  expect(within(fixes).getByText("Add 'low alto'.")).toBeTruthy();
  expect(within(fixes).queryByRole("checkbox")).toBeNull();
  expect(screen.getByText("faster, more assertive").closest("ul")).toBeNull();
});

test("goes back to the version before, after asking, when none of the previews is worth saving", async () => {
  const fetchMock = vi.fn(async () => Response.json({ deleted: "d1" }));
  vi.stubGlobal("fetch", fetchMock);
  const removeDesign = vi.fn();
  const unsaved = { ...DESIGN, voiceId: null, voiceName: null, holderId: null, chosenPreview: null, samples: [], sampledAt: null };
  const older = { ...DESIGN, id: "d0", version: 1 };
  render(
    <WorkbenchContext.Provider value={{ ...context, removeDesign }}>
      <VersionCard design={unsaved} slot={{ name: DESIGN.slot, sampleChars: 0, direction: "", reference: null, previewLines: {}, designs: [unsaved, older] } as unknown as SlotView} newest />
    </WorkbenchContext.Provider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Delete and go back to v1" }));
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Delete v2" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain("/api/voices/design/d1");
  expect(init.method).toBe("DELETE");
  expect(removeDesign).toHaveBeenCalledWith(unsaved);
});

test("offers no way back once a preview is saved, or with no version before", () => {
  render(card(DESIGN));
  expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
  cleanup();
  const unsaved = { ...DESIGN, voiceId: null, voiceName: null, holderId: null, chosenPreview: null, samples: [] };
  render(
    <WorkbenchContext.Provider value={context}>
      <VersionCard design={unsaved} slot={{ name: DESIGN.slot, sampleChars: 0, direction: "", reference: null, previewLines: {}, designs: [unsaved] } as unknown as SlotView} newest />
    </WorkbenchContext.Provider>,
  );
  expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
});

test("sends the player notes ticked with the verdict, and lists them under it", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const showing = {
    id: 7,
    createdAt: "2026-11-26T00:00:00Z",
    createdByName: "Ann",
    counts: { fits: 0, close: 1, off: 1, skip: 0 },
    samples: null,
    linesChanged: false,
    notes: [
      { voter: "a:x", who: null, verdict: "off" as const, note: "too soft", at: "2026-11-26T00:00:00Z" },
      { voter: "u:y", who: "Bo", verdict: "close" as const, note: "slower", at: "2026-11-26T00:00:00Z" },
    ],
  };
  const { rerender } = render(card({ ...DESIGN, isPublic: true, showings: [showing] }));

  await userEvent.click(screen.getAllByRole("checkbox", { name: /^Use the note from .* for the next version$/ })[0]);
  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "too soft");
  await userEvent.click(verdict("Needs work"));
  expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).players).toEqual([{ showingId: 7, voter: "a:x" }]);

  const reviewed = { ...DESIGN.reviews[0], id: 2, players: [{ verdict: "off" as const, note: "too soft" }] };
  rerender(card({ ...DESIGN, isPublic: true, showings: [showing], reviews: [reviewed] }));
  expect(within(screen.getByRole("list", { name: "Verdicts" })).getByText("too soft")).toBeTruthy();
});

test("leaves out a ticked note that was hidden since", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const note = (voter: string, text: string) => ({ voter, who: null, verdict: "off" as const, note: text, at: "2026-11-26T00:00:00Z" });
  const showing = (notes: ReturnType<typeof note>[]) => ({ id: 7, createdAt: "2026-11-26T00:00:00Z", createdByName: "Ann", counts: { fits: 0, close: 0, off: 2, skip: 0 }, notes, samples: null, linesChanged: false });
  const { rerender } = render(card({ ...DESIGN, isPublic: true, showings: [showing([note("a:x", "spam"), note("a:y", "too soft")])] }));
  for (const box of screen.getAllByRole("checkbox", { name: /^Use the note from .* for the next version$/ })) await userEvent.click(box);

  rerender(card({ ...DESIGN, isPublic: true, showings: [showing([note("a:y", "too soft")])] }));
  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "too soft");
  await userEvent.click(verdict("Needs work"));
  expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).players).toEqual([{ showingId: 7, voter: "a:y" }]);
});

test("says which step failed and what the proxy answered when a call dies without the route's own error", async () => {
  const revision = { heard: "too noble", prompt: "A colder voice.", preview_text: "y".repeat(120), archetype: "Queen" };
  const gateway = "<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>";
  const fetchMock = vi.fn(async (url: string) =>
    url.includes("/revise") ? Response.json({ revision }) : new Response(gateway, { status: 502, statusText: "Bad Gateway", headers: { "Content-Type": "text/html" } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(card(DESIGN));

  await userEvent.click(screen.getByRole("button", { name: "Design from review" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Voice Design");
  expect(alert.textContent).toContain("502 Bad Gateway");
  expect(alert.textContent).toContain("POST /api/voices/design");
  expect(alert.textContent).toContain("nginx");
});

test("sets this voice's own sample settings over the voicer's, and goes back to the voicer's", async () => {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/models")) return Response.json({ models: [{ id: "eleven_v4", name: "Eleven v4" }, { id: "eleven_v3", name: "Eleven v3" }] });
    if (init.method === "PUT") return Response.json({ settings: { ...JSON.parse(String(init.body)), rate: 1 } });
    return Response.json({ settings: null });
  });
  vi.stubGlobal("fetch", fetchMock);
  const setSampleSettings = vi.fn();
  const { rerender } = render(card(DESIGN, { setSampleSettings }));

  await userEvent.click(screen.getByRole("button", { name: /^(Voice|Own) settings$/ }));
  const dialog = await screen.findByRole("dialog");
  // Opened on the voicer's own settings, which can be pinned as they are.
  const save = within(dialog).getByRole("button", { name: "Save for this voice" }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  expect(within(dialog).queryByRole("button", { name: "Use my settings" })).toBeNull();
  await within(dialog).findByRole("option", { name: "Eleven v3" });
  await userEvent.selectOptions(within(dialog).getByLabelText("Model"), "eleven_v3");
  await userEvent.click(save);

  const put = fetchMock.mock.calls.find(([, init]) => init.method === "PUT")!;
  expect(put[0]).toContain(`/api/voices/design/settings/${DESIGN.slot}`);
  expect(JSON.parse(String(put[1].body))).toEqual({ modelId: "eleven_v3", voiceSettings: context.own.voiceSettings });
  expect(setSampleSettings).toHaveBeenCalledWith(DESIGN.slot, { modelId: "eleven_v3", voiceSettings: context.own.voiceSettings, rate: 1 });

  // With the slot's own settings, voicing the lines costs and names its model, and it can go back.
  rerender(card(DESIGN, { setSampleSettings, sampleSettings: { [DESIGN.slot]: { modelId: "eleven_v3", voiceSettings: context.own.voiceSettings, rate: 1 } } }));
  expect(screen.getByText(/with eleven_v3, this voice.s own settings/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: /^(Voice|Own) settings$/ }));
  const saved = await screen.findByRole("dialog");
  // Set, saving again means changing something first.
  expect((within(saved).getByRole("button", { name: "Save for this voice" }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(within(saved).getByRole("button", { name: "Use my settings" }));
  expect(fetchMock.mock.calls.at(-1)![1].method).toBe("DELETE");
  expect(setSampleSettings).toHaveBeenLastCalledWith(DESIGN.slot, null);
});

test("asks for the models again after a failed ask, rather than offering none until a reload", async () => {
  let calls = 0;
  const fetchMock = vi.fn(async (url: string) => {
    if (!url.includes("/models")) return Response.json({});
    calls += 1;
    return calls === 1 ? Response.json({ error: "ElevenLabs is down" }, { status: 500 }) : Response.json({ models: [{ id: "eleven_turbo", name: "Eleven Turbo" }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  // Another language than the other tests', so the shared ask starts afresh.
  render(card(DESIGN, { lang: "frFR" }));

  await userEvent.click(screen.getByRole("button", { name: /^(Voice|Own) settings$/ }));
  await screen.findByRole("dialog");
  await vi.waitFor(() => expect(calls).toBe(1));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: /^(Voice|Own) settings$/ }));
  expect(await within(await screen.findByRole("dialog")).findByRole("option", { name: "Eleven Turbo" })).toBeTruthy();
  expect(calls).toBe(2);
});

test("tells someone who is not the voice's holder that the holder's own settings voice it", async () => {
  render(card({ ...DESIGN, holderId: "someone-else" }));
  const button = screen.getByRole("button", { name: /^(Voice|Own) settings$/ });
  expect(button.getAttribute("title")).toMatch(/holder voices them with their own settings/);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ models: [] })));
  await userEvent.click(button);
  expect(within(await screen.findByRole("dialog")).getByText(/voiced by this voice's holder/)).toBeTruthy();
});

const notesRound = (count: number) => ({
  id: 7,
  createdAt: "2026-11-26T00:00:00Z",
  createdByName: "Ann",
  counts: { fits: 0, close: 0, off: count, skip: 0 },
  samples: null,
  linesChanged: false,
  // Newest first, as the store reads them.
  notes: Array.from({ length: count }, (_, i) => ({ voter: `a:${i}`, who: null, verdict: "off" as const, note: `note ${i}`, at: `2026-11-27T0${9 - i}:00:00Z` })),
});

test("shows a round's newest three notes until Show all is pressed", async () => {
  render(card({ ...DESIGN, isPublic: true, showings: [notesRound(5)] }));
  expect(screen.getAllByText(/^note \d$/).map((el) => el.textContent)).toEqual(["note 0", "note 1", "note 2"]);

  await userEvent.click(screen.getByRole("button", { name: "Show all 5 notes" }));
  expect(screen.getAllByText(/^note \d$/)).toHaveLength(5);
  await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
  expect(screen.getAllByText(/^note \d$/)).toHaveLength(3);
});

test("offers no Show all for a round of three notes or fewer", () => {
  render(card({ ...DESIGN, isPublic: true, showings: [notesRound(3)] }));
  expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
});

test("summarises on the viewer's Anthropic key, and asks for one without it", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card({ ...DESIGN, isPublic: true, showings: [notesRound(2)] }));
  const without = screen.getByRole("button", { name: "Summarise" });
  expect((without as HTMLButtonElement).disabled).toBe(true);
  expect(without.getAttribute("data-tip")).toBe("Add an Anthropic key on your profile to summarise.");

  rerender(card({ ...DESIGN, isPublic: true, showings: [notesRound(2)] }, { keys: { ...context.keys, anthropic: true } }));
  await userEvent.click(screen.getByRole("button", { name: "Summarise" }));
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toContain(`/api/voices/design/${DESIGN.id}/feedback/summary`);
  expect(init.method).toBe("POST");
});

test("rates each theme and marks every note: its theme, left out, or not summarised", async () => {
  const round = notesRound(4);
  const summary = {
    categories: [
      { name: "too human", summary: "Two players want it less human.", usefulness: "high" as const, why: "Shared and concrete.", notes: ["7|a:1", "7|a:2"] },
      { name: "dislike", summary: "One player dislikes it.", usefulness: "low" as const, why: "No direction.", notes: ["7|a:3"] },
    ],
    // a:0 was left after the summary; a:3 was read before its text changed.
    read: { "7|a:1": "note 1", "7|a:2": "note 2", "7|a:3": "earlier words", "7|a:9": "note 9" },
    createdByName: "Ann",
    createdAt: "2026-11-27T08:30:00Z",
  };
  // a:1 changed only its verdict since: still summarised.
  const notes = round.notes.map((note) => (note.voter === "a:1" ? { ...note, verdict: "close" as const, at: "2026-11-27T09:30:00Z" } : note));
  // a:9 was read and left out.
  const left = { voter: "a:9", who: null, verdict: "off" as const, note: "note 9", at: "2026-11-27T01:00:00Z" };
  render(card({ ...DESIGN, isPublic: true, showings: [{ ...round, notes: [...notes, left] }], feedbackSummary: summary }));

  const themes = within(screen.getByRole("region", { name: "Summary of players' notes" }));
  expect(themes.getByText("Useful").getAttribute("data-tip")).toBe("Shared and concrete.");
  expect(themes.getByText("Two players want it less human.")).toBeTruthy();
  expect(themes.getByText("Not useful")).toBeTruthy();
  expect(themes.getByText("Notes not in the summary: 2", { exact: false })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Show all 5 notes" }));
  const tagOf = (text: string) => screen.getByText(text).closest("li")!.querySelector("[data-useful], [data-placement]")!.textContent;
  expect(["note 0", "note 1", "note 2", "note 3", "note 9"].map(tagOf)).toEqual(["Not summarised", "too human", "too human", "Not summarised", "Left out"]);
});

test("counts only the notes still shown under a theme, once one is hidden", () => {
  const round = notesRound(2);
  const summary = {
    categories: [{ name: "too human", summary: "s", usefulness: "high" as const, why: "w", notes: ["7|a:0", "7|a:1", "7|a:gone"] }],
    read: { "7|a:0": "note 0", "7|a:1": "note 1", "7|a:gone": "spam" },
    createdByName: "Ann",
    createdAt: "2026-11-27T10:00:00Z",
  };
  render(card({ ...DESIGN, isPublic: true, showings: [round], feedbackSummary: summary }));
  expect(within(screen.getByRole("region", { name: "Summary of players' notes" })).getByText("Notes: 2")).toBeTruthy();
});

test("sends the summary's ticked themes with the verdict and shows them under it", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const summary = {
    categories: [
      { name: "too raspy", summary: "Two players want less rasp.", usefulness: "high" as const, why: "w", notes: ["7|a:0", "7|a:1"] },
      { name: "deeper", summary: "One wants it deeper.", usefulness: "high" as const, why: "w", notes: [] },
      { name: "dislike", summary: "One dislikes it.", usefulness: "low" as const, why: "w", notes: [] },
    ],
    read: { "7|a:0": "note 0", "7|a:1": "note 1" },
    createdByName: "Ann",
    createdAt: "2026-11-27T10:00:00Z",
  };
  const { rerender } = render(card({ ...DESIGN, isPublic: true, showings: [notesRound(2)], feedbackSummary: summary }));

  await userEvent.click(screen.getByRole("button", { name: "Use the useful themes" }));
  expect(screen.getByRole("checkbox", { name: "Use the theme too raspy for the next version" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("checkbox", { name: "Use the theme dislike for the next version" }).getAttribute("aria-checked")).toBe("false");
  await userEvent.click(screen.getByRole("checkbox", { name: "Use the theme deeper for the next version" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "less rasp");
  expect(screen.getByText("themes 1", { exact: false })).toBeTruthy();
  await userEvent.click(verdict("Needs work"));
  expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).themes).toEqual({ summary: "2026-11-27T10:00:00Z", indexes: [0] });

  const reviewed = { ...DESIGN.reviews[0], id: 2, players: [{ theme: "too raspy", note: "Two players want less rasp." }] };
  rerender(card({ ...DESIGN, isPublic: true, showings: [notesRound(2)], feedbackSummary: summary, reviews: [reviewed] }));
  const verdicts = within(screen.getByRole("list", { name: "Verdicts" }));
  expect(verdicts.getByText("too raspy")).toBeTruthy();
  expect(verdicts.getByText("Two players want less rasp.", { exact: false })).toBeTruthy();
});

test("shows why a theme is useful without ticking it", async () => {
  const summary = {
    categories: [{ name: "too raspy", summary: "Two players want less rasp.", usefulness: "high" as const, why: "Names what to change", notes: [] }],
    read: {},
    createdByName: "Ann",
    createdAt: "2026-11-27T10:00:00Z",
  };
  render(card({ ...DESIGN, isPublic: true, showings: [notesRound(1)], feedbackSummary: summary }));
  await userEvent.click(within(screen.getByRole("region", { name: "Summary of players' notes" })).getByText("Useful"));
  expect(screen.getByRole("checkbox", { name: "Use the theme too raspy for the next version" }).getAttribute("aria-checked")).toBe("false");
});

test("forgets a ticked theme once the summary is made again, even under the same name", async () => {
  const fetchMock = vi.fn(async () => Response.json({ design: DESIGN }));
  vi.stubGlobal("fetch", fetchMock);
  const summary = (createdAt: string, text: string) => ({
    categories: [{ name: "accent", summary: text, usefulness: "high" as const, why: "w", notes: ["7|a:0"] }],
    read: { "7|a:0": "note 0" },
    createdByName: "Ann",
    createdAt,
  });
  const { rerender } = render(card({ ...DESIGN, isPublic: true, showings: [notesRound(1)], feedbackSummary: summary("2026-11-27T10:00:00Z", "Three want an accent.") }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Use the theme accent for the next version" }));

  rerender(card({ ...DESIGN, isPublic: true, showings: [notesRound(1)], feedbackSummary: summary("2026-11-28T10:00:00Z", "Two want no accent.") }));
  expect(screen.getByRole("checkbox", { name: "Use the theme accent for the next version" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByText("themes 1", { exact: false })).toBeNull();
  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "accent");
  await userEvent.click(verdict("Needs work"));
  expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).themes.indexes).toEqual([]);
});

test("keeps a ticked note in view when its round is folded", async () => {
  render(card({ ...DESIGN, isPublic: true, showings: [notesRound(5)] }));
  await userEvent.click(screen.getByRole("button", { name: "Show all 5 notes" }));
  await userEvent.click(within(screen.getByText("note 4").closest("li")!).getByRole("checkbox"));
  await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
  expect(screen.getAllByText(/^note \d$/).map((el) => el.textContent)).toEqual(["note 0", "note 1", "note 2", "note 4"]);
});

test("offers only the voice settings the chosen model takes, as sliders", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ models: [{ id: "eleven_v4", name: "Eleven v4" }, { id: "eleven_v3", name: "Eleven v3" }] })));
  render(card(DESIGN, { lang: "deDE" }));
  await userEvent.click(screen.getByRole("button", { name: /^(Voice|Own) settings$/ }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("option", { name: "Eleven v3" });

  // v4 takes stability and similarity alone.
  const names = () => within(dialog).queryAllByRole("slider").map((slider) => document.getElementById(slider.getAttribute("aria-labelledby")!)?.textContent);
  expect(names()).toEqual(["Stability", "Similarity"]);
  expect(within(dialog).getByRole("slider", { name: "Stability" }).getAttribute("aria-valuenow")).toBe(String(context.own.voiceSettings.stability));
  expect(within(dialog).queryByLabelText("Speaker boost")).toBeNull();

  await userEvent.selectOptions(within(dialog).getByLabelText("Model"), "eleven_v3");
  expect(names()).toEqual(["Stability", "Similarity", "Style"]);
  expect(within(dialog).getByLabelText("Speaker boost")).toBeTruthy();

  // A step of the slider is what is saved.
  within(dialog).getByRole("slider", { name: "Stability" }).focus();
  await userEvent.keyboard("{ArrowRight}");
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => Response.json({ settings: { ...JSON.parse(String(init.body)), rate: 1 } }));
  vi.stubGlobal("fetch", fetchMock);
  await userEvent.click(within(dialog).getByRole("button", { name: "Save for this voice" }));
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ modelId: "eleven_v3", voiceSettings: { stability: 0.55 } });
});

test("asks for a note before Needs work, and says what goes with the verdict until it is given", async () => {
  render(card(DESIGN));
  expect((verdict("Needs work") as HTMLButtonElement).disabled).toBe(true);
  expect((verdict("Good") as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText("Needs work takes a note, or a ticked theme or player note.")).toBeTruthy();
  expect(screen.queryByText(/Goes with your verdict/)).toBeNull();

  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "too noble");
  expect((verdict("Needs work") as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText("Goes with your verdict: your note")).toBeTruthy();
  expect(screen.queryByText(/Needs work takes a note/)).toBeNull();
});

test("takes a ticked theme as the reason for Needs work, without a note", async () => {
  const summary = {
    categories: [{ name: "too raspy", summary: "Two players want less rasp.", usefulness: "high" as const, why: "w", notes: ["7|a:0"] }],
    read: { "7|a:0": "note 0" },
    createdByName: "Ann",
    createdAt: "2026-11-27T10:00:00Z",
  };
  render(card({ ...DESIGN, isPublic: true, showings: [notesRound(1)], feedbackSummary: summary }));
  expect((verdict("Needs work") as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(screen.getByText("Two players want less rasp."));
  expect((verdict("Needs work") as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText("Goes with your verdict: themes 1")).toBeTruthy();
});

test("keeps a review in progress through a reload, but not onto a newer verdict", async () => {
  render(card(DESIGN));
  await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "too noble");
  cleanup();

  render(card(DESIGN));
  expect((screen.getByRole("textbox", { name: "Note" }) as HTMLInputElement).value).toBe("too noble");
  cleanup();

  const newer = { ...DESIGN.reviews[0], id: 9 };
  render(card({ ...DESIGN, reviews: [...DESIGN.reviews, newer] }));
  expect((screen.getByRole("textbox", { name: "Note" }) as HTMLInputElement).value).toBe("");
});

test("writes stage directions from a line's live take, refuses changed words, and voices the line beside its take", async () => {
  const live = { "q:0": { src: "/live/q0.mp3", original: null } };
  const directedLine = "[grudging] line [long pause] a";
  const voiced = { ...DESIGN, samples: [{ ...sample(0, "a"), directed: { sha256: "9".repeat(64), text: directedLine, characters: 30, credits: 15, voicedAt: "2026-12-18T00:00:00Z" } }, sample(1, "b"), sample(2, "c")] };
  const updateDesign = vi.fn();
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "PUT"
      ? Response.json({ design: voiced })
      : Response.json({ directions: { directed: directedLine, notes: [{ tag: "[grudging]", words: "line", heard: "flat, clipped" }] } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { rerender } = render(card(DESIGN, { live, updateDesign }));
  const row = screen.getByText("line a").closest("li") as HTMLElement;

  await userEvent.click(within(row).getByRole("button", { name: "Stage directions" }));
  const panel = within(row).getByRole("region", { name: "Stage directions" });
  expect(within(panel).getByText(/Original: In game now/)).toBeTruthy();
  await userEvent.click(within(panel).getByRole("button", { name: "Write directions" }));
  expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ target: 0 });
  expect(within(panel).getAllByText("grudging").length).toBeGreaterThan(0);
  expect(within(panel).getByText("flat, clipped")).toBeTruthy();

  await userEvent.click(within(panel).getByRole("button", { name: "Edit" }));
  const box = within(panel).getByRole("textbox", { name: "The line with its stage directions" });
  await userEvent.type(box, " extra");
  expect(within(panel).getByText(/The words differ/)).toBeTruthy();
  expect((within(panel).getByRole("button", { name: "Voice in v2" }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.clear(box);
  await userEvent.type(box, directedLine.replace(/\[/g, "[["));

  await userEvent.click(within(panel).getByRole("button", { name: "Voice in v2" }));
  const [, put] = fetchMock.mock.calls[1];
  expect([put.method, JSON.parse(String(put.body))]).toEqual(["PUT", { target: 0, text: directedLine }]);
  expect(updateDesign).toHaveBeenCalledWith(voiced);
  rerender(card(voiced, { live, updateDesign }));
  expect(within(row).getByRole("button", { name: "v2 directed" })).toBeTruthy();
});

test("drops stage directions written from one original when another take is picked to compare with", async () => {
  const live = { "q:0": { src: "/live/q0.mp3", original: null } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("/takes?")
      ? Response.json({ takes: [{ version: 2, isCurrent: false, createdAt: "2026-11-01T00:00:00Z", createdByName: null }, { version: 3, isCurrent: true, createdAt: "2026-11-02T00:00:00Z", createdByName: null }] })
      : Response.json({ directions: { directed: "[grudging] line a", notes: [] } }),
  ));
  render(card(DESIGN, { live }));
  const row = screen.getByText("line a").closest("li") as HTMLElement;
  await userEvent.click(within(row).getByRole("button", { name: "Stage directions" }));
  await userEvent.click(within(row).getByRole("button", { name: "Write directions" }));
  expect(within(row).getByText("grudging")).toBeTruthy();

  await userEvent.click(within(row).getByRole("button", { name: "Compare with another take of this line" }));
  await userEvent.click(await screen.findByRole("button", { name: /^Take 2/ }));
  const panel = within(row).getByRole("region", { name: "Stage directions" });
  expect(within(panel).getByText("Original: Take 2")).toBeTruthy();
  expect(within(panel).queryByText("grudging")).toBeNull();
  expect(within(panel).getByRole("button", { name: "Write directions" })).toBeTruthy();
});
