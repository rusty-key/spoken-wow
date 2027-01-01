// Which campfire story clips a sound pack holds. Sounds/, the lookup and the site's count of what a
// release would send all ask here: a clip one of them keeps and another drops fails the build.

import { BASE_LOCALE } from "./locales.mjs";

/**
 * SQL for every clip the current stories have, as `"lineId", "story", "key", "teller"`: each said or
 * yelled line once per enabled teller of its side (apps/web/src/lib/stories/clips.ts clipsOf). A
 * story archived, a line cut from one or a teller switched off leaves its takes current.
 */
export const storyClipsSql = () => `select 'st:' || v."storyId" || ':' || (l."line"->>'id') || ':' || t."race" || '-' || t."gender" as "lineId",
         v."storyId" as "story", l."line"->>'id' as "key", t."race" || '-' || t."gender" as "teller"
    from "story_version" v
    join "story" s on s."id" = v."storyId" and s."archivedAt" is null
    cross join lateral jsonb_array_elements(v."doc"->'parts') p("part")
    cross join lateral jsonb_array_elements(p."part"->'lines') l("line")
    join "story_teller" t on t."enabled" and v."doc"->>'teller' in ('any', t."side")
   where v."isCurrent" and v."lang" = '${BASE_LOCALE}' and coalesce(l."line"->>'say', l."line"->>'yell') is not null`;
