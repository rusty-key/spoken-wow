// The Developers.lua a team's release ships: the repo's list, then the characters an official
// team's admin approved on the site. A character waiting for removal still ships until it is approved.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { DEVELOPER_LIST } from "../lib/packs.mjs";

// The schema checks it too: anything else here would be Lua the pack runs.
const GUID = /^Player-[0-9]+-[0-9A-F]{8}$/;

/** `repoText` unchanged when `guids` is empty, so a team with none ships the repo's file. */
export function developerList(repoText, guids) {
  if (guids.length === 0) return repoText;
  for (const guid of guids) if (!GUID.test(guid)) throw new Error(`${JSON.stringify(guid)} is not a GUID`);
  const lines = [...guids].sort().map((guid) => `    "${guid}",`);
  return `${repoText}
-- Approved by the team on spoken.quest.
for _, guid in ipairs({
${lines.join("\n")}
}) do
    SpokenDeveloperCharacters[guid] = true
end
`;
}

/** Releases connect as the owner, which row-level security does not bind, so the team is named. */
export async function shippedGuids(db, team) {
  const { rows } = await db.query(
    `select "guid" from "developer_character" where "teamId" = $1 and "status" in ('approved', 'removing') order by "guid"`,
    [team],
  );
  return rows.map((row) => row.guid);
}

/**
 * Writes `out` for `team` ({ id, official }) and returns its path. A team that is not official
 * ships the repo's list: its admin is no one Spoken appointed, and the site owner's review of its
 * release shows takes, not this list.
 */
export async function writeDeveloperList(db, { root, team, out }) {
  const guids = team.official ? await shippedGuids(db, team.id) : [];
  const text = developerList(await readFile(join(root, DEVELOPER_LIST), "utf8"), guids);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, text);
  return out;
}
