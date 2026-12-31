// The campfire stories' tables, read only: the site is what writes them (apps/web/src/lib/stories).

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
