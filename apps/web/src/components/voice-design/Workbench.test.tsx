// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import type { Design } from "@/lib/voice-design/types";

import Workbench, { type GroupView, type SlotView } from "./Workbench";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/voices/design",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

const RACES_KEY = "spoken.voiceDesign.races.enUS";

// Folds are kept in the browser, so each test starts with a storage of its own. jsdom's storage
// carries one test's folds into the next, and under newer Node a global one does nothing. Races
// start folded, so the tests open theirs: most look at the slots inside.
beforeEach(() => {
  const open = Object.fromEntries(["orc", "elemental", "nathrezim", "spirithealer", "bloodelf"].map((race) => [race, false]));
  const kept = new Map<string, string>([[RACES_KEY, JSON.stringify(open)]]);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
  };
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
});

function design(slot: string, version: number, review: Design["reviews"][number]["status"] | null, note = ""): Design {
  return {
    id: `${slot}-${version}`,
    lang: "enUS",
    slot,
    version,
    prompt: `Prompt of ${slot} v${version}`,
    previewText: "x".repeat(120),
    previews: [],
    chosenPreview: null,
    voiceId: null,
    voiceName: null,
    holderId: null,
    holderName: null,
    voiceDeletedAt: null,
    sampleModel: null,
    analysisId: null,
    note: null,
    analysis: null,
    samples: [],
    sampledAt: null,
    reviews: review ? [{ id: version, status: review, note, bestPreview: null, clips: {}, players: [], observations: [], createdBy: null, createdByName: "Ann", createdAt: "2026-11-26T00:00:00Z" }] : [],
    isPublic: false,
    playersHearOlderLines: false,
    showings: [],
    feedbackSummary: null,
    createdBy: null,
    createdByName: "Ann",
    createdAt: "2026-11-26T00:00:00Z",
  };
}

const OWN = { modelId: "eleven_v4", voiceSettings: { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true }, rate: 0.5 };
const KEYS = { elevenlabs: true, gemini: true, anthropic: false };

const slot = (name: string, designs: Design[]): SlotView => ({
  name,
  lineCount: 10,
  npcs: ["Grunt"],
  reference: null,
  referenceText: null,
  direction: "",
  candidates: [],
  previewLines: {},
  sampleChars: 300,
  designs,
  offers: [],
  pointedVoiceId: null,
});

const ORC_MALE = { group: "orc-male", race: "orc", gender: "male" };

const groups: GroupView[] = [
  {
    ...ORC_MALE,
    slots: [
      slot("orc-male-guard", [design("orc-male-guard", 1, "good")]),
      slot("orc-male-shady", [design("orc-male-shady", 2, "needs-work", "too noble"), design("orc-male-shady", 1, "needs-work", "sounds female")]),
      slot("orc-male-standard", []),
    ],
  },
];

const workbench = (url: { initialFilter?: string; initialQuery?: string } = {}) =>
  render(
    <LangProvider lang="enUS">
      <Workbench groups={groups} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} {...url} />
    </LangProvider>,
  );

const slotsShown = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);

test("filters by how far each slot's newest version has got, with counts", async () => {
  workbench();
  const chips = within(screen.getByRole("group", { name: "Show slots" }));
  expect(chips.getByRole("button", { name: /^Good\s*1$/ })).toBeTruthy();
  expect(chips.getByRole("button", { name: /^No design\s*1$/ })).toBeTruthy();

  await userEvent.click(chips.getByRole("button", { name: /^Good/ }));
  expect(slotsShown()).toEqual(["orc-male-guard"]);
  await userEvent.click(chips.getByRole("button", { name: /^No design/ }));
  expect(slotsShown()).toEqual(["orc-male-standard"]);
});

test("shows a type with no gender under its own name, its flavors beside its own voice", () => {
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[
          { group: "elemental", race: "elemental", gender: null, slots: [slot("elemental", []), slot("elemental-earth", [])] },
          { group: "nathrezim", race: "nathrezim", gender: null, slots: [slot("nathrezim", [])] },
        ]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Elemental", "Nathrezim"]);
  expect(slotsShown()).toEqual(["elemental", "elemental-earth", "nathrezim"]);
});

test("searches prompts and the notes of the versions on the page", async () => {
  workbench();
  await userEvent.type(screen.getByRole("searchbox"), "too noble");
  expect(slotsShown()).toEqual(["orc-male-shady"]);
});

test("keeps the filter and the search in the URL", async () => {
  window.history.replaceState(null, "", "/voices/design");
  workbench();
  const chips = within(screen.getByRole("group", { name: "Show slots" }));
  await userEvent.click(chips.getByRole("button", { name: /^Needs work/ }));
  await userEvent.type(screen.getByRole("searchbox"), "noble");
  expect(new URLSearchParams(window.location.search).get("status")).toBe("needs-work");
  // The search reaches the address once typing pauses.
  await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("noble"));

  await userEvent.click(chips.getByRole("button", { name: /^All/ }));
  await userEvent.clear(screen.getByRole("searchbox"));
  await vi.waitFor(() => expect(window.location.search).toBe(""));
});

test("starts from the filter and the search in the URL", () => {
  workbench({ initialFilter: "needs-work", initialQuery: "noble" });
  expect(slotsShown()).toEqual(["orc-male-shady"]);
  expect(screen.getByRole("searchbox")).toHaveProperty("value", "noble");
  cleanup();
  workbench({ initialFilter: "bogus" });
  expect(slotsShown()).toHaveLength(3);
});

test("shows only a slot's newest version: the next one replaces it", () => {
  workbench();
  const shady = screen.getByRole("article", { name: "orc-male-shady" });
  expect(within(shady).getByText("Prompt of orc-male-shady v2")).toBeTruthy();
  expect(within(shady).queryByText("Prompt of orc-male-shady v1")).toBeNull();
});

test("keeps the version players hear on the page, folded, until a newer one is shown", async () => {
  const heard = { ...design("orc-male-shady", 1, null), isPublic: true };
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [design("orc-male-shady", 2, null), heard])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  const shady = screen.getByRole("article", { name: "orc-male-shady" });
  expect(within(shady).getByText("Prompt of orc-male-shady v2")).toBeTruthy();
  expect(within(shady).queryByText("Prompt of orc-male-shady v1")).toBeNull();

  await userEvent.click(within(shady).getByRole("button", { name: /^v1/ }));
  expect(within(shady).getByText("Prompt of orc-male-shady v1")).toBeTruthy();
  // One header for v1, folded or open: the fold is the card's own header.
  expect(within(shady).getAllByText("v1")).toHaveLength(1);
  await userEvent.click(within(shady).getByRole("button", { name: /^v1/ }));
  expect(within(shady).queryByText("Prompt of orc-male-shady v1")).toBeNull();
});

test("searches only the versions on the page", async () => {
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [design("orc-male-shady", 2, null), design("orc-male-shady", 1, null)])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.type(screen.getByRole("searchbox"), "orc-male-shady v1");
  expect(screen.queryByRole("article", { name: "orc-male-shady" })).toBeNull();
});

test("Revise puts Gemini's draft into a form that was already open", async () => {
  const sampled = { ...design("orc-male-shady", 2, "needs-work", "too noble"), samples: [{ position: 0, sha256: "a".repeat(64), lineId: "q:1", text: "t", npcName: null, characters: 1, credits: 1 }] };
  const revisable: GroupView[] = [{ ...ORC_MALE, slots: [slot("orc-male-shady", [sampled])] }];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ revision: { heard: "h", prompt: "Gemini's new prompt", preview_text: "y".repeat(120), archetype: "a" } })));
  Element.prototype.scrollIntoView = () => {};
  render(
    <LangProvider lang="enUS">
      <Workbench groups={revisable} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "More actions" }));
  await userEvent.click(await screen.findByRole("button", { name: "New version from v2" }));
  expect(screen.getByDisplayValue(/^Prompt of orc-male-shady v2/)).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "More actions" }));
  await userEvent.click(await screen.findByRole("button", { name: "Draft next version from review" }));
  expect(await screen.findByDisplayValue("Gemini's new prompt")).toBeTruthy();
});

test("Draft v1 from the clip fills the first version's form from Gemini hearing the reference clip", async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ draft: { voice_design_prompt: "A cowardly peon", preview_text: "z".repeat(120), archetype: "peon" } }),
  );
  vi.stubGlobal("fetch", fetch);
  Element.prototype.scrollIntoView = () => {};
  const clipped: GroupView[] = [
    { ...ORC_MALE, slots: [{ ...slot("orc-male-peon", []), reference: "/clip.mp3" }, slot("orc-male-boy", [])] },
  ];
  render(
    <LangProvider lang="enUS">
      <Workbench groups={clipped} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  // Only a slot with a clip offers it.
  expect(screen.getAllByRole("button", { name: "Draft v1 from the clip" })).toHaveLength(1);

  await userEvent.click(screen.getByRole("button", { name: "Draft v1 from the clip" }));
  expect(await screen.findByDisplayValue("A cowardly peon")).toBeTruthy();
  const [url, init] = fetch.mock.calls[0];
  expect(url).toContain("/api/voices/design/draft");
  expect(JSON.parse(String(init?.body))).toEqual({ slot: "orc-male-peon" });
});

test("Generate opens the new version with an empty note and closes a draft left from the old one", async () => {
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:1", text: "t", npcName: null, characters: 1, credits: 1 };
  const v2 = { ...design("orc-male-shady", 2, "needs-work", "too noble"), samples: [line] };
  const v3 = { ...design("orc-male-shady", 3, null), id: "orc-male-shady-3" };
  const revision = { heard: "h", prompt: "Gemini's new prompt", preview_text: "y".repeat(120), archetype: "a" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("/revise") ? { revision } : { design: v3, retired: [] })));
  Element.prototype.scrollIntoView = () => {};
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [v2])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "More actions" }));
  await userEvent.click(await screen.findByRole("button", { name: "Draft next version from review" }));
  expect(await screen.findByDisplayValue("Gemini's new prompt")).toBeTruthy();
  const note = (v: number) => within(screen.getByRole("region", { name: `orc-male-shady v${v}` })).getByRole("textbox", { name: "Note" }) as HTMLInputElement;
  await userEvent.type(note(2), "half-typed");

  await userEvent.click(screen.getByRole("button", { name: "Design from review" }));
  expect(await screen.findByText("Prompt of orc-male-shady v3")).toBeTruthy();
  expect(note(3).value).toBe("");
  expect(screen.queryByDisplayValue("Gemini's new prompt")).toBeNull();
});

test("Generate all asks first with the cost, then makes each needs-work slot's next version in turn", async () => {
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:1", text: "t", npcName: null, characters: 1, credits: 1 };
  const shady = { ...design("orc-male-shady", 2, "needs-work", "too noble"), samples: [line] };
  const grunt = { ...design("orc-male-grunt", 1, "needs-work", "too soft"), samples: [line] };
  const revision = { heard: "h", prompt: "p", preview_text: "y".repeat(120), archetype: "a" };
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("/revise")) {
        calls.push(`revise ${url.split("/").at(-2)}`);
        return Response.json({ revision });
      }
      const slotName = JSON.parse(String(init.body)).slot as string;
      calls.push(`design ${slotName}`);
      return Response.json({ design: { ...design(slotName, slotName === "orc-male-shady" ? 3 : 2, null), id: `${slotName}-new` }, retired: [] });
    }),
  );
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [shady]), slot("orc-male-grunt", [grunt])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(within(screen.getByRole("group", { name: "Show slots" })).getByRole("button", { name: /^Needs work/ }));
  await userEvent.click(screen.getByRole("button", { name: "Design all from reviews · 2" }));
  expect(calls).toEqual([]);
  expect(screen.getByText("Design 2 new versions for about 720 ElevenLabs credits?")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Design" }));
  await vi.waitFor(() => expect(calls).toHaveLength(4));
  expect(calls).toEqual(["revise orc-male-shady-2", "design orc-male-shady", "revise orc-male-grunt-1", "design orc-male-grunt"]);
  expect(await screen.findByText("Done")).toBeTruthy();

  // Both now wait for a review, yet stay under Needs work until the filter is chosen again.
  await screen.findByText("Prompt of orc-male-grunt v2");
  expect(slotsShown()).toEqual(["orc-male-shady", "orc-male-grunt"]);
  const chips = within(screen.getByRole("group", { name: "Show slots" }));
  await userEvent.click(chips.getByRole("button", { name: /^Pending/ }));
  expect(slotsShown()).toEqual(["orc-male-shady", "orc-male-grunt"]);
  // Nothing needs work any more, so that filter cannot be chosen into an empty page.
  expect((chips.getByRole("button", { name: /^Needs work/ }) as HTMLButtonElement).disabled).toBe(true);
});

test("a clip's button pauses it while it plays and resumes it after", async () => {
  // jsdom has no media playback or ResizeObserver, which the player's sliders measure with.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const paused = new WeakMap<HTMLMediaElement, boolean>();
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    paused.set(this, false);
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused.set(this, true);
    this.dispatchEvent(new Event("pause"));
  });
  const voiced = { ...design("orc-male-shady", 1, null), previews: [{ generatedVoiceId: "g", sha256: "a".repeat(64), measures: null }] };
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [voiced])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  const preview = screen.getByRole("button", { name: "Preview 1" });

  await userEvent.click(preview);
  await vi.waitFor(() => expect(preview.getAttribute("aria-pressed")).toBe("true"));
  await userEvent.click(preview);
  expect(preview.getAttribute("aria-pressed")).toBe("false");
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(1);
  await userEvent.click(preview);
  expect(preview.getAttribute("aria-pressed")).toBe("true");
  vi.restoreAllMocks();
});

test("plays the game's clip and the corpus line a preview text came from beside the previews", () => {
  const picked = design("orc-male-shady", 1, null);
  const line = { lineId: "q:7:accept", npcName: "Grukk", src: "/api/quests/audio/x.mp3" };
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [{ ...slot("orc-male-shady", [picked]), reference: "/ref.mp3", previewLines: { [picked.previewText]: line } }] }]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  const card = within(screen.getByRole("region", { name: "orc-male-shady v1" }));
  expect(card.getByRole("button", { name: "Reference clip" })).toBeTruthy();
  expect(card.getByRole("button", { name: "In game now" })).toBeTruthy();
  expect(card.getByText("Grukk")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Reference clip" })).toHaveLength(1);
});

test("lines voiced for the first time show their live takes without a reload", async () => {
  const saved = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1" };
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:9:accept", text: "Lok'tar", npcName: "Grukk", characters: 7, credits: 4 };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ design: { ...saved, samples: [line], sampledAt: "2026-11-26T01:00:00Z" }, live: { "q:9:accept": { src: "/api/quests/audio/q9.mp3", original: null } } })));
  render(
    <LangProvider lang="enUS">
      <Workbench groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [saved])] }]} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Voice 3 lines" }));
  expect(await screen.findByText("Lok'tar")).toBeTruthy();
  expect(screen.getByRole("button", { name: "In game now" })).toBeTruthy();
});

test("a sample line is heard and judged against the take the designer picks from the line's history", async () => {
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:9:accept", text: "Lok'tar", npcName: "Grukk", characters: 7, credits: 4 };
  const saved = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1", samples: [line], sampledAt: "2026-11-26T01:00:00Z" };
  const take = (version: number, isCurrent: boolean) => ({ version, isCurrent, origin: "generated", createdAt: "2026-11-20T00:00:00Z", createdByName: "Ann" });
  const fetch = vi.fn(async (url: string, _init?: RequestInit) =>
    url.includes("/takes?")
      ? Response.json({ takes: [take(3, true), take(2, false)] })
      : Response.json({ difference: { by: "gemini", summary: "older", note: "older", wish: "younger", aspects: [{ aspect: "pitch", live: "high", new: "low", reference: "", matters: "high" }], fixes: [] } }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [saved])] }]}
        live={{ "q:9:accept": { src: "/api/quests/audio/q9.mp3", original: null } }}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  expect(screen.getByRole("button", { name: "In game now" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Compare with another take of this line" }));
  await userEvent.click(await screen.findByRole("button", { name: /^Take 2/ }));
  expect(screen.getByRole("button", { name: "Take 2" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "In game now" })).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  const asked = fetch.mock.calls.find(([url]) => url.includes("/difference"))!;
  expect(JSON.parse(asked[1]!.body as string)).toEqual({ position: 0, by: "gemini", take: 2 });
  expect((await screen.findByText("Take 2", { selector: "dt" })).nextElementSibling?.textContent).toBe("high");
  expect(screen.getByText("v1", { selector: "dt" }).nextElementSibling?.textContent).toBe("low");

  await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
  expect(screen.getByText("Gemini, v1 vs take 2")).toBeTruthy();
});

test("a sample line is heard against its take in the original voice until another is picked", async () => {
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:9:accept", text: "Lok'tar", npcName: "Grukk", characters: 7, credits: 4 };
  const saved = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1", samples: [line], sampledAt: "2026-12-01T01:00:00Z" };
  const take = (version: number, isCurrent: boolean) => ({ version, isCurrent, origin: "generated", createdAt: "2026-11-20T00:00:00Z", createdByName: "Ann" });
  const fetch = vi.fn(async (url: string, _init?: RequestInit) =>
    url.includes("/takes?")
      ? Response.json({ takes: [take(3, true), take(2, false)] })
      : Response.json({ difference: { by: "gemini", summary: "s", note: "n", wish: "w", aspects: [], fixes: [] } }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [saved])] }]}
        live={{ "q:9:accept": { src: "/api/quests/audio/q9.mp3", original: 2 } }}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  expect(screen.getByRole("button", { name: "Take 2" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "In game now" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  const asked = fetch.mock.calls.find(([url]) => url.includes("/difference"))!;
  expect(JSON.parse(asked[1]!.body as string)).toEqual({ position: 0, by: "gemini", take: 2 });

  await userEvent.click(screen.getByRole("button", { name: "Compare with another take of this line" }));
  await userEvent.click(await screen.findByRole("button", { name: /^Take 3/ }));
  expect(screen.getByRole("button", { name: "In game now" })).toBeTruthy();
});

test("What's different ends in a failure toast when every judge fails", async () => {
  const line = { position: 0, sha256: "a".repeat(64), lineId: "q:9:accept", text: "Lok'tar", npcName: "Grukk", characters: 7, credits: 4 };
  const saved = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1", samples: [line], sampledAt: "2026-11-26T01:00:00Z" };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Gemini is rate-limited" }, { status: 429 })));
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [slot("orc-male-shady", [saved])] }]}
        live={{ "q:9:accept": { src: "/api/quests/audio/q9.mp3", original: null } }}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "What's different?" }));
  expect(await screen.findByText("What's different? · orc-male-shady")).toBeTruthy();
  expect(screen.queryByText("Done")).toBeNull();
  expect(screen.getAllByText("Gemini: Gemini is rate-limited").length).toBe(2);
});

test("the reference clip's text copies, and is voiced in the version beside the game clip", async () => {
  const saved = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1" };
  const transcript = "Lok'tar, stranger.";
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ design: { ...saved, referenceSample: { sha256: "c".repeat(64), text: transcript, characters: 18, credits: 9, voicedAt: "2026-12-18T00:00:00Z" } } }),
  );
  vi.stubGlobal("fetch", fetch);
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [{ ...slot("orc-male-shady", [saved]), reference: "/ref.mp3", referenceText: transcript }] }]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  await userEvent.click(screen.getAllByRole("button", { name: "Copy the reference clip's text" })[0]);
  expect(writeText).toHaveBeenCalledWith(transcript);

  await userEvent.click(screen.getByRole("button", { name: "Voice the reference text" }));
  const [url, init] = fetch.mock.calls[0];
  expect(url).toContain("/api/voices/design/orc-male-shady-1/reference-sample");
  expect(JSON.parse(init!.body as string)).toEqual({ direction: "" });
  expect(await screen.findByRole("button", { name: "Voice the reference text again" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "v1" })).toBeTruthy();
});

test("a voiced reference take stays playable after the version's voice is deleted", () => {
  const take = { sha256: "c".repeat(64), text: "[gruff] Lok'tar.", characters: 16, credits: 9, voicedAt: "2026-12-18T00:00:00Z" };
  const gone = { ...design("orc-male-shady", 1, null), voiceId: "v", voiceName: "n", holderId: "u1", voiceDeletedAt: "2026-12-18T01:00:00Z", referenceSample: take };
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [{ ...slot("orc-male-shady", [gone]), reference: "/ref.mp3", referenceText: "Lok'tar." }] }]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  expect(screen.getByText("[gruff] Lok'tar.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "v1" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Voice the reference text/ })).toBeNull();
});

test("Delete older voices asks first, then deletes every older version's voice the viewer holds and says which failed", async () => {
  const held = (d: Design, holderId = "u1"): Design => ({ ...d, voiceId: `voice-${d.id}`, voiceName: d.id, holderId, holderName: "Ann" });
  const slots: GroupView[] = [
    {
      ...ORC_MALE,
      slots: [
        slot("orc-male-shady", [held(design("orc-male-shady", 3, null)), held(design("orc-male-shady", 2, "needs-work")), held(design("orc-male-shady", 1, "needs-work"))]),
        slot("orc-male-guard", [held(design("orc-male-guard", 2, null)), held(design("orc-male-guard", 1, "good"), "u2")]),
      ],
    },
  ];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.method).toBe("DELETE");
    if (url.includes("orc-male-shady-1")) return Response.json({ error: "the voice is now named \"orc-male-shady\"" }, { status: 400 });
    return Response.json({ design: { ...held(design("orc-male-shady", 2, "needs-work")), voiceDeletedAt: "2026-11-26T01:00:00Z" } });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LangProvider lang="enUS">
      <Workbench groups={slots} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Delete older voices · 2" }));
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));

  expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("orc-male-shady v1: the voice is now named"));
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/voices/design/orc-male-shady-2/voice", "/api/voices/design/orc-male-shady-1/voice"]);
  expect(screen.getByRole("button", { name: "Delete older voices · 1" })).toBeTruthy();
});

test("narrows to the slots players say mostly don't fit, and keeps it in the URL", async () => {
  const voted = (name: string, counts: Design["showings"][number]["counts"]): Design => ({
    ...design(name, 1, null),
    isPublic: true,
    showings: [{ id: 1, createdAt: "2026-11-26T00:00:00Z", createdByName: "Ann", counts, notes: [], samples: null, linesChanged: false }],
  });
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[
          {
            ...ORC_MALE,
            slots: [
              slot("orc-male-guard", [voted("orc-male-guard", { fits: 4, close: 0, off: 1, skip: 0 })]),
              slot("orc-male-shady", [voted("orc-male-shady", { fits: 0, close: 1, off: 3, skip: 2 })]),
              slot("orc-male-standard", []),
            ],
          },
        ]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  const players = within(screen.getByRole("group", { name: "Players say" }));
  await userEvent.click(players.getByRole("button", { name: /Mostly doesn't fit/ }));
  expect(slotsShown()).toEqual(["orc-male-shady"]);
  expect(new URL(window.location.href).searchParams.get("players")).toBe("off");
  await userEvent.click(players.getByRole("button", { name: /Mostly fits/ }));
  expect(slotsShown()).toEqual(["orc-male-guard"]);
});

test("folds each slot from its header, and every race at once", async () => {
  workbench();
  const shady = () => screen.getByRole("article", { name: "orc-male-shady" });
  expect(within(shady()).getByText("Prompt of orc-male-shady v2")).toBeTruthy();

  await userEvent.click(within(shady()).getByRole("button", { name: "orc-male-shady" }));
  expect(within(shady()).queryByText("Prompt of orc-male-shady v2")).toBeNull();
  expect(slotsShown()).toHaveLength(3);
  await userEvent.click(within(shady()).getByRole("button", { name: "orc-male-shady" }));
  expect(within(shady()).getByText("Prompt of orc-male-shady v2")).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(slotsShown()).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
  expect(slotsShown()).toHaveLength(3);
  expect(screen.getByText("Prompt of orc-male-shady v2")).toBeTruthy();
});

test("starts with every race folded, and keeps a race opened across a reload", async () => {
  window.localStorage.removeItem(RACES_KEY);
  workbench();
  expect(slotsShown()).toEqual([]);
  expect(screen.getByRole("button", { name: "Expand all" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Orc" }));
  expect(slotsShown()).toHaveLength(3);
  cleanup();
  workbench();
  expect(slotsShown()).toHaveLength(3);
});

test("opens every race while a search or filter looks, even one folded by hand", async () => {
  workbench();
  await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  await userEvent.type(screen.getByRole("searchbox"), "noble");
  expect(slotsShown()).toEqual(["orc-male-shady"]);

  // A fold made while searching lasts only as long as the search.
  await userEvent.click(screen.getByRole("button", { name: "Orc" }));
  expect(slotsShown()).toEqual([]);
  await userEvent.type(screen.getByRole("searchbox"), "x");
  await userEvent.clear(screen.getByRole("searchbox"));
  expect(slotsShown()).toEqual([]);
  await userEvent.type(screen.getByRole("searchbox"), "noble");
  expect(slotsShown()).toEqual(["orc-male-shady"]);
});

test("folds a race from its heading or the index, the other following", async () => {
  workbench();
  const index = within(screen.getByRole("navigation", { name: "Voices" }));
  await userEvent.click(screen.getByRole("button", { name: "Orc" }));
  expect(slotsShown()).toEqual([]);
  expect(index.queryByRole("link", { name: /orc-male-shady/ })).toBeNull();
  await userEvent.click(index.getByRole("button", { name: "Expand the Orc voices" }));
  expect(slotsShown()).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Orc" }).getAttribute("aria-expanded")).toBe("true");
});

test("marks in the index the voice being read, not only its race", () => {
  // jsdom lays nothing out, so every heading reads as past the top: the last voice is the one read.
  workbench();
  const index = within(screen.getByRole("navigation", { name: "Voices" }));
  expect(index.getByRole("link", { name: /orc-male-standard/ }).getAttribute("aria-current")).toBe("location");
  expect(index.getByRole("link", { name: /orc-male-shady/ }).getAttribute("aria-current")).toBeNull();
  expect(index.getByRole("link", { name: /^Orc/ }).getAttribute("aria-current")).toBe("location");
});

test("opens a voice picked in the index", async () => {
  workbench();
  const index = within(screen.getByRole("navigation", { name: "Voices" }));
  const shady = () => screen.getByRole("article", { name: "orc-male-shady" });
  const shadyLink = () => index.getByRole("link", { name: /orc-male-shady/ });

  await userEvent.click(within(shady()).getByRole("button", { name: "orc-male-shady" }));
  expect(within(shady()).queryByText("Prompt of orc-male-shady v2")).toBeNull();
  await userEvent.click(shadyLink());
  expect(within(shady()).getByText("Prompt of orc-male-shady v2")).toBeTruthy();
  expect(index.queryByRole("button", { name: /orc-male-shady/ })).toBeNull();
});

test("lists a long action in the index with its voice marked busy while it runs, then says how it went", async () => {
  let answer: (response: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
  const clipped: GroupView[] = [{ ...ORC_MALE, slots: [{ ...slot("orc-male-peon", []), reference: "/clip.mp3" }] }];
  render(
    <LangProvider lang="enUS">
      <Workbench groups={clipped} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Draft v1 from the clip" }));
  const index = within(screen.getByRole("navigation", { name: "Voices" }));
  const running = within(index.getByRole("region", { name: "In progress" }));
  expect(running.getByText("Draft v1 from the clip")).toBeTruthy();
  expect(index.getByRole("link", { name: /orc-male-peon/ }).textContent).toContain("Working…");

  answer(Response.json({ error: "Gemini is busy" }, { status: 503 }));
  expect(await screen.findByText("Draft v1 from the clip · orc-male-peon")).toBeTruthy();
  expect(screen.getAllByText("Gemini is busy").length).toBeGreaterThan(0);
  expect(index.queryByRole("region", { name: "In progress" })).toBeNull();
  expect(index.getByRole("link", { name: /orc-male-peon/ }).textContent).not.toContain("Working…");
});

test("shows only a folded slot's name, not who uses it", async () => {
  workbench();
  const shady = () => screen.getByRole("article", { name: "orc-male-shady" });
  expect(within(shady()).getByText(/^Used by/)).toBeTruthy();
  await userEvent.click(within(shady()).getByRole("button", { name: "orc-male-shady" }));
  expect(within(shady()).queryByText(/^Used by/)).toBeNull();
});

test("folds a good slot to its header until a search or filter looks for it", async () => {
  workbench();
  const guard = () => screen.getByRole("article", { name: "orc-male-guard" });
  expect(within(guard()).queryByText("Prompt of orc-male-guard v1")).toBeNull();
  expect(within(screen.getByRole("article", { name: "orc-male-shady" })).getByText("Prompt of orc-male-shady v2")).toBeTruthy();

  await userEvent.type(screen.getByRole("searchbox"), "guard");
  expect(within(guard()).getByText("Prompt of orc-male-guard v1")).toBeTruthy();
});

test("a slot folded or opened by hand stays so whatever the filter", async () => {
  workbench();
  const guard = () => screen.getByRole("article", { name: "orc-male-guard" });
  await userEvent.click(within(guard()).getByRole("button", { name: "orc-male-guard" }));
  expect(within(guard()).getByText("Prompt of orc-male-guard v1")).toBeTruthy();
  await userEvent.type(screen.getByRole("searchbox"), "guard");
  await userEvent.clear(screen.getByRole("searchbox"));
  expect(within(guard()).getByText("Prompt of orc-male-guard v1")).toBeTruthy();
});

test("lists the races and their voices to jump to", () => {
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[
          { group: "elemental", race: "elemental", gender: null, slots: [slot("elemental", []), slot("elemental-earth", [])] },
          { group: "nathrezim", race: "nathrezim", gender: null, slots: [slot("nathrezim", [design("nathrezim", 1, "needs-work")])] },
        ]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  const index = within(screen.getByRole("navigation", { name: "Voices" }));
  expect(index.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "#race-elemental",
    "#slot-elemental",
    "#slot-elemental-earth",
    "#race-nathrezim",
    "#slot-nathrezim",
  ]);
  expect(index.getByRole("link", { name: /Nathrezim/ }).textContent).toContain("Needs work");
});

test("keeps a slot folded across a reload of the page", async () => {
  workbench();
  await userEvent.click(within(screen.getByRole("article", { name: "orc-male-shady" })).getByRole("button", { name: "orc-male-shady" }));
  cleanup();
  workbench();
  expect(within(screen.getByRole("article", { name: "orc-male-shady" })).queryByText("Prompt of orc-male-shady v2")).toBeNull();
});

test("says in each slot's header which step comes next", () => {
  workbench();
  const shady = screen.getByRole("article", { name: "orc-male-shady" });
  expect(within(shady).getByText("Step 2 of 6: save a preview as the voice")).toBeTruthy();
  const standard = screen.getByRole("article", { name: "orc-male-standard" });
  expect(within(standard).queryByText(/^Step/)).toBeNull();
});

test("names races as the game does, and counts a race's slots by state without plurals", () => {
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[
          { group: "spirithealer", race: "spirithealer", gender: null, slots: [slot("spirithealer", [])] },
          { group: "bloodelf-female", race: "bloodelf", gender: "female", slots: [slot("bloodelf-female", [design("bloodelf-female", 1, "good")])] },
        ]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Spirit healer", "Blood elf"]);
  expect(within(screen.getByRole("region", { name: "Blood elf" })).getByText("Good 1")).toBeTruthy();
});

test("counts each filter within the search, and clears both from an empty result", async () => {
  workbench();
  const chips = within(screen.getByRole("group", { name: "Show slots" }));
  await userEvent.type(screen.getByRole("searchbox"), "noble");
  expect(chips.getByRole("button", { name: /^All\s*1$/ })).toBeTruthy();
  expect(chips.getByRole("button", { name: /^Good\s*0$/ })).toBeTruthy();

  await userEvent.click(chips.getByRole("button", { name: /^Needs work/ }));
  await userEvent.type(screen.getByRole("searchbox"), "zzz");
  expect(screen.getByText("No slot matches.")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
  expect(slotsShown()).toHaveLength(3);
  expect(screen.getByRole("searchbox")).toHaveProperty("value", "");
  expect(window.location.search).toBe("");
});

test("fetches a slot the page sent in part the first time it opens", async () => {
  const whole = { ...design("orc-male-guard", 1, "good"), prompt: "The whole prompt" };
  const fetchMock = vi.fn(async () => Response.json({ designs: [whole] }));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <LangProvider lang="enUS">
      <Workbench
        groups={[{ ...ORC_MALE, slots: [{ ...slot("orc-male-guard", [design("orc-male-guard", 1, "good")]), partial: true }] }]}
        live={{}}
        viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }}
        keys={KEYS}
        own={OWN}
        sampleSettings={{}}
      />
    </LangProvider>,
  );
  // Folded, as a good slot starts: nothing is fetched until it opens.
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "orc-male-guard" }));
  expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain("/api/voices/design?slot=orc-male-guard");
  expect(await screen.findByText("The whole prompt")).toBeTruthy();
  vi.unstubAllGlobals();
});

test("shows players' voices on their slot, filters by them, and drops one that is dismissed", async () => {
  const fetched = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetched);
  const offer = {
    id: 7,
    slot: "orc-male-standard",
    sha256: "a".repeat(64),
    link: "https://elevenlabs.io/x",
    prompt: "A calm guard",
    by: "Bea",
    email: "bea@example.invalid",
    createdAt: "2026-12-25T10:00:00.000Z",
  };
  const offered = groups.map((group) => ({ ...group, slots: group.slots.map((s) => (s.name === offer.slot ? { ...s, offers: [offer] } : s)) }));
  render(
    <LangProvider lang="enUS">
      <Workbench groups={offered} live={{}} viewer={{ id: "u1", designs: true, admin: false, managesVoices: false }} keys={KEYS} own={OWN} sampleSettings={{}} />
    </LangProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /^Player voices\s*1$/ }));
  expect(slotsShown()).toEqual(["orc-male-standard"]);
  expect(new URL(window.location.href).searchParams.get("offers")).toBe("1");
  const list = within(screen.getByRole("list", { name: "Player voices" }));
  expect(list.getByText("A calm guard")).toBeTruthy();
  expect(list.getByRole("link", { name: "Open on ElevenLabs" }).getAttribute("href")).toBe("https://elevenlabs.io/x");

  await userEvent.click(list.getByRole("button", { name: "Dismiss" }));
  await userEvent.click(list.getByRole("button", { name: "Dismiss" }));
  expect(fetched).toHaveBeenCalledWith("/api/voices/offers/7", expect.objectContaining({ method: "DELETE" }));
  expect(screen.queryByRole("list", { name: "Player voices" })).toBeNull();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
