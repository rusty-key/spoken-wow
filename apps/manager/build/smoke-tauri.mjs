import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const binary = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target', 'debug/spoken-manager-tauri-preview')
const liveCatalog = process.env.SPOKEN_TAURI_SMOKE_LIVE_CATALOG === '1'
const liveJobs = process.env.SPOKEN_TAURI_SMOKE_LIVE_JOBS === '1'
const livePacks = process.env.SPOKEN_TAURI_SMOKE_LIVE_PACKS === '1'
function managedWindows() {
  return execFileSync('xprop', ['-root', '_NET_CLIENT_LIST'], { encoding: 'utf8' }).match(/0x[\da-f]+/gi) ?? []
}

const local = createServer().listen(0, '127.0.0.1')
await once(local, 'listening')
const host = '127.0.0.1:' + local.address().port
local.close()

const home = mkdtempSync(join(tmpdir(), 'spoken-tauri-smoke-'))
const root = join(home, 'Games/World of Warcraft/_forever_')
const addons = join(root, 'Interface/AddOns')
for (const [folder, version] of [['Spoken', '3.123.456'], ['SpokenZonesAudio', '2.123.456']]) {
  mkdirSync(join(addons, folder), { recursive: true })
  writeFileSync(join(addons, folder, `${folder}.toc`), `## Version: ${version}\n`)
}
writeFileSync(join(root, '.build.info'), 'Product|Version\nwow_forever|1.60.0\n')
const config = join(home, 'config')
const appConfig = join(config, 'one.rusty.spoken.manager.tauri-preview')
const manualRoot = join(home, 'Custom/_classic_era_')
mkdirSync(join(manualRoot, 'Interface'), { recursive: true })
mkdirSync(appConfig, { recursive: true })
writeFileSync(join(appConfig, 'game-folders.json'), JSON.stringify({ classic: manualRoot }))
writeFileSync(join(appConfig, 'settings.json'), JSON.stringify({ checkOnStart: false }))
writeFileSync(join(appConfig, 'github-releases.json'), JSON.stringify({
  fetchedAt: '2026-01-01T00:00:00Z',
  pages: [{ releases: [{
    tag_name: 'spoken/v3.123.457',
    assets: [{ name: 'Spoken-3.123.457.zip', size: 20, browser_download_url: 'https://github.com/example.zip' }]
  }] }]
}))
const env = {
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: config,
  XDG_DATA_HOME: join(home, 'data'),
  XDG_CACHE_HOME: join(home, 'cache'),
  WINEPREFIX: '',
  ...(liveCatalog ? {} : {
    HTTPS_PROXY: 'http://127.0.0.1:1',
    https_proxy: 'http://127.0.0.1:1',
    NO_PROXY: '',
    no_proxy: ''
  }),
  GDK_BACKEND: 'x11'
}
const wm = spawn('openbox', { stdio: 'inherit' })
const startPreview = () => spawn(binary, {
  stdio: 'inherit',
  env: { ...env, WEBKIT_INSPECTOR_HTTP_SERVER: host }
})
let preview = startPreview()

async function waitFor(label, check, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (preview.exitCode !== null || preview.signalCode) throw new Error('Preview exited during ' + label)
    const result = await check()
    if (result) return result
    await sleep(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

let socket
async function connectInspector() {
  const path = await waitFor('WebKit', async () => {
    const page = await fetch('http://' + host).catch(() => null)
    return page && (await page.text()).match(/\/socket\/\d+\/\d+\/WebPage/)?.[0]
  })
  socket = new WebSocket('ws://' + host + path)
  let targetId
  let id = 0
  const pending = new Map()
  socket.onmessage = ({ data }) => {
    const event = JSON.parse(data)
    if (event.method === 'Target.targetCreated') targetId = event.params.targetInfo.targetId
    if (event.method === 'Target.dispatchMessageFromTarget') {
      const reply = JSON.parse(event.params.message)
      pending.get(reply.id)?.(reply)
      pending.delete(reply.id)
    }
  }
  await waitFor('the page target', () => targetId)

  // WebKit multiplexes the page and worker inspectors over one socket.
  async function evaluate(expression) {
    const message = JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })
    const result = new Promise(resolve => pending.set(id, resolve))
    socket.send(JSON.stringify({ id, method: 'Target.sendMessageToTarget', params: { targetId, message } }))
    const reply = await result
    if (reply.error || reply.result.wasThrown) throw new Error(JSON.stringify(reply))
    return reply.result.result.value
  }

  return evaluate
}

try {
  let evaluate = await connectInspector()
  const button = 'document.querySelectorAll(".win-btn")[1]'
  const size = 'JSON.stringify([innerWidth, innerHeight])'
  await waitFor('the Manager title bar', () => managedWindows().length === 1 && evaluate(button + ' !== undefined'))
  await waitFor('the discovered Forever install', () => evaluate(
    'Boolean(document.querySelector(\'.strip-tile[aria-label="WoW: Forever"]\'))'
  ))
  await evaluate('void window.manager.snapshot().then(({ games }) => window.discoveredGames = games)')
  await waitFor('the real game path and version', () => evaluate(
    `window.discoveredGames?.some(game => game.root === ${JSON.stringify(root)} && game.gameVersion === '1.60.0')`
  ))
  await waitFor('the saved manual folder', () => evaluate(
    `window.discoveredGames?.some(game => game.root === ${JSON.stringify(manualRoot)} && game.source === 'manual')`
  ))
  await evaluate('void window.manager.statuses(window.discoveredGames.find(game => game.flavor === "forever").id).then(list => window.installed = list, error => window.statusError = String(error))')
  await waitFor('the status response', () => evaluate('Boolean(window.installed || window.statusError)'))
  const statusError = await evaluate('window.statusError')
  if (statusError) throw new Error(statusError)
  await waitFor('the installed addon and legacy voice pack', () => evaluate(
    'window.installed?.some(s => s.productId === "spoken" && s.installedVersion === "3.123.456") && window.installed.some(s => s.productId === "places-audio" && s.installedVersion === "2.123.456" && s.installedFolders.includes("SpokenZonesAudio"))'
  ))
  await waitFor('the installed addon version in the view', () => evaluate('document.body.innerText.includes("3.123.456")'))
  await waitFor('the update from the cached release list in the view', () => evaluate('document.body.innerText.includes("3.123.457")'))
  await evaluate('void window.manager.refreshCatalog(true).then(catalog => window.refreshedCatalog = catalog, error => window.catalogError = String(error))')
  await waitFor('the refreshed release catalog', () => evaluate('Boolean(window.refreshedCatalog || window.catalogError)'))
  const catalogError = await evaluate('window.catalogError')
  if (catalogError) throw new Error(catalogError)
  if (liveCatalog) {
    await waitFor('the live GitHub and signed voice pack releases', () => evaluate(
      '!window.refreshedCatalog?.offline && window.refreshedCatalog?.releases.spoken?.[0]?.tag.startsWith("spoken/") && window.refreshedCatalog?.releases["places-audio"]?.[0]?.tag.startsWith("channel/")'
    ))
    await evaluate('void window.manager.statuses(window.discoveredGames.find(game => game.flavor === "forever").id).then(list => window.refreshedStatuses = list)')
    await waitFor('the voice pack update from the channel', () => evaluate(
      'window.refreshedStatuses?.some(s => s.productId === "places-audio" && s.state === "update-available" && s.latest?.tag.startsWith("channel/"))'
    ))
  } else {
    await waitFor('the offline catalog retained after a failed refresh', () => evaluate(
      'window.refreshedCatalog?.offline && window.refreshedCatalog?.releases.spoken?.[0]?.version === "3.123.457"'
    ))
  }
  if (liveJobs || livePacks) {
    await evaluate('window.smokeJobs = []; window.manager.onJob(job => { window.smokeJobs.push(job); if (window.cancelOnDownload && job.phase === "downloading") { window.cancelOnDownload = false; void window.manager.cancel(job.jobId) } }); window.manualGameId = window.discoveredGames.find(g => g.source === "manual").id; window.foreverGameId = window.discoveredGames.find(g => g.flavor === "forever").id; true')
    const run = async (label, expression, terminalPhase = 'done') => {
      await evaluate(`window.smokeJobs = []; window.smokeFailure = null; void (${expression}).catch(e => window.smokeFailure = String(e))`)
      const terminal = await waitFor(label, () => evaluate(
        'window.smokeFailure || window.smokeJobs.find(j => ["done","error","cancelled"].includes(j.phase))'
      ), 360)
      if (terminal.phase !== terminalPhase) throw new Error(label + ' failed: ' + (terminal.message ?? terminal))
      return evaluate('window.smokeJobs')
    }
    if (liveJobs) {
      const releases = await evaluate('window.refreshedCatalog.releases.spoken.filter(r => !r.prerelease).map(r => r.version)')
      if (releases.length < 2) throw new Error('The ZIP smoke needs two stable Spoken releases.')
      const [latest, previous] = releases
      const manualAddons = join(manualRoot, 'Interface/AddOns')
      const toc = join(manualAddons, 'Spoken/Spoken.toc')
      const phases = (await run('install the earlier ZIP', `window.manager.install(window.manualGameId, "spoken", { version: ${JSON.stringify(previous)} })`)).map(job => job.phase)
      if (!['downloading', 'verifying', 'extracting', 'installing'].every(phase => phases.includes(phase))) {
        throw new Error('The installation did not report its progress phases.')
      }
      if (!readFileSync(toc, 'utf8').includes(previous)) throw new Error('The earlier release was not installed.')
      await run('update Spoken from GitHub', 'window.manager.install(window.manualGameId, "spoken")')
      const updatedToc = readFileSync(toc, 'utf8')
      if (!updatedToc.includes(latest)) throw new Error('The latest release was not installed.')
      writeFileSync(toc, 'broken TOC')
      await run('repair the installed release', 'window.manager.install(window.manualGameId, "spoken", { repair: true })')
      if (readFileSync(toc, 'utf8') !== updatedToc) throw new Error('Repair did not restore the installed release.')
      await run('uninstall Spoken', 'window.manager.uninstall(window.manualGameId, "spoken")')
      const work = join(manualAddons, '.spoken-manager/tauri')
      if (existsSync(toc) || !readdirSync(work).some(name => existsSync(join(work, name, 'old/addons/Spoken/Spoken.toc')))) {
        throw new Error('Uninstall did not move the previous addon to a backup.')
      }
    }
    if (livePacks) {
      const folder = 'SpokenBossesAudio_zhTW'
      const manualAddons = join(manualRoot, 'Interface/AddOns')
      const toc = join(manualAddons, folder, `${folder}.toc`)
      const record = join(manualAddons, '.spoken-manager/packs', `${folder}.json`)
      const dependency = join(manualAddons, 'Spoken/Spoken.toc')
      const install = 'window.manager.install(window.manualGameId, "bosses-audio-zhTW")'
      await evaluate('window.cancelOnDownload = true')
      await run('cancel a signed pack download', 'window.manager.install(window.foreverGameId, "bosses-audio-zhTW")', 'cancelled')
      if (existsSync(join(addons, folder)) || existsSync(join(addons, '.spoken-manager/packs', `${folder}.json`))) {
        throw new Error('A cancelled pack left an installation behind.')
      }
      const downloaded = (await run('install the signed pack and required addon', install)).findLast(job => job.phase === 'downloading').total
      const expected = readFileSync(toc)
      if (downloaded <= expected.length || !existsSync(record) || !existsSync(dependency)) {
        throw new Error('The pack or its required addon was missing.')
      }
      await evaluate('void window.manager.statuses(window.manualGameId).then(list => window.packStatuses = list)')
      await waitFor('the installed channel revision', () => evaluate(
        'window.packStatuses?.some(s => s.productId === "bosses-audio-zhTW" && s.state === "up-to-date")'
      ))
      writeFileSync(toc, Buffer.alloc(expected.length, 0x20))
      const repair = await run('repair the signed pack', 'window.manager.install(window.manualGameId, "bosses-audio-zhTW", { repair: true })')
      if (!readFileSync(toc).equals(expected) || repair.find(job => job.phase === 'downloading').total !== expected.length) {
        throw new Error('Repair did not restore only the changed voice pack file.')
      }
      await run('uninstall the signed pack', 'window.manager.uninstall(window.manualGameId, "bosses-audio-zhTW")')
      if (existsSync(toc) || existsSync(record) || !existsSync(dependency)) throw new Error('Uninstall did not leave just the required addon.')
    }
  }
  const original = await evaluate(size)
  const title = await evaluate(button + '.title')
  await evaluate(button + '.click()')
  await waitFor('maximize', async () => await evaluate(size) !== original && await evaluate(button + '.title') !== title)
  await evaluate(button + '.click()')
  await waitFor('restore', async () => await evaluate(size) === original && await evaluate(button + '.title') === title)

  await evaluate('void window.manager.setSettings({ minimizeToTray: true, includePrereleases: true }).then(() => document.querySelector(".win-btn").click())')
  // An ordinary minimized window stays in the window manager's client list.
  await waitFor('minimize to tray', () => !managedWindows().length && evaluate('document.hidden'))
  execFileSync(binary, { timeout: 10000, env })
  await waitFor('the original window to return', () => managedWindows().length === 1 && evaluate('!document.hidden'))

  const saved = JSON.parse(readFileSync(join(appConfig, 'settings.json'), 'utf8'))
  if (!saved.minimizeToTray || !saved.includePrereleases) throw new Error('Settings were not saved')
  socket.close()
  const stopped = once(preview, 'exit')
  preview.kill()
  await stopped
  preview = startPreview()
  evaluate = await connectInspector()
  await waitFor('the game list after restart', () => evaluate('Boolean(document.querySelector(\'.strip-tile[aria-label="WoW: Forever"]\'))'))
  await evaluate('void window.manager.snapshot().then(snapshot => window.restoredSnapshot = snapshot)')
  await waitFor('the saved preferences after restart', () => evaluate(
    'window.restoredSnapshot?.settings.minimizeToTray && window.restoredSnapshot?.settings.includePrereleases'
  ))
  if (liveCatalog) {
    await waitFor('the signed release catalog after restart', () => evaluate(
      'window.restoredSnapshot?.catalog.releases["places-audio"]?.[0]?.tag.startsWith("channel/")'
    ))
  }
  await evaluate('document.querySelector(".win-btn").click()')
  await waitFor('the restored tray behavior', () => !managedWindows().length && evaluate('document.hidden'))
  console.log(`Preview detected installed versions, used ${liveCatalog ? 'live releases and a signed index' : 'cached releases offline'}, and restored preferences after restart.`)
} finally {
  socket?.close()
  preview.kill()
  wm.kill()
  rmSync(home, { recursive: true, force: true })
}
