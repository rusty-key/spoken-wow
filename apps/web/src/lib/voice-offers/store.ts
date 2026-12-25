/**
 * Voices players designed themselves, offered from /listen (migration 0175). They go to the team
 * whose voices /listen plays, whichever team the sender works in, and wait on its /voices/design.
 */
import "server-only";

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { storageRefusalResponse } from "@/lib/blobs/keep";
import { queryIn, withTeam, type TeamId } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { probeRecording } from "@/lib/recordings/probe";
import { asTeam } from "@/lib/teams/acting";
import { asTeamOf, readAs, teamKindOf } from "@/lib/teams/store";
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

/** The team that takes offers for `lang`; none where no team voices it, or voice actors do. */
async function offerTeamOf(lang: Lang): Promise<TeamId | null> {
  const team = await listenTeamOf(lang);
  return team && (await teamKindOf(team)) !== "va" ? team : null;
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
  // Before the audio is kept: the archive never deletes, so a refused file must not reach it.
  const [{ sent }] = await queryIn<{ sent: number }>(
    "*",
    `select count(*)::int as "sent" from "voice_offer" where "createdBy" = $1 and "createdAt" > now() - interval '1 day'`,
    [userId],
  );
  if (sent >= OFFERS_PER_DAY) throw new DesignError("You have sent as many voices as one day takes. Try again tomorrow.", 429);
  await refuseAudio(audio);

  const sha256 = await asTeam(lang, team, async () => {
    if (await storageRefusalResponse(lang)) throw new DesignError("This language's team cannot keep new audio right now. Try again later.", 409);
    return keepDesignAudio(audio, lang);
  });
  await withTeam(team, async (client) => {
    // Two sends of one voice at once would both find no open offer, and the second insert would fail.
    await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`voice-offer:${team}:${lang}:${slot}:${userId}`]);
    await client.query(
      `update "voice_offer" set "closedAt" = now(), "closedAs" = 'replaced', "closedBy" = $3
        where "lang" = $1 and "slot" = $2 and "createdBy" = $3 and "closedAt" is null`,
      [lang, slot, userId],
    );
    await client.query(
      `insert into "voice_offer" ("lang", "slot", "sha256", "link", "prompt", "createdBy") values ($1, $2, $3, $4, $5, $6)`,
      [lang, slot, sha256, link, prompt, userId],
    );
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
