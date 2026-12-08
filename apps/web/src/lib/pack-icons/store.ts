/**
 * The icons a team's admin sets for its packs, one per section and language. A section with none
 * ships its default icon.
 */
import "server-only";

import { withTeam } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import type { ReleaseSection } from "@/lib/releases/sections";
import type { TeamId } from "@/lib/teams/store";

/** Each section's icon file, base64, for the sections that have one. */
export type PackIcons = Partial<Record<ReleaseSection, string>>;

export async function packIcons(team: TeamId, lang: Lang): Promise<PackIcons> {
  return withTeam(team, async (client) => {
    const { rows } = await client.query<{ section: ReleaseSection; tga: Buffer }>(
      `select "section", "tga" from "pack_icon" where "teamId" = $1 and "lang" = $2`,
      [team, lang],
    );
    return Object.fromEntries(rows.map((row) => [row.section, row.tga.toString("base64")]));
  });
}

/** `tga` is the game file, `source` the PNG it was made from. */
export async function setPackIcon(
  team: TeamId,
  lang: Lang,
  section: ReleaseSection,
  { tga, source }: { tga: Uint8Array; source: Uint8Array },
  by: string,
): Promise<void> {
  await withTeam(team, (client) =>
    client.query(
      `insert into "pack_icon" ("teamId", "lang", "section", "tga", "source", "updatedBy") values ($1, $2, $3, $4, $5, $6)
       on conflict ("teamId", "lang", "section")
       do update set "tga" = excluded."tga", "source" = excluded."source", "updatedBy" = excluded."updatedBy", "updated" = now()`,
      [team, lang, section, Buffer.from(tga), Buffer.from(source), by],
    ),
  );
}

export async function clearPackIcon(team: TeamId, lang: Lang, section: ReleaseSection): Promise<void> {
  await withTeam(team, (client) =>
    client.query(`delete from "pack_icon" where "teamId" = $1 and "lang" = $2 and "section" = $3`, [team, lang, section]),
  );
}
