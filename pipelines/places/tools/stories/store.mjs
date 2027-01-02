// The campfire stories' tables, read only: the site is what writes them (apps/web/src/lib/stories).

import { releaseClipsSql } from "../../../lib/release-team.mjs";
import { storyClipsSql } from "../../../lib/stories.mjs";
import { isEnabled, query, close } from "../voice/db.mjs";

export { close };

export function requireDatabase(tool) {
  if (!isEnabled()) throw new Error(`${tool} reads the story tables: set DATABASE_URL`);
}

/**
 * Every version of every story that is not archived, as { story, lang, version, isCurrent, doc }: by
 * story and language, newest first. The older ones are for their wordings.
 */
export async function readVersions() {
  const { rows } = await query(
    `select v."storyId" as "story", v."lang", v."version", v."isCurrent", v."doc"
       from "story_version" v join "story" s on s."id" = v."storyId"
      where s."archivedAt" is null
      order by v."storyId", v."lang", v."version" desc`,
  );
  return rows;
}

/**
 * What a pack in `lang` holds: `clips`, the release team's live clips of the current stories, and
 * `unvoiced`, how many clips each story has with no take, for the stories in the pack.
 */
export async function readClips(lang) {
  const { rows } = await query(
    `select s."story", s."key", s."teller", c."file", c."durationSec", c."wordTimes"
       from (${storyClipsSql()}) s
       left join ${releaseClipsSql("'stories'", "$1")} c on c."lineId" = s."lineId"
      order by s."lineId"`,
    [lang],
  );
  const clips = rows.filter((row) => row.file !== null).map((row) => ({ ...row, durationSec: Number(row.durationSec) }));
  const told = new Set(clips.map((clip) => clip.story));
  const counts = new Map();
  for (const { story, file } of rows) {
    if (file === null && told.has(story)) counts.set(story, (counts.get(story) ?? 0) + 1);
  }
  return { clips, unvoiced: [...counts].map(([story, count]) => ({ story, count })) };
}
