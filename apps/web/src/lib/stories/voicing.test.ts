/** Clip states, planning and voicing against a real Postgres, with a speaker that answers in memory. Needs DATABASE_URL. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "stories-voicing-"));
process.env.SPOKEN_STORIES_AUDIO_HISTORY = path.join(root, "audio-history");

const roster = vi.hoisted(() => ({ known: null as Set<string> | null }));
vi.mock("@/lib/generation/voice-ready", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/voice-ready")>()),
  knownRoster: async () => roster.known,
}));
vi.mock("@/lib/places/tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/places/tools")>()),
  durationOf: async () => 1.5,
}));

import { closeDb } from "@/lib/db";
import { planCatalogue } from "@/lib/generation/batch-plan";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { isAddressableFile } from "@/lib/takes/files";
import { asSystem, testUser } from "@/lib/teams/testing";
import { loadRoster } from "@/lib/voices/roster-store";

import { clipCounts, currentClips, withAudio } from "./clips";
import { clipsAnswer } from "./handlers";
import { planStories } from "./plan";
import { regenerateStoryClip } from "./regenerate";
import { saveStory, setArchived } from "./store";
import { newStoryId, removeStories, storyInput } from "./testing";

let user: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ id: user, cleanup } = await testUser("test-stories-voicing"));
});
beforeEach(() => {
  roster.known = null;
});
afterAll(async () => {
  await asSystem.query(`delete from "take" where "createdBy" = $1`, [user]);
  await removeStories();
  await cleanup();
  await closeDb();
  fs.rmSync(root, { recursive: true, force: true });
});

const said: string[] = [];

/** Has every voice but those named. */
function speaker(...without: string[]): Speaker {
  return {
    provider: "elevenlabs",
    modelId: "test-model",
    voices: async () => ({ ids: { get: (voice: string) => (without.includes(voice) ? undefined : `id-${voice}`) } as never, error: null }),
    missing: (voice) => `no voice ${voice}`,
    speak: async ({ turns }) => {
      said.push(...turns.map((turn) => turn.text));
      return { ok: true, audio: Buffer.from("ID3story"), leadIn: false, leadInSec: null, credits: 1, costUsd: null, words: null,
        made: { modelId: "test-model", settings: {}, outputFormat: "mp3", dictionaryId: null, dictionaryVersion: null } };
    },
  };
}

type Input = ReturnType<typeof storyInput>;

async function save(input: Partial<Input> = {}, id = newStoryId(), expectedVersion: number | null = null) {
  const { story } = await saveStory({ id, input: { ...storyInput("One.", "Two."), teller: "horde", ...input }, expectedVersion, note: null, by: user, origin: "edited" });
  return story;
}

const audio = async (id: string) => withAudio(await currentClips("enUS", [id]));
const states = async (id: string) => Object.fromEntries((await audio(id)).map((clip) => [`${clip.key}:${clip.race}-${clip.gender}`, clip.state]));
const plan = (ids: string[], more: { tellers?: string[]; only?: "needed" | "all" } = {}) =>
  planStories({ ids, only: "all", ...more }, "enUS", "elevenlabs", user);

async function withTeller<T>(race: string, gender: string, change: { flavor?: string | null; enabled?: boolean }, work: () => Promise<T>): Promise<T> {
  const { rows } = await asSystem.query(`select "flavor", "enabled" from "story_teller" where "race" = $1 and "gender" = $2`, [race, gender]);
  const set = (to: { flavor: string | null; enabled: boolean }) =>
    asSystem.query(`update "story_teller" set "flavor" = $3, "enabled" = $4 where "race" = $1 and "gender" = $2`, [race, gender, to.flavor, to.enabled]);
  await set({ ...rows[0], ...change });
  try {
    return await work();
  } finally {
    await set(rows[0]);
  }
}

describe("a story's clips", () => {
  it("are its said and yelled lines, by each enabled teller of its side", async () => {
    const lines = [{ say: "One." }, { emote: "nods." }, { yell: "Two!" }];
    const story = await save({ parts: [{ title: "One", lines }] });
    const clips = await currentClips("enUS", [story.id]);
    const [one, , two] = story.doc.parts[0].lines;
    expect(new Set(clips.map((clip) => clip.key))).toEqual(new Set([one.id, two.id]));
    expect(clips).toHaveLength(2 * 8);
    expect(new Set(clips.map((clip) => clip.race))).toEqual(new Set(["orc", "troll", "tauren", "scourge"]));
    expect(clips[0]).toMatchObject({ id: `st:${story.id}:${one.id}:orc-male`, file: `${story.id}/${one.id}-orc-male`, text: "One." });

    const alliance = await save({ teller: "alliance" });
    expect(await currentClips("enUS", [alliance.id])).toEqual([]);
    await withTeller("human", "male", { enabled: true }, async () => {
      expect(await currentClips("enUS", [alliance.id])).toHaveLength(2);
    });
    expect(await currentClips("deDE", [story.id])).toEqual([]);
  });

  it("have no voice while their teller has no flavor", async () => {
    const story = await save();
    const all = await audio(story.id);
    expect(all.filter((clip) => clip.state === "no-voice").map((clip) => `${clip.race}-${clip.gender}`)).toEqual(["tauren-male", "tauren-male"]);
    expect(all.filter((clip) => clip.state === "missing")).toHaveLength(14);
  });

  it("go outdated line by line and teller by teller, and no further", async () => {
    const story = await save();
    const [one, two] = story.doc.parts[0].lines;
    for (const teller of ["orc-male", "troll-female"]) {
      for (const line of [one, two]) {
        const result = await regenerateStoryClip(`st:${story.id}:${line.id}:${teller}`, user, { speaker: speaker() });
        expect(result).toMatchObject({ ok: true, version: 1, file: `${story.id}/${line.id}-${teller}` });
      }
    }
    expect(said.join(" ")).toContain("Two.");
    const ready = [`${one.id}:orc-male`, `${one.id}:troll-female`, `${two.id}:orc-male`, `${two.id}:troll-female`];
    const voices = new Set((await asSystem.query(`select "voice" from "voice_assignment"`)).rows.map((row) => row.voice));
    const readyNow = async () => Object.entries(await states(story.id)).filter(([, state]) => state === "ready").map(([clip]) => clip).sort();
    expect(await readyNow()).toEqual([...ready].sort());

    const other = (await loadRoster("enUS")).flavorsOf("orc", "male").find((flavor) => flavor !== "standard" && voices.has(`orc-male-${flavor}`))!;
    await withTeller("orc", "male", { flavor: other }, async () => {
      const now = await states(story.id);
      expect([now[ready[0]], now[ready[1]]]).toEqual(["outdated", "ready"]);
    });

    const parts = [{ title: "One", lines: [{ id: one.id, say: "One, reworded." }, { id: two.id, say: "Two." }] }];
    await save({ parts }, story.id, 1);
    expect(await readyNow()).toEqual(ready.slice(2).sort());
    expect((await states(story.id))[ready[0]]).toBe("outdated");
    expect((await clipCounts()).get(story.id)).toEqual({ total: 16, ready: 2, outdated: 2, missing: 10, "no-voice": 2 });

    const needed = await plan([story.id], { only: "needed" });
    expect(needed.jobs.map((job) => job.lineId)).not.toContain(`st:${story.id}:${ready[2]}`);
    expect([needed.jobs.length, needed.matched, needed.dropped]).toEqual([12, 14, { "no-voice": 2 }]);
  });

  it("send the voice text, keep the words chat shows, and go outdated when either changes", async () => {
    const line = { say: "He asks everybody.", voiceText: "[chuckles softly] He asks... EVERYBODY." };
    const story = await save({ parts: [{ title: "One", lines: [line] }] });
    const [{ id }] = story.doc.parts[0].lines;
    const clip = `st:${story.id}:${id}:orc-male`;
    const words = ["He", "asks...", "EVERYBODY."].map((word, start) => ({ word, start }));
    const timed: Speaker = { ...speaker(), speak: async (spoken) => ({ ...(await speaker().speak(spoken)), words }) as never };
    said.length = 0;
    expect(await regenerateStoryClip(clip, user, { speaker: timed })).toMatchObject({ ok: true });
    expect(said.join(" ")).toContain(line.voiceText);
    const { rows } = await asSystem.query(`select "shownText", "wordTimes" from "take" where "lineId" = $1`, [clip]);
    expect(rows).toEqual([{ shownText: line.say, wordTimes: [0, 1, 2] }]);

    const ready = async () => (await states(story.id))[`${id}:orc-male`];
    expect(await ready()).toBe("ready");
    const reworded = (next: object) => save({ parts: [{ title: "One", lines: [{ id, ...next }] }] } as never, story.id, 1);
    await expect(reworded({ ...line, say: "He asks nobody." })).rejects.toMatchObject({
      problems: [{ path: "parts[0].lines[0].voiceText" }],
    });
    await reworded({ ...line, voiceText: "[sighs] He asks everybody." });
    expect(await ready()).toBe("outdated");
  });

  it("go outdated when only directions are added, which VoiceStudio is not sent", async () => {
    const story = await save({ parts: [{ title: "One", lines: [{ say: "He asks everybody." }] }] });
    const [{ id }] = story.doc.parts[0].lines;
    expect(await regenerateStoryClip(`st:${story.id}:${id}:orc-male`, user, { speaker: speaker() })).toMatchObject({ ok: true });
    const line = { id, say: "He asks everybody.", voiceText: "[sighs] He asks everybody." };
    await save({ parts: [{ title: "One", lines: [line] }] } as never, story.id, 1);
    expect((await states(story.id))[`${id}:orc-male`]).toBe("outdated");
  });

  it("are marked when a pronunciation they use changes, and stay ready", async () => {
    const word = `Xq${Math.random().toString(36).slice(2, 8)}`;
    const story = await save({ parts: [{ title: "One", lines: [{ say: `${word} came.` }, { say: "Nobody came." }] }] });
    for (const line of story.doc.parts[0].lines) {
      await regenerateStoryClip(`st:${story.id}:${line.id}:orc-male`, user, { speaker: speaker() });
    }
    const team = await asSystem.query(`select "teamId" from "take" where "createdBy" = $1 limit 1`, [user]);
    await asSystem.query(
      `insert into "lexicon_change" ("lang", "grapheme", "kind", "changedAt", "teamId") values ('enUS', $1, 'edited', now() + interval '1 second', $2)`,
      [word, team.rows[0].teamId],
    );
    try {
      const marked = (await clipsAnswer(story.id)).filter((clip) => clip.version !== null);
      expect(marked.map((clip) => [clip.state, clip.dirty])).toEqual([["ready", true], ["ready", false]]);
    } finally {
      await asSystem.query(`delete from "lexicon_change" where "grapheme" = $1`, [word]);
    }
  });
});

describe("planning", () => {
  it("takes stories, lines and clips by id, once each, narrowed by teller", async () => {
    const story = await save();
    const [one] = story.doc.parts[0].lines;
    const line = `st:${story.id}:${one.id}`;
    expect((await plan([line])).jobs).toHaveLength(7);
    expect((await plan([line, `${line}:orc-male`, story.id])).jobs).toHaveLength(14);
    const { jobs } = await plan([line], { tellers: ["orc-male"] });
    expect(jobs).toEqual([{ lineId: `${line}:orc-male`, file: `${story.id}/${one.id}-orc-male`, npcName: "A Tale, orc male", preview: "One.", characters: 4 }]);
  });

  it("names what it does not find, and queues nothing of an archived story", async () => {
    const story = await save();
    const line = story.doc.parts[0].lines[0].id;
    const gone = [`st:${story.id}:zzzzzzzz`, `st:${story.id}:${line}:human-male`, "no-such-story", "z:1411"];
    expect(await plan(gone)).toEqual({ jobs: [], matched: 0, dropped: {}, unknown: gone });
    await setArchived({ id: story.id, archived: true, by: user });
    expect(await plan([story.id])).toMatchObject({ jobs: [], unknown: [story.id] });
  });

  it("leaves out a voice the generator does not have", async () => {
    const story = await save();
    const voice = (await currentClips("enUS", [story.id]))[0].voice!;
    roster.known = new Set([voice]);
    const { jobs, dropped } = await plan([story.id]);
    expect(jobs.map((job) => job.lineId.split(":")[3])).toEqual(["orc-male", "orc-male"]);
    expect(dropped).toEqual({ "no-voice": 2, "voice-missing": 12 });
  });

  it("is what the queue route gets from planCatalogue", async () => {
    const story = await save();
    const ids = (await plan([story.id])).jobs.map((job) => job.lineId);
    expect((await planCatalogue("stories", ids, "enUS", "elevenlabs", user)).jobs).toHaveLength(14);
    // Voiced between the quote and the click: it is not paid for again.
    expect((await regenerateStoryClip(ids[0], user, { speaker: speaker() })).ok).toBe(true);
    expect((await planCatalogue("stories", ids, "enUS", "elevenlabs", user)).jobs.map((job) => job.lineId)).toEqual(ids.slice(1));
    expect((await planCatalogue("stories", ids, "deDE", "elevenlabs", user)).jobs).toEqual([]);
  });
});

describe("voicing a clip", () => {
  it("spends nothing once the clip is gone or has no voice", async () => {
    const story = await save();
    const line = story.doc.parts[0].lines[0].id;
    const clip = (teller: string) => `st:${story.id}:${line}:${teller}`;
    said.length = 0;
    const refusal = async (id: string, from = speaker()) => {
      const result = await regenerateStoryClip(id, user, { speaker: from });
      return result.ok ? "voiced" : result.failure.kind;
    };
    expect(await refusal(clip("tauren-male"))).toBe("bad-request");
    expect(await refusal(clip("human-male"))).toBe("bad-request");
    expect(await refusal(`st:${story.id}:${line}`)).toBe("bad-request");
    const { voice } = (await currentClips("enUS", [story.id]))[0];
    expect(await refusal(clip("orc-male"), speaker(voice!))).toBe("voice-missing");
    const unread = { ...speaker(voice!), voices: async () => ({ ids: new Map() as never, error: "the key was refused" }) };
    expect(await refusal(clip("orc-male"), unread)).toBe("auth");
    await setArchived({ id: story.id, archived: true, by: user });
    expect(await refusal(clip("orc-male"))).toBe("bad-request");
    expect(said).toEqual([]);
  });
});

it("a job skips a clip voiced since it was queued, and voices one that was ready before", async () => {
  const story = await save();
  const [clip] = await currentClips("enUS", [story.id]);
  const before = new Date(Date.now() - 60_000);
  const voice = (queuedAt?: Date) => regenerateStoryClip(clip.id, user, { speaker: speaker(), queuedAt });
  expect(await voice(before)).toMatchObject({ ok: true, version: 1, credits: 1 });
  said.length = 0;
  expect(await voice(before)).toMatchObject({ ok: true, version: 1, credits: 0 });
  expect(said).toEqual([]);
  expect(await voice(new Date(Date.now() + 60_000))).toMatchObject({ ok: true, version: 2 });

  // Reworded since: the take in between says the old words.
  const lines = [{ id: clip.key, say: "Other." }];
  await save({ parts: [{ title: "One", lines }] } as Partial<Input>, story.id, story.version);
  expect(await voice(before)).toMatchObject({ ok: true, version: 3 });
});

it("only the clips of a current story have an address", async () => {
  const story = await save();
  const line = story.doc.parts[0].lines[0].id;
  const file = `${story.id}/${line}-orc-male`;
  expect(await isAddressableFile("stories", file)).toBe(true);
  for (const wrong of [`${story.id}/${line}-human-male`, `${story.id}/../${file}`, `${file}.mp3`, story.id, "", "a\u0000b/x"]) {
    expect(await isAddressableFile("stories", wrong)).toBe(false);
  }
  expect(await isAddressableFile("stories", file, "deDE")).toBe(false);
  await setArchived({ id: story.id, archived: true, by: user });
  expect(await isAddressableFile("stories", file)).toBe(false);
});
