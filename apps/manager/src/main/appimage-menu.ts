import {
  accessSync, constants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

const OWNER_KEY = 'X-Spoken-AppImage-Launcher'
const DESKTOP_ID = /^[a-z0-9][a-z0-9._-]*$/i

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

function writeDesktop(directory: string, file: string, entry: string, replace: boolean): void {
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

function desktopEntryExists(dataDir: string, desktopFile: string): boolean {
  const directory = join(dataDir, 'applications')
  return existsSync(directory) && readdirSync(directory)
    .some((name) => name === desktopFile || name.endsWith('-' + desktopFile))
}

function appImageDataDir({ XDG_DATA_HOME: dataHome }: NodeJS.ProcessEnv): string {
  return dataHome && isAbsolute(dataHome) ? dataHome : join(homedir(), '.local', 'share')
}

function ownedDesktopEntry(file: string): string | undefined {
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return
  const entry = readFileSync(file, 'utf8')
  if (desktopField(entry, OWNER_KEY) === 'true') return entry
}

export function updateAppImageMenuPath(desktopId: string, image: string, env = process.env): void {
  if (!DESKTOP_ID.test(desktopId) || !isAbsolute(image)) return
  const directory = join(appImageDataDir(env), 'applications')
  const file = join(directory, desktopId + '.desktop')
  const existing = ownedDesktopEntry(file)
  if (!existing) return

  const groups = existing.split(/(\r?\n)(?=\[)/)
  const index = groups.findIndex((group) => group.startsWith('[Desktop Entry]'))
  groups[index] = groups[index]!.replace(/^Exec=[^\r\n]*/m, () => desktopExec(image))
  const entry = groups.join('')
  if (entry !== existing && ownedDesktopEntry(file) === existing) writeDesktop(directory, file, entry, true)
}

export async function offerAppImageMenu(
  desktopId: string,
  userData: string,
  confirm: () => Promise<boolean>,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  const { APPIMAGE: image, APPDIR: appDir } = env
  if (platform !== 'linux' || !image || !appDir || !isAbsolute(image) || !isAbsolute(appDir) ||
      resolve(image) === join(appDir, 'AppRun') || !DESKTOP_ID.test(desktopId)) return

  const desktopFile = desktopId + '.desktop'
  const bundledEntry = join(appDir, desktopFile)
  const bundledIcon = join(appDir, '.DirIcon')
  if (!existsSync(bundledEntry) || !existsSync(bundledIcon) || !statSync(image).isFile()) return
  accessSync(image, constants.X_OK)

  const dataDir = appImageDataDir(env)
  const appsDir = join(dataDir, 'applications')
  const file = join(appsDir, desktopFile)
  const iconFolder = join(dataDir, desktopId)
  const icon = join(iconFolder, 'appimage-icon.png')
  const answered = join(userData, desktopId + '.appimage-menu-answered')
  const original = readFileSync(bundledEntry, 'utf8')
  const name = desktopField(original, 'Name')
  if (!name || desktopField(original, 'Type') !== 'Application') return

  const existing = existsSync(file) ? readFileSync(file, 'utf8') : undefined
  const owned = existing !== undefined && lstatSync(file).isFile() && desktopField(existing, OWNER_KEY) === 'true'
  const currentIcon = existing && desktopField(existing, 'Icon')
  const repair = existing !== undefined && lstatSync(file).isFile() && desktopField(existing, 'Name') === name &&
    currentIcon && isAbsolute(currentIcon) && !existsSync(currentIcon)

  if (!owned) {
    if (existsSync(answered) || (existing !== undefined && !repair)) return
    if (!repair) {
      const systemDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')
        .filter((dir) => isAbsolute(dir) && !resolve(dir).startsWith(resolve(appDir) + '/'))
      if ([dataDir, ...systemDirs].some((dir) => desktopEntryExists(dir, desktopFile))) return
    }
    if (!(await confirm())) {
      writeFileSync(answered, '')
      return
    }
  }

  const fields = [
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
  ]
  const entry = !owned && repair
    ? existing.replace(/^Icon=[^\r\n]*/m, () => 'Icon=' + desktopValue(icon))
    : fields.join('\n')
  if (!existsSync(icon) || existing !== entry) {
    mkdirSync(iconFolder, { recursive: true })
    copyFileSync(bundledIcon, icon)
    if (existing !== undefined && readFileSync(file, 'utf8') !== existing) return
    writeDesktop(appsDir, file, entry, existing !== undefined)
  }
  if (!owned) writeFileSync(answered, '')
}
