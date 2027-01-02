/**
 * Against a real Postgres, with a speaker that answers in memory: what voicing a bark refuses,
 * and the take it commits.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "barks-regen-"));
process.env.SPOKEN_QUESTS_AUDIO_HISTORY = path.join(root, "audio-history");

const { asSystem } = await import("@/lib/teams/testing");
const { spokenFor } = await import("@/lib/generation/files");
const { regenerateLine } = await import("@/lib/generation/regenerate");
import type { Speaker } from "@/lib/generation/speakers/speaker";

const FILE = -Math.floor(1e6 + Math.random() * 1e9);
const USER = `test-barks-${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Barks', $2, false)`,
    [USER, `${USER}@example.invalid`]);
});

afterAll(async () => {
  await asSystem.query(`delete from "take" where "createdBy" = $1`, [USER]);
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
});

function speaker(voices: Record<string, string>, said: string[] = []): Speaker {
  return {
    provider: "elevenlabs",
    modelId: "test-model",
    voices: async () => ({ ids: new Map(Object.entries(voices)), error: null }),
    missing: (voice) => `no voice ${voice}`,
    speak: async (request) => {
      said.push(...request.turns.map((turn) => turn.text));
      return { ok: true, audio: Buffer.from("ID3bark"), leadIn: false, leadInSec: null, credits: 1,
        costUsd: null, words: null,
        made: { modelId: "test-model", settings: {}, outputFormat: "mp3", dictionaryId: null, dictionaryVersion: null } };
    },
  };
}

// A set of the type plays the clip, or no catalogue would list the bark.
async function bark(flavor: string | null, text: string) {
  await asSystem.query(
    `insert into "npc_bark_set" values ($1, 'orc', 'female', $2, array[$3::int], '{}', '{}')`,
    [FILE - (flavor ? 1 : 2), flavor, FILE]);
  await asSystem.query(
    `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                             "isCurrent", "origin", "text")
     values ($1, 'orc', 'female', $2, 'greeting', 'enUS', 1, true, 'extracted', $3)`,
    [FILE, flavor, text]);
}

async function voiceOf(flavor: string | null): Promise<string | null> {
  const { rows } = await asSystem.query(`select "voice_for"('orc', 'female', $1) as v`, [flavor]);
  return rows[0].v;
}

afterEach(async () => {
  await asSystem.query(`delete from "take" where "lineId" like $1`, [`n:${FILE}:%`]);
  await asSystem.query(`delete from "npc_bark" where "gameFile" = $1`, [FILE]);
  await asSystem.query(`delete from "npc_bark_set" where "setId" in ($1, $2)`, [FILE - 1, FILE - 2]);
});

describe("regenerateLine on a bark", () => {
  it("does not know a bark that is not in the catalogue", async () => {
    const result = await regenerateLine(`n:${FILE}:orc-female-standard`, USER, { speaker: speaker({}) });
    expect(result.ok || result.failure.status).toBe(404);
  });

  it("asks for the voice the type is read by", async () => {
    await bark("standard", "Mok'ra.");
    const voice = (await voiceOf("standard"))!;
    const result = await regenerateLine(`n:${FILE}:orc-female-standard`, USER, { speaker: speaker({}) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect([result.failure.kind, result.failure.message]).toEqual(["voice-missing", expect.stringContaining(`no voice ${voice}`)]);
  });

  it("commits a quests take at the bark's file", async () => {
    await bark("standard", "Mok'ra.");
    const voice = (await voiceOf("standard"))!;
    const said: string[] = [];
    const result = await regenerateLine(`n:${FILE}:orc-female-standard`, USER,
      { speaker: speaker({ [voice]: "vid" }, said) });
    expect(result.ok && result.file).toBe(`barks/n${FILE}-${voice}.mp3`);
    expect(said.join(" ")).toContain("Mok'ra.");
    const { rows } = await asSystem.query(
      `select "source", "file" from "take" where "lineId" = $1`, [`n:${FILE}:orc-female-standard`]);
    expect(rows).toEqual([{ source: "quests", file: `barks/n${FILE}-${voice}.mp3` }]);
  });

  it("refuses a bark that is only a cue on VoiceStudio, before asking it for anything", async () => {
    await bark("standard", "[laughs]");
    const voice = (await voiceOf("standard"))!;
    const said: string[] = [];
    const result = await regenerateLine(`n:${FILE}:orc-female-standard`, USER,
      { speaker: { ...speaker({ [voice]: "vid" }, said), provider: "voicestudio" } });
    expect(result.ok || result.failure.message).toMatch(/^nothing for VoiceStudio to say/);
    expect(said).toEqual([]);
  });

  it("sends a fish.audio S3 model the line laid out for S3, not S2", async () => {
    const text = "Go away.\n\n<sobs> Leave me.";
    await bark("standard", text);
    const voice = (await voiceOf("standard"))!;
    const said: string[] = [];
    const result = await regenerateLine(`n:${FILE}:orc-female-standard`, USER,
      { speaker: { ...speaker({ [voice]: "vid" }, said), provider: "fish", modelId: "s3-pro" } });
    expect(result.ok).toBe(true);
    const laidOut = (layout: "fish" | "fish-s3") => spokenFor({ text, voice }, "enUS", layout, {});
    expect(laidOut("fish-s3")).not.toBe(laidOut("fish"));
    expect(said).toEqual([laidOut("fish-s3")]);
  });
});
