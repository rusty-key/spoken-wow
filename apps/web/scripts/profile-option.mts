/**
 * encode-takes.mts's and cut-pieces.mts's --team=<slug> --profile=<profile>: one team's takes in
 * a profile it does not ship yet. Without both, each team's own.
 */
import { ALL_TEAMS, queryIn, type TeamId } from "@/lib/db";
import { PROFILE } from "@/lib/takes/encode";

import { encodingKeySql, isProfile, PROFILES } from "../../../scripts/lib/encodings.mjs";

/** What a take row `t` is encoded as: in the profile $3 when given, else in its team's. */
export const KEY_SQL = encodingKeySql(`coalesce($3::text, (select tm."packProfile" from "team" tm where tm."id" = t."teamId"), '${PROFILE}')`, "t");

export async function profileOption(args: string[]): Promise<{ team: TeamId; profile: string } | null> {
  const value = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const slug = value("team");
  const profile = value("profile");
  if (!slug && !profile) return null;
  if (!slug || !profile) {
    console.error("--team and --profile go together: one team's takes in one profile");
    process.exit(2);
  }
  if (!isProfile(profile)) {
    console.error(`not a profile: ${profile} (one of ${PROFILES.join(", ")})`);
    process.exit(2);
  }
  const [row] = await queryIn<{ id: TeamId }>(ALL_TEAMS, `select "id" from "team" where "slug" = $1`, [slug]);
  if (!row) {
    console.error(`no team ${slug}`);
    process.exit(2);
  }
  return { team: row.id, profile };
}
