/**
 * The pack icons official teams ship today, made into pack_icon rows, so their release cards show
 * them and they ship at the size uploads do. The art is the repo's badged 512px artwork, each
 * language's own, English's unbadged.
 */
import "server-only";

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ALL_TEAMS, withTeam } from "@/lib/db";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { RELEASE_SECTIONS, type ReleaseSection } from "@/lib/releases/sections";

import { iconFromSource } from "./source";

const ART: Record<ReleaseSection, (badge: string) => string> = {
  quests: (badge) => `pipelines/quests/assets/icon/spoken-quests${badge}-512.png`,
  places: (badge) => `pipelines/places/assets/spoken-zones${badge}-512.png`,
  readables: (badge) => `pipelines/readables/assets/spoken-books${badge}-512.png`,
  bosses: (badge) => `pipelines/bosses/assets/spoken-bosses${badge}-512.png`,
};

export const artPath = (section: ReleaseSection, lang: Lang) => ART[section](lang === BASE_LANG ? "" : `-${lang}`);

export type Backfilled = { slug: string; lang: Lang; section: ReleaseSection; path: string };

/**
 * Gives every official team's section, in each language it voices, the art the repo has for it,
 * where the team has set no icon. An icon a team set stays. With `dryRun` nothing is written; the
 * result is what would be. `team` limits it to one team, by id.
 */
export async function backfillPackIcons(root: string, { dryRun = false, team }: { dryRun?: boolean; team?: string } = {}) {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<{ id: string; slug: string; lang: Lang; section: ReleaseSection }>(
      `select t."id", t."slug", tl."lang", s."section"
         from "team" t join "team_language" tl on tl."teamId" = t."id" cross join unnest($1::text[]) s("section")
        where t."official" and t."deletingAt" is null and ($2::uuid is null or t."id" = $2)
          and not exists (select 1 from "pack_icon" p where p."teamId" = t."id" and p."lang" = tl."lang" and p."section" = s."section")
        order by t."slug", tl."lang", s."section"`,
      [RELEASE_SECTIONS, team ?? null],
    );
    const done: Backfilled[] = [];
    for (const row of rows) {
      const path = artPath(row.section, row.lang);
      if (!existsSync(join(root, path))) continue;
      const source = readFileSync(join(root, path));
      const tga = iconFromSource(source);
      if (!dryRun) {
        await client.query(
          `insert into "pack_icon" ("teamId", "lang", "section", "tga", "source") values ($1, $2, $3, $4, $5)
           on conflict ("teamId", "lang", "section") do nothing`,
          [row.id, row.lang, row.section, Buffer.from(tga), source],
        );
      }
      done.push({ slug: row.slug, lang: row.lang, section: row.section, path });
    }
    return done;
  });
}
