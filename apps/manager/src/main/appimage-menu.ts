import {
  accessSync, constants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

const OWNER_KEY = 'X-Spoken-AppImage-Launcher'
const DESKTOP_ID = 'spoken-manager'
const DESKTOP_FILE = DESKTOP_ID + '.desktop'

function desktopValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r/g, '\\r').replace(/\n/g, '\\n')
}

function desktopExec(path: string): string {
  // The desktop parser unescapes the string before parsing the quoted Exec command.
  return 'Exec=' + desktopValue('"' + path.replace(/["\x60$\\]/g, '\\$&').replace(/%/g, '%%') + '"') + ' %U'
}

function desktopField(entry: string, key: string): string | undefined {
  return entry.split(/\r?\n(?=\[)/)
    .find((group) => group.startsWith('[Desktop Entry]'))
    ?.split(/\r?\n/).find((line) => line.startsWith(key + '='))?.slice(key.length + 1)
}

function writeDesktop(file: string, entry: string, replace: boolean): void {
  const directory = dirname(file)
  mkdirSync(directory, { recursive: true })
  const staging = mkdtempSync(join(directory, '.appimage-menu-'))
  try {
    const temp = join(staging, 'entry')
    writeFileSync(temp, entry)
    if (replace) renameSync(temp, file)
    else linkSync(temp, file)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function desktopEntryExists(dataDir: string): boolean {
  const directory = join(dataDir, 'applications')
  return existsSync(directory) && readdirSync(directory)
    .some((name) => name === DESKTOP_FILE || name.endsWith('-' + DESKTOP_FILE))
}

function appImageDataDir({ XDG_DATA_HOME: dataHome }: NodeJS.ProcessEnv): string {
  return dataHome && isAbsolute(dataHome) ? dataHome : join(homedir(), '.local', 'share')
}

function launcherFile(env: NodeJS.ProcessEnv): string {
  return join(appImageDataDir(env), 'applications', DESKTOP_FILE)
}

function ownedDesktopEntry(file: string): string | undefined {
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return
  const entry = readFileSync(file, 'utf8')
  if (desktopField(entry, OWNER_KEY) === 'true') return entry
}

export function updateAppImageMenuPath(image: string, env = process.env): void {
  if (!isAbsolute(image)) return
  const file = launcherFile(env)
  const existing = ownedDesktopEntry(file)
  if (!existing) return

  const entry = existing.replace(/^Exec=[^\r\n]*/m, () => desktopExec(image))
  if (entry !== existing && ownedDesktopEntry(file) === existing) writeDesktop(file, entry, true)
}

export async function offerAppImageMenu(
  userData: string,
  confirm: () => Promise<boolean>,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  const { APPIMAGE: image, APPDIR: appDir } = env
  if (platform !== 'linux' || !image || !appDir || !isAbsolute(image) || !isAbsolute(appDir) ||
      resolve(image) === join(appDir, 'AppRun')) return

  const bundledEntry = join(appDir, DESKTOP_FILE)
  const bundledIcon = join(appDir, '.DirIcon')
  if (!existsSync(bundledEntry) || !existsSync(bundledIcon) || !statSync(image).isFile()) return
  accessSync(image, constants.X_OK)

  const dataDir = appImageDataDir(env)
  const file = launcherFile(env)
  const iconFolder = join(dataDir, DESKTOP_ID)
  const icon = join(iconFolder, 'appimage-icon.png')
  const answered = join(userData, DESKTOP_ID + '.appimage-menu-answered')
  const original = readFileSync(bundledEntry, 'utf8')
  const name = desktopField(original, 'Name')
  if (!name || desktopField(original, 'Type') !== 'Application') return

  const existing = ownedDesktopEntry(file)
  if (existing === undefined) {
    if (existsSync(answered)) return
    const systemDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')
      .filter((dir) => isAbsolute(dir) && !resolve(dir).startsWith(resolve(appDir) + '/'))
    if ([dataDir, ...systemDirs].some((dir) => desktopEntryExists(dir))) return
    const add = await confirm()
    writeFileSync(answered, '')
    if (!add) return
  }

  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=' + name,
    desktopExec(image),
    'Icon=' + desktopValue(icon),
    'Terminal=false',
    ...['Comment', 'Categories', 'StartupWMClass'].flatMap((key) => {
      const value = desktopField(original, key)
      return value ? [key + '=' + value] : []
    }),
    OWNER_KEY + '=true',
    ''
  ].join('\n')
  if (!existsSync(icon) || existing !== entry) {
    if (existing !== undefined && ownedDesktopEntry(file) !== existing) return
    mkdirSync(iconFolder, { recursive: true })
    copyFileSync(bundledIcon, icon)
    writeDesktop(file, entry, existing !== undefined)
  }
}
