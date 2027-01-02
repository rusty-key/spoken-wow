/** The icons official teams ship today, from the repo's badged 512px artwork, as pack_icon rows. */
import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ALL_TEAMS, withTeam } from "@/lib/db";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { RELEASE_SECTIONS, type ReleaseSection } from "@/lib/releases/sections";

import { iconFromSource } from "./source";

const ART: Record<ReleaseSection, string> = {
  quests: "pipelines/quests/assets/icon/spoken-quests",
  places: "pipelines/places/assets/spoken-zones",
  readables: "pipelines/readables/assets/spoken-books",
  bosses: "pipelines/bosses/assets/spoken-bosses",
  stories: "pipelines/stories/assets/spoken-stories",
};

/** The file's bytes; null when the repo has no art there. */
function art(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Sets the repo's art wherever an official team has no icon; an icon a team set stays. With
 * `dryRun`, writes nothing and returns what it would set. `team` limits it to one team id.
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
    const done = [];
    for (const row of rows) {
      const path = `${ART[row.section]}${row.lang === BASE_LANG ? "" : `-${row.lang}`}-512.png`;
      const source = art(join(root, path));
      if (!source) continue;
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
