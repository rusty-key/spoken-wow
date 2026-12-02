// What the window may ask the main process to open. No electron imports, so it can be tested.
import fs from 'node:fs'
import path from 'node:path'
import { isDonationUrl } from '../shared/donation'
import { isInside } from './guard'

// curseforge.com and www.curseforge.com carry the project links of a release, authors.curseforge.com
// the page a pack too big for the API is uploaded on; github.com a repo's; spoken.quest the site's pages.
const EXTERNAL_HOSTS = new Set(['spoken.quest', 'github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com', 'curseforge.com', 'www.curseforge.com', 'authors.curseforge.com'])

/**
 * Only plain https links to the site's, GitHub's and CurseForge's own hosts, or a team's donation page: no other scheme,
 * no credentials, no odd port.
 */
export function isAllowedExternalUrl(value: unknown): boolean {
  if (isDonationUrl(value)) return true
  if (typeof value !== 'string' || value.length > 2048) return false
  let u: URL
  try {
    u = new URL(value)
  } catch {
    return false
  }
  return u.protocol === 'https:' && EXTERNAL_HOSTS.has(u.hostname) && u.username === '' && u.password === '' && (u.port === '' || u.port === '443')
}

/** A path inside one of the folders the window may open in Explorer. */
export function isAllowedOpenPath(value: unknown, roots: readonly string[]): boolean {
  if (typeof value !== 'string' || value === '' || value.includes('\0') || value.length > 2048) return false
  if (!path.isAbsolute(value)) return false
  return roots.some((r) => r !== '' && isInside(r, value))
}

// Folders macOS opens as a program or plug-in instead of showing them in Finder.
const MAC_BUNDLE = /\.(app|appex|bundle|framework|kext|mdimporter|plugin|prefpane|qlgenerator|saver|xpc)$/i

/**
 * The folder to open in Explorer: inside one of `roots`, and a directory. A file is never opened
 * (the shell would run it), and neither is a link to one. On macOS an app is a folder too, so a
 * bundle is refused as well.
 */
export async function openableDirectory(value: unknown, roots: readonly string[], platform: NodeJS.Platform = process.platform): Promise<string> {
  if (!isAllowedOpenPath(value, roots)) throw new Error('That folder cannot be opened from here')
  const target = path.resolve(value as string)
  let st: fs.Stats
  try {
    st = await fs.promises.stat(target)
  } catch {
    throw new Error('That folder does not exist')
  }
  if (!st.isDirectory()) throw new Error('Only folders can be opened from here')
  if (platform === 'darwin' && MAC_BUNDLE.test(path.basename(await fs.promises.realpath(target)))) {
    throw new Error('Only folders can be opened from here')
  }
  return target
}

/**
 * A zip to show in Explorer or Finder: a regular `.zip` file under `dir`. Showing selects the file
 * without opening it, and nothing outside `dir` can be asked for.
 */
export async function revealableZip(value: unknown, dir: string): Promise<string> {
  if (!isAllowedOpenPath(value, [dir]) || !(value as string).toLowerCase().endsWith('.zip')) throw new Error('That file cannot be shown from here')
  const target = path.resolve(value as string)
  let st: fs.Stats
  try {
    st = await fs.promises.lstat(target)
  } catch {
    throw new Error('That zip is gone. Zip the pack again.')
  }
  if (!st.isFile()) throw new Error('That file cannot be shown from here')
  return target
}
