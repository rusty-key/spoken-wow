import "server-only";

import { withTeam } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import type { TeamId } from "@/lib/teams/store";

export async function packDonation(team: TeamId, lang: Lang): Promise<string | null> {
  return withTeam(team, async (client) => {
    const { rows } = await client.query<{ url: string }>(
      `select "url" from "pack_donation" where "teamId" = $1 and "lang" = $2`,
      [team, lang],
    );
    return rows[0]?.url ?? null;
  });
}

/** `url` is donationUrl's; null removes the link. */
export async function setPackDonation(team: TeamId, lang: Lang, url: string | null, by: string): Promise<void> {
  await withTeam(team, (client) =>
    url === null
      ? client.query(`delete from "pack_donation" where "teamId" = $1 and "lang" = $2`, [team, lang])
      : client.query(
          `insert into "pack_donation" ("teamId", "lang", "url", "updatedBy") values ($1, $2, $3, $4)
           on conflict ("teamId", "lang")
           do update set "url" = excluded."url", "updatedBy" = excluded."updatedBy", "updated" = now()`,
          [team, lang, url, by],
        ),
  );
}
