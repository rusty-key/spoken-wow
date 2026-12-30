// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LangProvider } from "@/components/LangProvider";
import type { QueueSnapshot } from "@/lib/generation/client";
import type { Clip, StoryDoc } from "@/lib/stories/types";

import type { StoryAnswer } from "./client";
import { StoryEditor } from "./StoryEditor";

const viewer = vi.hoisted(() => ({ role: "admin" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/stories" }));
vi.mock("@/lib/auth-client", () => ({ useSession: () => ({ data: { user: { id: "u", role: viewer.role } } }) }));

const DOC: StoryDoc = {
  title: "Old Hatreds",
  teaser: "They met once.",
  teller: "horde",
  kind: "legend",
  length: "short",
  places: [],
  races: [],
  sources: [],
  parts: [{ title: "One", lines: [{ id: "aaaaaaaa", say: "First." }, { id: "bbbbbbbb", emote: "nods." }] }],
};
const STORED: StoryAnswer = { id: "old-hatreds", version: 3, story: DOC, archivedAt: null };

const clip = (teller: string, change: Partial<Clip>): Clip => ({
  id: `st:old-hatreds:aaaaaaaa:${teller}`,
  line: "aaaaaaaa",
  teller,
  file: `old-hatreds/aaaaaaaa-${teller}`,
  state: "missing",
  dirty: false,
  version: null,
  takes: 0,
  ...change,
});
const ORC = clip("orc-male", { state: "ready", version: 2, takes: 2 });
const TROLL = clip("troll-male", {});
const TAUREN = clip("tauren-male", { state: "no-voice" });

const IDLE: QueueSnapshot = {
  active: false,
  counts: { pending: 0, running: 0, done: 0, failed: 0, cancelled: 0 },
  credits: 0,
  costUsd: 0,
  unpriced: 0,
  running: [],
  failures: [],
  latestBatch: null,
  finished: [],
  cursor: "1",
  through: null,
};

let clips: Clip[];
let queue: QueueSnapshot;
let posted: { url: string; body: unknown }[];
let answer: (url: string) => Response;

beforeEach(() => {
  viewer.role = "admin";
  clips = [ORC, TROLL, TAUREN];
  queue = IDLE;
  posted = [];
  answer = () => Response.json({ ok: true, version: 1 });
  HTMLMediaElement.prototype.play = vi.fn(async function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
  });
  HTMLMediaElement.prototype.pause = vi.fn(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") !== "GET") {
        posted.push({ url, body: JSON.parse(init!.body as string) });
        return answer(url);
      }
      if (url.endsWith("/clips")) return Response.json({ clips });
      if (url.includes("/regenerate/queue")) return Response.json(queue);
      return Response.json({}, { status: 503 });
    }),
  );
});
afterEach(cleanup);

async function show({ ai = true, stored = STORED } = {}) {
  render(
    <LangProvider lang="enUS">
      <StoryEditor initial={stored} zones={[]} ai={ai} />
    </LangProvider>,
  );
  await screen.findAllByText(/clips ready/);
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** At the top of the page and above the lines. */
const voiceNeeded = () => screen.getAllByRole("button", { name: /Voice what is needed/ }) as HTMLButtonElement[];
const polls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/regenerate/queue")).length;

it("shows where each teller's clip of a spoken line stands", async () => {
  await show();
  expect(screen.getAllByText("1 of 3 clips ready, 1 not voiced, 1 without a voice")).toHaveLength(2);
  const chips = within(screen.getByRole("group", { name: "Audio of line 1 of part 1" })).getAllByRole("button");
  expect(chips.map((chip) => chip.title)).toEqual(["Orc, male: ready", "Troll, male: not voiced", "Tauren, male: without a voice"]);
  expect(screen.queryByRole("group", { name: "Audio of line 2 of part 1" })).toBeNull();
});

it("plays a clip's live take, and pauses it", async () => {
  const user = await show();
  await user.click(button("Orc, male"));
  await user.click(button("Play"));
  expect(document.querySelector("audio")!.getAttribute("src")).toBe("/api/stories/audio/old-hatreds/aaaaaaaa-orc-male.mp3?v=2");
  await user.click(await screen.findByRole("button", { name: "Pause" }));
  expect(await screen.findByRole("button", { name: "Play" })).toBeTruthy();
});

it("voices one clip and reads the clips again", async () => {
  const user = await show();
  await user.click(button("Troll, male"));
  answer = () => {
    clips = [ORC, clip("troll-male", { state: "ready", version: 1, takes: 1 }), TAUREN];
    return Response.json({ ok: true, version: 1 });
  };
  await user.click(button("Voice it"));
  expect(posted).toEqual([{ url: "/api/stories/regenerate", body: { lineId: TROLL.id } }]);
  expect(await screen.findAllByText("2 of 3 clips ready, 1 without a voice")).toHaveLength(2);
  expect(button("Voice again").disabled).toBe(false);
});

it("says why a clip was not voiced, and asks for a missing key", async () => {
  const user = await show();
  await user.click(button("Troll, male"));
  answer = () => Response.json({ error: "ElevenLabs is busy" }, { status: 429 });
  await user.click(button("Voice it"));
  expect((await screen.findByRole("alert")).textContent).toBe("ElevenLabs is busy");
  answer = () => Response.json({ error: "Add your ElevenLabs key.", code: "no_api_key" }, { status: 428 });
  await user.click(button("Voice it"));
  expect(within(await screen.findByRole("dialog")).getByText("Add your ElevenLabs key.")).toBeTruthy();
});

it("offers no voice to a teller without one", async () => {
  const user = await show();
  await user.click(button("Tauren, male"));
  expect(screen.queryByRole("button", { name: /Voice (it|again)/ })).toBeNull();
});

it("quotes what is needed, and queues exactly that once agreed", async () => {
  const user = await show();
  answer = (url) =>
    url.endsWith("/voicing")
      ? Response.json({ ids: [TROLL.id], characters: 6, matched: 2, skipped: { "no-voice": 1 } })
      : Response.json({ batchId: "b", queued: 1, skipped: 0 });
  await user.click(voiceNeeded()[0]);
  expect(posted).toEqual([{ url: "/api/stories/voicing", body: { ids: ["old-hatreds"] } }]);
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getAllByRole("button").length).toBeGreaterThan(1));
  const before = polls();
  await user.click(within(dialog).getByRole("button", { name: /^(Regenerate|Generate)/ }));
  await waitFor(() => expect(posted).toHaveLength(2));
  expect(posted[1]).toEqual({
    url: "/api/regenerate/queue",
    body: { source: "stories", lineIds: [TROLL.id], label: "1 clip of Old Hatreds" },
  });
  await waitFor(() => expect(polls()).toBeGreaterThan(before));
});

it("reads the clips again when the queue finishes one of this story", async () => {
  const done = (lineId: string) => ({ id: lineId, source: "stories" as const, lang: "enUS" as const, lineId, file: "f", version: 1 });
  queue = { ...IDLE, finished: [done("st:another:aaaaaaaa:orc-male")] };
  const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/clips")).length;
  await show();
  await waitFor(() => expect(polls()).toBe(1));
  expect(reads()).toBe(1);
  cleanup();
  queue = { ...IDLE, finished: [done(TROLL.id)] };
  await show();
  await waitFor(() => expect(reads()).toBe(3));
});

it("voices nothing while the text is unsaved, but still plays", async () => {
  const user = await show();
  await user.type(screen.getByRole("textbox", { name: "line 1 of part 1" }), "!");
  expect(voiceNeeded().map((each) => each.disabled)).toEqual([true, true]);
  await user.click(button("Orc, male"));
  expect(button("Voice again").disabled).toBe(true);
  expect(button("Play").disabled).toBe(false);
});

it.each([
  ["a reader", { role: "member", ai: true }],
  ["a voice actor team", { role: "admin", ai: false }],
])("lets %s listen, not voice", async (_who, { role, ai }) => {
  viewer.role = role;
  const user = await show({ ai });
  expect(screen.queryByRole("button", { name: /Voice what is needed/ })).toBeNull();
  await user.click(button("Orc, male"));
  expect(button("Play").disabled).toBe(false);
  expect(screen.queryByRole("button", { name: /Voice (it|again)/ })).toBeNull();
  expect(polls()).toBe(0);
});

it("keeps a take whose pronunciation changed when told to", async () => {
  clips = [{ ...ORC, dirty: true }];
  const user = await show();
  await user.click(button("Orc, male"));
  answer = () => {
    clips = [ORC];
    return Response.json({ ok: true });
  };
  await user.click(button("Keep this take"));
  expect(posted).toEqual([{ url: "/api/dirty", body: { source: "stories", files: [ORC.file] } }]);
  await waitFor(() => expect(screen.queryByText(/pronunciation changed/)).toBeNull());
});
