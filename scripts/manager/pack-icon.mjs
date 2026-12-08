// A pack's icon: the file its .toc's IconTexture names, which the game's AddOns list shows and
// index-v2.json points the Manager at. A team's admin may set their own on the site (pack_icon),
// which their release writes over the default.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The icon's path inside `folder`, `/`-separated, from the .toc's text; null when it names none
 * there. The client takes a texture path without its extension as a .tga.
 */
export function iconPath(toc, folder) {
  const value = /^## IconTexture:\s*(.+?)\s*$/m.exec(toc)?.[1];
  if (!value) return null;
  const prefix = `interface\\addons\\${folder.toLowerCase()}\\`;
  if (!value.toLowerCase().startsWith(prefix)) return null;
  const path = value.slice(prefix.length).split("\\").join("/");
  if (path === "" || path.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return /\.[A-Za-z]+$/.test(path) ? path : `${path}.tga`;
}

/**
 * The icon `teamId`'s admin set for `section` in `lang`, or null. Releases connect as the owner,
 * which row-level security does not bind, so the team is named.
 */
export async function teamIcon(db, teamId, lang, section) {
  const { rows } = await db.query(
    `select "tga" from "pack_icon" where "teamId" = $1 and "lang" = $2 and "section" = $3`,
    [teamId, lang, section],
  );
  return rows[0]?.tga ?? null;
}

export async function applyIcon(distDir, folders, tga) {
  for (const folder of folders) {
    const toc = await readFile(join(distDir, folder, `${folder}.toc`), "utf8");
    const path = iconPath(toc, folder);
    // A pack whose .toc names no icon of its own would ship the team's nowhere the game looks.
    if (!path) throw new Error(`${folder}.toc names no icon inside ${folder}`);
    await writeFile(join(distDir, folder, ...path.split("/")), tga);
  }
}
