/**
 * Voices players designed themselves, offered from /listen (migration 0177). They go to the team
 * whose voices /listen plays, whichever team the sender works in, and wait on its /voices/design.
 */
import "server-only";

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { PoolClient } from "pg";

import { storageRefusalResponse } from "@/lib/blobs/keep";
import { ALL_TEAMS, query, withTeam, type TeamId } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { probeRecording } from "@/lib/recordings/probe";
import { asTeam } from "@/lib/teams/acting";
import { asTeamOf, readAs } from "@/lib/teams/store";
import { DesignError } from "@/lib/voice-design/access";
import { keepDesignAudio } from "@/lib/voice-design/audio";
import { listenTeamOf } from "@/lib/voice-feedback/public";
import { rosterOf } from "@/lib/voices/roster-store";
import { usedVoices } from "@/lib/voices/slots";

import { MAX_OFFER_SECONDS, OFFERS_PER_DAY } from "./rules";

export type VoiceOffer = {
  id: number;
  slot: string;
  sha256: string;
  link: string | null;
  prompt: string;
  by: string;
  /** For whoever may act on the offer; null for the rest. */
  email: string | null;
  createdAt: string;
};

/** The team that takes offers for `lang`; none where no team voices it, voice actors do, or it is being deleted. */
async function offerTeamOf(lang: Lang): Promise<TeamId | null> {
  const team = await listenTeamOf(lang);
  if (!team) return null;
  const takes = await query(`select 1 from "team" where "id" = $1 and "kind" <> 'va' and "deletingAt" is null`, [team]);
  return takes.length > 0 ? team : null;
}

const voicesOf = async (team: TeamId) => [...usedVoices(await rosterOf(team))].sort((a, b) => a.localeCompare(b));

/** The voices one can be offered for; none where `lang` takes no offers. */
export async function offerVoices(lang: Lang): Promise<string[]> {
  const team = await offerTeamOf(lang);
  return team ? voicesOf(team) : [];
}

async function refuseAudio(audio: Buffer): Promise<void> {
  const scratch = path.join(os.tmpdir(), `spoken-offer-${randomBytes(6).toString("hex")}`);
  try {
    await fs.writeFile(scratch, audio);
    const probed = await probeRecording(scratch);
    if ("error" in probed || probed.format !== "mp3" || probed.durationSec > MAX_OFFER_SECONDS) {
      throw new DesignError(`The file could not be read as an MP3 of up to ${MAX_OFFER_SECONDS / 60} minutes.`, 422);
    }
  } finally {
    await fs.rm(scratch, { force: true });
  }
}

export type NewOffer = { lang: Lang; slot: string; audio: Buffer; link: string | null; prompt: string; userId: string };

/** Keeps the offer in place of the sender's open one for the voice. */
export async function makeOffer({ lang, slot, audio, link, prompt, userId }: NewOffer): Promise<void> {
  const team = await offerTeamOf(lang);
  if (!team) throw new DesignError("This language takes no voices.", 404);
  if (!(await voicesOf(team)).includes(slot)) throw new DesignError(`There is no voice ${slot}.`, 404);
  await refuseAudio(audio);
  const id = await reserve(team, lang, slot, link, prompt, userId);

  const sha256 = await asTeam(lang, team, async () => {
    if (await storageRefusalResponse(lang)) throw new DesignError("This language's team cannot keep new audio right now. Try again later.", 409);
    return keepDesignAudio(audio, lang);
  });
  await withTeam(team, async (client) => {
    await lockSender(client, userId);
    await client.query(
      `update "voice_offer" set "closedAt" = now(), "closedAs" = 'replaced', "closedBy" = $3
        where "lang" = $1 and "slot" = $2 and "createdBy" = $3 and "closedAt" is null`,
      [lang, slot, userId],
    );
    await client.query(`update "voice_offer" set "sha256" = $2, "closedAt" = null, "closedAs" = null where "id" = $1`, [id, sha256]);
  });
}

/** Until the transaction ends, one account's sends wait for each other: two at once would each miss the other's row. */
const lockSender = (client: PoolClient, userId: string) =>
  client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`voice-offer:${userId}`]);

/**
 * Uses up one of the sender's daily allowance and gives the offer's id. Before the audio is kept:
 * the archive never deletes, so a send past the allowance must not reach it.
 */
async function reserve(team: TeamId, lang: Lang, slot: string, link: string | null, prompt: string, userId: string): Promise<string> {
  return withTeam(ALL_TEAMS, async (client) => {
    await lockSender(client, userId);
    const { rows } = await client.query<{ id: string }>(
      `insert into "voice_offer" ("teamId", "lang", "slot", "link", "prompt", "createdBy", "closedAt", "closedAs")
       select $1, $2, $3, $4, $5, $6, now(), 'unsent'
        where (select count(*) from "voice_offer" where "createdBy" = $6 and "createdAt" > now() - interval '1 day') < $7
       returning "id"`,
      [team, lang, slot, link, prompt, userId, OFFERS_PER_DAY],
    );
    if (!rows[0]) throw new DesignError("You have sent as many voices as one day takes. Try again tomorrow.", 429);
    return rows[0].id;
  });
}

/** The caller's team's open offers by voice, newest first. */
export async function openOffers(lang: Lang, withEmail: boolean): Promise<Map<string, VoiceOffer[]>> {
  const rows = await readAs<Omit<VoiceOffer, "id" | "createdAt"> & { id: string; createdAt: Date }>(
    lang,
    `select o."id", o."slot", o."sha256", o."link", o."prompt", u."name" as "by",
            case when $2 then u."email" end as "email", o."createdAt"
       from "voice_offer" o join "user" u on u."id" = o."createdBy"
      where o."lang" = $1 and o."closedAt" is null
      order by o."id" desc`,
    [lang, withEmail],
  );
  const bySlot = new Map<string, VoiceOffer[]>();
  for (const row of rows) {
    const offer = { ...row, id: Number(row.id), createdAt: row.createdAt.toISOString() };
    bySlot.set(row.slot, [...(bySlot.get(row.slot) ?? []), offer]);
  }
  return bySlot;
}

/** False when the caller's team has no such open offer: dismissed elsewhere, or replaced by its sender. */
export async function dismissOffer(lang: Lang, id: number, userId: string): Promise<boolean> {
  return asTeamOf(lang, async (client) => {
    const { rowCount } = await client.query(
      `update "voice_offer" set "closedAt" = now(), "closedAs" = 'dismissed', "closedBy" = $3
        where "lang" = $1 and "id" = $2 and "closedAt" is null`,
      [lang, id, userId],
    );
    return rowCount === 1;
  });
}

export async function isOfferAudio(lang: Lang, sha256: string): Promise<boolean> {
  return (await readAs(lang, `select 1 from "voice_offer" where "lang" = $1 and "sha256" = $2 limit 1`, [lang, sha256])).length > 0;
}
