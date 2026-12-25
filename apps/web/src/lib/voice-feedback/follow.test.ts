/** Against the real database: who hears that a voice changed, and how often. */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ChangedVoice } from "./follow";

vi.mock("server-only", () => ({}));

const { closeDb } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const store = await import("@/lib/voice-design/store");
const { showVersion } = await import("./showings");
const { castVote } = await import("./public");
const follow = await import("./follow");

const SHA = (n: number) => n.toString(16).padStart(64, "0");
const tag = randomUUID().slice(0, 8);
const mail = (name: string) => `${name}-${tag}@example.invalid`;

let lang: Awaited<ReturnType<typeof uniqueLang>>;
let team: string;
let user: Awaited<ReturnType<typeof testUser>>;
let quitter: Awaited<ReturnType<typeof testUser>>;

beforeAll(async () => {
  lang = await uniqueLang();
  team = await newTeamIn(lang, true);
  user = await testUser("voice-follow");
  quitter = await testUser("voice-quit");
});

afterAll(async () => {
  await asSystem.query(`delete from "voice_follow_notice" where "email" like $1`, [`%${tag}%`]);
  await asSystem.query(`delete from "voice_follow_notice" where "email" = any($1)`, [[`${user.id}@example.invalid`, `${quitter.id}@example.invalid`]]);
  await asSystem.query(`delete from "voice_follow_optout" where "email" like $1 or "email" = $2`, [`%${tag}%`, `${quitter.id}@example.invalid`]);
  await asSystem.query(`delete from "voice_follower" where "email" like $1`, [`%${tag}%`]);
  for (const table of ["voice_feedback", "voice_design_showing", "voice_design_clip", "voice_design"]) {
    await asSystem.query(`delete from "${table}" where "teamId" = $1`, [team]);
  }
  await dropTeam(team);
  await dropLang(lang);
  await user.cleanup();
  await quitter.cleanup();
  await closeDb();
});

async function sampledVersion(slot: string, n: number) {
  const made = await store.createDesign({
    lang, slot, prompt: "p", previewText: "x".repeat(120),
    previews: [{ generatedVoiceId: `g-${n}`, sha256: SHA(n), measures: null }], analysisId: null, userId: user.id,
  });
  await store.saveVoice(lang, made.id, { chosenPreview: 0, voiceId: `v-${n}`, voiceName: "x", holderId: user.id });
  await store.replaceSamples(lang, made.id, [
    { position: 0, sha256: SHA(n + 500), lineId: "q:1:accept", text: "Hi.", npcName: null, characters: 3, credits: 1 },
  ], { model: "m", settings: {} });
  return made;
}

/** An anonymous voter whose address is confirmed. */
async function confirmedFollower(name: string): Promise<string> {
  const voter = `a:${randomUUID()}`;
  const sent: string[] = [];
  await follow.requestFollow({ voter, email: mail(name), ip: `ip-${tag}-${name}`, lang }, new Date(), async (_to, url) => {
    sent.push(url);
    return true;
  });
  const token = new URL(sent[0]).searchParams.get("token")!;
  expect(await follow.confirmFollow(token)).toBe(true);
  return voter;
}

describe("following a voice", () => {
  it("tells the voters of an earlier round, not skippers, unconfirmed addresses or those who unsubscribed", async () => {
    const first = await sampledVersion("orc-male-shady", 1);
    const { showingId } = await showVersion(lang, first.id, user.id);
    const fan = await confirmedFollower("fan");
    const skipper = await confirmedFollower("skipper");
    const unconfirmed = `a:${randomUUID()}`;
    await follow.requestFollow({ voter: unconfirmed, email: mail("unconfirmed"), ip: `ip-${tag}-u`, lang }, new Date(), async () => true);
    await follow.unsubscribe(`${quitter.id}@example.invalid`);

    await castVote(lang, { showingId, voter: `u:${user.id}`, userId: user.id, verdict: "off", note: "too old" });
    await castVote(lang, { showingId, voter: fan, userId: null, verdict: "close", note: "" });
    await castVote(lang, { showingId, voter: skipper, userId: null, verdict: "skip", note: "" });
    await castVote(lang, { showingId, voter: unconfirmed, userId: null, verdict: "fits", note: "" });
    await castVote(lang, { showingId, voter: `u:${quitter.id}`, userId: quitter.id, verdict: "fits", note: "" });

    const second = await sampledVersion("orc-male-shady", 2);
    await showVersion(lang, second.id, user.id);

    const sent: { to: string; voices: ChangedVoice[] }[] = [];
    const send = async (to: string, voices: ChangedVoice[]) => {
      sent.push({ to, voices });
      return true;
    };
    const forFan = () => sent.filter((s) => s.to === mail("fan"));
    // Nothing goes out the moment a voice changes: it waits for the day's email.
    await follow.sendDue(new Date(), send);
    expect(forFan()).toEqual([]);

    const today = follow.digestAfter(new Date());
    await follow.sendDue(today, send);
    const mine = sent.filter((s) => s.to.includes(tag) || s.to.startsWith(user.id) || s.to.startsWith(quitter.id));
    expect(mine.map((s) => s.to).sort()).toEqual([`${user.id}@example.invalid`, mail("fan")].sort());
    expect(mine[0].voices).toEqual([{ lang, slot: "orc-male-shady" }]);

    // A third version shown after the day's email waits for the next one.
    const third = await sampledVersion("orc-male-shady", 3);
    const { showingId: thirdId } = await showVersion(lang, third.id, user.id);
    const later = new Date(today.getTime() + 60 * 60 * 1000);
    await asSystem.query(`update "voice_follow_notice" set "createdAt" = $2 where "showingId" = $1`, [thirdId, later]);
    sent.length = 0;
    await follow.sendDue(new Date(later.getTime() + 60 * 60 * 1000), send);
    expect(forFan()).toEqual([]);
    await follow.sendDue(follow.digestAfter(later), send);
    expect(forFan()).toHaveLength(1);
  });

  it("sends a confirmation once an hour at most, and confirms by its link", async () => {
    const voter = `a:${randomUUID()}`;
    const urls: string[] = [];
    const send = async (_to: string, url: string) => {
      urls.push(url);
      return true;
    };
    const now = new Date();
    expect(await follow.requestFollow({ voter, email: mail("Once"), ip: `ip-${tag}-once`, lang }, now, send)).toBe("sent");
    expect(await follow.requestFollow({ voter, email: mail("once"), ip: `ip-${tag}-once`, lang }, new Date(now.getTime() + 60_000), send)).toBe(
      "wait",
    );
    // The link brings the player back to their own language's page.
    expect(new URL(urls[0]).searchParams.get("lang")).toBe(lang);
    expect(urls).toHaveLength(1);
    expect(await follow.followState(voter, null)).toEqual({ kind: "anonymous", email: mail("once"), confirmed: false });
    expect(await follow.confirmFollow(new URL(urls[0]).searchParams.get("token")!)).toBe(true);
    expect(await follow.followState(voter, null)).toEqual({ kind: "anonymous", email: mail("once"), confirmed: true });
  });

  it("caps how many addresses one sender can have mailed in an hour", async () => {
    const ip = `ip-${tag}-flood`;
    const sent: string[] = [];
    const send = async (to: string) => {
      sent.push(to);
      return true;
    };
    const now = new Date();
    const outcomes = [];
    for (let n = 0; n < follow.CONFIRMS_PER_IP_HOUR + 1; n += 1) {
      outcomes.push(await follow.requestFollow({ voter: `a:${randomUUID()}`, email: mail(`flood${n}`), ip, lang }, now, send));
    }
    expect(outcomes.at(-1)).toBe("limited");
    expect(sent).toHaveLength(follow.CONFIRMS_PER_IP_HOUR);
    // Another sender is not held back by it.
    expect(await follow.requestFollow({ voter: `a:${randomUUID()}`, email: mail("other"), ip: `ip-${tag}-other`, lang }, now, send)).toBe("sent");
  });

  it("sends now what waits for the day's email, once however many ask at the same time", async () => {
    const one = await sampledVersion("orc-male-eager", 9);
    const { showingId } = await showVersion(lang, one.id, user.id);
    const eager = mail("eager");
    await asSystem.query(`insert into "voice_follow_notice" ("email", "showingId") values ($1, $2)`, [eager, showingId]);
    const sent: string[] = [];
    const send = async (to: string) => {
      sent.push(to);
      return true;
    };
    expect(await follow.waitingAddresses()).toBeGreaterThan(0);
    await Promise.all([follow.sendNow(new Date(), send), follow.sendNow(new Date(), send), follow.sendDue(follow.digestAfter(new Date()), send)]);
    expect(sent.filter((to) => to === eager)).toHaveLength(1);
  });

  it("keeps a notice the provider refused for the next round", async () => {
    const one = await sampledVersion("orc-male-refused", 11);
    const { showingId } = await showVersion(lang, one.id, user.id);
    const refused = mail("refused");
    await asSystem.query(`insert into "voice_follow_notice" ("email", "showingId") values ($1, $2)`, [refused, showingId]);
    await follow.sendNow(new Date(), async () => false);
    const sent: string[] = [];
    await follow.sendNow(new Date(), async (to) => {
      sent.push(to);
      return true;
    });
    expect(sent.filter((to) => to === refused)).toHaveLength(1);
  });

  it("drops what was waiting for an address when it unsubscribes", async () => {
    const one = await sampledVersion("orc-male-quiet", 7);
    const { showingId } = await showVersion(lang, one.id, user.id);
    const quiet = mail("quiet");
    await asSystem.query(`insert into "voice_follow_notice" ("email", "showingId") values ($1, $2)`, [quiet, showingId]);
    await follow.unsubscribe(quiet);
    expect((await asSystem.query(`select 1 from "voice_follow_notice" where "email" = $1`, [quiet])).rows).toEqual([]);
  });

  it("signs unsubscribe links, so nobody can unsubscribe someone else", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    const url = new URL(follow.unsubscribeUrl("Someone@Example.invalid"));
    expect(follow.verifyUnsubscribe(url.searchParams.get("email")!, url.searchParams.get("sig")!)).toBe(true);
    expect(follow.verifyUnsubscribe("other@example.invalid", url.searchParams.get("sig")!)).toBe(false);
    vi.unstubAllEnvs();
  });
});
