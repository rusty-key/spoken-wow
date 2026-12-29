/** Who can tell a story. The flavor picks the voice from the acting team's roster. */
import "server-only";

import { query, withTeam, ALL_TEAMS } from "@/lib/db";
import { BASE_LANG } from "@/lib/lang";
import { objectOf } from "@/lib/api-body";
import { loadRoster } from "@/lib/voices/roster-store";

import type { StoryDoc } from "./types";

export type Teller = {
  race: string;
  gender: "male" | "female";
  side: "horde" | "alliance";
  /** Null until an admin picks one, which leaves the teller without a voice. */
  flavor: string | null;
  enabled: boolean;
  /** Null without a flavor, or when the acting team has no voice for it. */
  voice: string | null;
  /** The flavors to pick from. */
  flavors: string[];
};

export class TellerError extends Error {}

export async function readTellers(): Promise<Teller[]> {
  const [rows, roster] = await Promise.all([
    query<Omit<Teller, "voice" | "flavors">>(
      `select "race", "gender", "side", "flavor", "enabled" from "story_teller" order by "position"`,
    ),
    loadRoster(BASE_LANG),
  ]);
  return rows.map((row) => {
    const flavors = roster.flavorsOf(row.race, row.gender);
    // One since deleted from the roster is no choice any more, and saving the list back would be refused.
    const flavor = row.flavor !== null && flavors.includes(row.flavor) ? row.flavor : null;
    // A roster answers a missing flavor with the type's plain voice, which nobody chose here.
    return { ...row, flavor, flavors, voice: flavor === null ? null : roster.voiceFor(row.race, row.gender, flavor) };
  });
}

/** The enabled tellers of a story for that side. */
export function tellersOf(tellers: readonly Teller[], side: StoryDoc["teller"]): Teller[] {
  return tellers.filter((teller) => teller.enabled && (side === "any" || teller.side === side));
}

export async function saveTellers(input: unknown): Promise<void> {
  if (!Array.isArray(input)) throw new TellerError("tellers must be a list");
  const known = new Map((await readTellers()).map((teller) => [`${teller.race}-${teller.gender}`, teller]));
  const rows = input.map((each) => {
    const { race, gender, flavor, enabled } = objectOf(each) ?? {};
    const teller = known.get(`${race}-${gender}`);
    if (!teller) throw new TellerError(`no teller ${race}-${gender}`);
    if (typeof enabled !== "boolean") throw new TellerError("enabled must be true or false");
    if (flavor !== null && !(typeof flavor === "string" && teller.flavors.includes(flavor))) {
      throw new TellerError(`${flavor} is not a flavor of ${race}-${gender}`);
    }
    return { race: teller.race, gender: teller.gender, flavor, enabled };
  });
  await withTeam(ALL_TEAMS, (client) =>
    client.query(
      `update "story_teller" t set "flavor" = n."flavor", "enabled" = n."enabled"
         from jsonb_to_recordset($1::jsonb) as n("race" text, "gender" text, "flavor" text, "enabled" boolean)
        where t."race" = n."race" and t."gender" = n."gender"`,
      [JSON.stringify(rows)],
    ),
  );
}
