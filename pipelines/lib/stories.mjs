// Which campfire story clips a sound pack holds. Sounds/, the lookup and the site's count of what a
// release would send all ask here: a clip one of them keeps and another drops fails the build.

import { BASE_LOCALE } from "./locales.mjs";

/** SQL to join after a "story_version" `v`: its lines as `l."line"`. */
export const STORY_LINES = `cross join lateral jsonb_array_elements(v."doc"->'parts') p("part")
    cross join lateral jsonb_array_elements(p."part"->'lines') l("line")`;

/** SQL for what such a line says aloud, null for an emote. */
export const SPOKEN_WORDS = `coalesce(l."line"->>'say', l."line"->>'yell')`;

/**
 * SQL for every clip the current stories have, as `"lineId", "story", "key", "teller"`: each said or
 * yelled line once per enabled teller of its side (apps/web/src/lib/stories/clips.ts clipsOf). A
 * story archived, a line cut from one or a teller switched off leaves its takes current.
 */
export const storyClipsSql = () => `select 'st:' || v."storyId" || ':' || (l."line"->>'id') || ':' || t."race" || '-' || t."gender" as "lineId",
         v."storyId" as "story", l."line"->>'id' as "key", t."race" || '-' || t."gender" as "teller"
    from "story_version" v
    join "story" s on s."id" = v."storyId" and s."archivedAt" is null
    ${STORY_LINES}
    join "story_teller" t on t."enabled" and v."doc"->>'teller' in ('any', t."side")
   where v."isCurrent" and v."lang" = '${BASE_LOCALE}' and ${SPOKEN_WORDS} is not null`;

/** SQL true when `lineId` (a column reference) is such a clip. */
export const isStoryClipSql = (lineId) => `${lineId} in (select s."lineId" from (${storyClipsSql()}) s)`;
