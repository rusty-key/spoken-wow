/** Against the real database and ffprobe: who an offer reaches, and what replaces or refuses one. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "voice-offers-"));
process.env.SPOKEN_QUESTS_VOICE_DESIGNS = path.join(root, "designs");

const { closeDb } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const { asTeam } = await import("@/lib/teams/acting");
const { OFFERS_PER_DAY } = await import("./rules");
const store = await import("./store");

function tone(name: string, seconds: number): Buffer {
  const file = path.join(root, name);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `sine=duration=${seconds}`, "-b:a", "32k", file]);
  return fs.readFileSync(file);
}

let lang: Awaited<ReturnType<typeof uniqueLang>>;
let main: string;
let second: string;
let user: Awaited<ReturnType<typeof testUser>>;
let other: Awaited<ReturnType<typeof testUser>>;
let audio: Buffer;

beforeAll(async () => {
  lang = await uniqueLang();
  main = await newTeamIn(lang, true, "main");
  second = await newTeamIn(lang, false, "second");
  [user, other] = [await testUser("offer-a"), await testUser("offer-b")];
  await asSystem.query(
    `insert into "voice" ("teamId", "name", "race", "gender") values ($1, 'orc-male-shady', 'orc', 'male'), ($1, 'orc-male-unread', 'orc', 'male')`,
    [main],
  );
  await asSystem.query(
    `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice") values ($1, 'orc', 'male', 'shady', 'orc-male-shady')`,
    [main],
  );
  audio = tone("ok.mp3", 2);
});

beforeEach(() => asSystem.query(`delete from "voice_offer" where "lang" = $1`, [lang]));

afterAll(async () => {
  await dropTeam(main);
  await dropTeam(second);
  await dropLang(lang);
  await user.cleanup();
  await other.cleanup();
  await closeDb();
  fs.rmSync(root, { recursive: true, force: true });
});

const offer = (change: Partial<Parameters<typeof store.makeOffer>[0]> = {}) =>
  store.makeOffer({ lang, slot: "orc-male-shady", audio, link: null, prompt: "", userId: user.id, ...change });
const seenBy = (team: string, withEmail = false) => asTeam(lang, team, () => store.openOffers(lang, withEmail));

describe("an offered voice", () => {
  it("reaches the team /listen plays, even from someone in another team", async () => {
    await asTeam(lang, second, () => offer({ link: "https://elevenlabs.io/x", prompt: "A fence" }));
    const [found] = (await seenBy(main)).get("orc-male-shady")!;
    expect(found).toMatchObject({ link: "https://elevenlabs.io/x", prompt: "A fence", by: user.id, email: null });
    expect((await seenBy(second)).size).toBe(0);
    expect(await asTeam(lang, main, () => store.isOfferAudio(lang, found.sha256))).toBe(true);
    expect(await asTeam(lang, second, () => store.isOfferAudio(lang, found.sha256))).toBe(false);
  });

  it("gives the sender's address only when asked for", async () => {
    await offer();
    expect((await seenBy(main, true)).get("orc-male-shady")![0].email).toBe(`${user.id}@example.invalid`);
  });

  it("replaces the same person's, also when both arrive at once, and leaves others' alone", async () => {
    await offer({ userId: other.id });
    await Promise.all([offer({ prompt: "one" }), offer({ prompt: "two" })]);
    expect((await seenBy(main)).get("orc-male-shady")!.map((o) => o.by).sort()).toEqual([user.id, other.id].sort());
  });

  it("leaves the list when dismissed, once, and only by its own team", async () => {
    await offer();
    const [{ id }] = (await seenBy(main)).get("orc-male-shady")!;
    expect(await asTeam(lang, second, () => store.dismissOffer(lang, id, other.id))).toBe(false);
    expect(await asTeam(lang, main, () => store.dismissOffer(lang, id, other.id))).toBe(true);
    expect(await asTeam(lang, main, () => store.dismissOffer(lang, id, other.id))).toBe(false);
    expect((await seenBy(main)).size).toBe(0);
  });

  it("is refused for a voice that does not exist, or that is not an MP3, or is too long", async () => {
    await expect(offer({ slot: "orc-mail" })).rejects.toMatchObject({ status: 404 });
    await expect(offer({ audio: Buffer.from("not audio") })).rejects.toMatchObject({ status: 422 });
    await expect(offer({ audio: tone("wav.wav", 1) })).rejects.toMatchObject({ status: 422 });
    await expect(offer({ audio: tone("long.mp3", 200) })).rejects.toThrow(/3 minutes/);
    expect((await seenBy(main)).size).toBe(0);
  });

  it("is refused past the day's allowance, replaced ones counted", async () => {
    await asSystem.query(
      `insert into "voice_offer" ("teamId", "lang", "slot", "sha256", "createdBy", "closedAt", "closedAs")
       select $1, $2, 'orc-male-shady', repeat('0', 64), $3, now(), 'replaced' from generate_series(1, $4)`,
      [main, lang, user.id, OFFERS_PER_DAY],
    );
    await expect(offer()).rejects.toMatchObject({ status: 429 });
  });

  it("is refused past the day's allowance when several arrive at once", async () => {
    await asSystem.query(
      `insert into "voice_offer" ("teamId", "lang", "slot", "sha256", "createdBy", "closedAt", "closedAs")
       select $1, $2, 'orc-male-shady', repeat('0', 64), $3, now(), 'replaced' from generate_series(1, $4)`,
      [main, lang, user.id, OFFERS_PER_DAY - 1],
    );
    const sent = await Promise.allSettled([offer(), offer(), offer()]);
    expect(sent.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });

  it("is not taken by a team being deleted, not even one whose deletion starts meanwhile", async () => {
    await asSystem.query(`update "team" set "deletingAt" = now() where "id" = $1`, [main]);
    try {
      expect(await store.offerVoices(lang)).toEqual([]);
      await expect(offer()).rejects.toMatchObject({ status: 404 });
      await expect(
        asSystem.query(`insert into "voice_offer" ("teamId", "lang", "slot", "sha256", "createdBy") values ($1, $2, 'x', repeat('0', 64), $3)`, [main, lang, user.id]),
      ).rejects.toMatchObject({ code: "SPTD1" });
    } finally {
      await asSystem.query(`update "team" set "deletingAt" = null where "id" = $1`, [main]);
    }
  });
});

describe("the voices one can be offered for", () => {
  it("are the ones something is read by", async () => {
    expect(await store.offerVoices(lang)).toEqual(["orc-male-shady"]);
  });

  it("are none where voice actors do the voicing", async () => {
    const acted = await uniqueLang();
    const team = await newTeamIn(acted, true, "actors", "va");
    try {
      expect(await store.offerVoices(acted)).toEqual([]);
      await expect(offer({ lang: acted })).rejects.toMatchObject({ status: 404 });
    } finally {
      await dropTeam(team);
      await dropLang(acted);
    }
  });
});
