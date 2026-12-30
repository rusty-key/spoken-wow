import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'vitest'
import { offerAppImageMenu, updateAppImageMenuPath } from '../src/main/appimage-menu'
import { ManagerUpdater } from '../src/main/updater'

// Windows paths hold backslashes, which the launcher's Exec line escapes.
describe.skipIf(process.platform === 'win32')('AppImage application menu', () => {
  const id = 'spoken-manager'
  let root: string
  let dataDir: string
  let userData: string
  let appsDir: string
  let desktop: string
  let env: NodeJS.ProcessEnv
  let prompts: number
  let accept: boolean

  function offer(platform: NodeJS.Platform = 'linux'): Promise<void> {
    return offerAppImageMenu(id, userData, async () => {
      prompts += 1
      return accept
    }, env, platform)
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'appimage-menu-test-'))
    dataDir = join(root, 'data')
    userData = join(root, 'profile')
    appsDir = join(dataDir, 'applications')
    desktop = join(appsDir, id + '.desktop')
    const appDir = join(root, 'mount')
    const image = join(root, 'App Image 100% $test.AppImage')
    mkdirSync(appDir)
    mkdirSync(userData)
    writeFileSync(image, '', { mode: 0o755 })
    writeFileSync(join(appDir, '.DirIcon'), 'icon bytes')
    writeFileSync(join(appDir, id + '.desktop'),
      '[Desktop Entry]\nType=Application\nName=Test App\nExec=AppRun --no-sandbox %U\nCategories=Utility;\nStartupWMClass=Test App\n')
    env = { APPIMAGE: image, APPDIR: appDir, XDG_DATA_HOME: dataDir, XDG_DATA_DIRS: join(root, 'system') }
    prompts = 0
    accept = true
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('registers the real AppImage and a persistent icon after one confirmation', async () => {
    await offer()
    const entry = readFileSync(desktop, 'utf8')
    assert.ok(entry.includes('Name=Test App\n'))
    assert.ok(entry.includes('Exec="' + root + '/App Image 100%% \\\\$test.AppImage" %U\n'))
    const icon = join(dataDir, id, 'appimage-icon.png')
    assert.ok(entry.includes('Icon=' + icon + '\n'))
    assert.equal(readFileSync(icon, 'utf8'), 'icon bytes')
    assert.ok(entry.includes('StartupWMClass=Test App\n'))

    const update = join(root, 'Updated AppImage')
    renameSync(env.APPIMAGE!, update)
    env.APPIMAGE = update
    await offer()
    assert.equal(prompts, 1)
    assert.ok(readFileSync(desktop, 'utf8').includes('Exec="' + update + '" %U\n'))
    assert.deepEqual(readdirSync(appsDir), [id + '.desktop'])
  })

  it('remembers Skip across launches without writing a menu entry', async () => {
    accept = false
    await offer()
    accept = true
    await offer()
    assert.equal(prompts, 1)
    assert.equal(existsSync(desktop), false)
  })

  it('remembers Add when writing the launcher fails', async () => {
    mkdirSync(dataDir)
    const iconDir = join(dataDir, id)
    writeFileSync(iconDir, 'blocks creation of the icon directory')
    await assert.rejects(offer(), { code: 'EEXIST' })
    assert.ok(existsSync(join(userData, id + '.appimage-menu-answered')))

    renameSync(iconDir, join(root, 'blocked-directory'))
    await offer()
    assert.equal(prompts, 1)
    assert.equal(existsSync(desktop), false)
  })

  it('updates the owned launcher when an install on quit renames the AppImage', async () => {
    await offer()
    const before = readFileSync(desktop, 'utf8')
    const handlers: Record<string, (arg: unknown) => void> = {}
    const updater = new ManagerUpdater({
      isPackaged: true,
      appVersion: '0.4.0',
      autoUpdateManager: () => true,
      send: () => undefined,
      platform: 'linux',
      env,
      onAppImageFilenameUpdated: (image) => updateAppImageMenuPath(id, image, env),
      loadUpdater: async () => ({
        setFeedURL: () => undefined,
        autoDownload: true,
        autoInstallOnAppQuit: true,
        logger: null,
        on: (event, listener) => { handlers[event] = listener as (arg: unknown) => void },
        checkForUpdates: async () => undefined,
        quitAndInstall: () => undefined
      })
    })
    await updater.start()
    const updatedImage = join(root, 'Spoken Manager 0.4.1 100%.AppImage')
    renameSync(env.APPIMAGE!, updatedImage)
    handlers['appimage-filename-updated']?.(updatedImage)
    assert.equal(readFileSync(desktop, 'utf8'),
      before.replace(/^Exec=.*$/m, `Exec="${root}/Spoken Manager 0.4.1 100%%.AppImage" %U`))
    assert.equal(prompts, 1)

    const external = '[Desktop Entry]\nName=Test App\nExec=/my/wrapper %U\n'
    writeFileSync(desktop, external)
    handlers['appimage-filename-updated']?.(updatedImage)
    assert.equal(readFileSync(desktop, 'utf8'), external)
  })

  it('leaves externally registered launchers in place', async () => {
    mkdirSync(appsDir, { recursive: true })
    const other = join(appsDir, 'appimagekit-abcdef-' + id + '.desktop')
    writeFileSync(other, '[Desktop Entry]\nName=Test App\nExec=/some/other/app\n')
    await offer()
    assert.equal(prompts, 0)
    assert.deepEqual(readdirSync(appsDir), ['appimagekit-abcdef-' + id + '.desktop'])
  })

  it('leaves an external launcher with a missing icon alone', async () => {
    mkdirSync(appsDir, { recursive: true })
    const entry = '[Desktop Entry]\nName=Test App\nExec=/my/wrapper %U\nIcon=' + join(root, 'missing.png') + '\n'
    writeFileSync(desktop, entry)
    await offer()
    assert.equal(prompts, 0)
    assert.equal(readFileSync(desktop, 'utf8'), entry)
    assert.equal(existsSync(join(dataDir, id)), false)
  })

  it('skips native and extracted launches', async () => {
    await offer('win32')
    env.APPIMAGE = join(env.APPDIR!, 'AppRun')
    await offer()
    delete env.APPIMAGE
    await offer()
    assert.equal(prompts, 0)
    assert.equal(existsSync(desktop), false)
  })
})
