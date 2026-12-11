import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const binary = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target', 'debug/spoken-manager-tauri-preview')
function managedWindows() {
  return execFileSync('xprop', ['-root', '_NET_CLIENT_LIST'], { encoding: 'utf8' }).match(/0x[\da-f]+/gi) ?? []
}

const local = createServer().listen(0, '127.0.0.1')
await once(local, 'listening')
const host = '127.0.0.1:' + local.address().port
local.close()

const wm = spawn('openbox', { stdio: 'inherit' })
const preview = spawn(binary, {
  stdio: 'inherit',
  env: { ...process.env, GDK_BACKEND: 'x11', WEBKIT_INSPECTOR_HTTP_SERVER: host }
})

async function waitFor(label, check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (preview.exitCode !== null || preview.signalCode) throw new Error('Preview exited during ' + label)
    const result = await check()
    if (result) return result
    await sleep(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

let socket
try {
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

  const button = 'document.querySelectorAll(".win-btn")[1]'
  const size = 'JSON.stringify([innerWidth, innerHeight])'
  await waitFor('the Manager title bar', () => managedWindows().length === 1 && evaluate(button + ' !== undefined'))
  const original = await evaluate(size)
  const title = await evaluate(button + '.title')
  await evaluate(button + '.click()')
  await waitFor('maximize', async () => await evaluate(size) !== original && await evaluate(button + '.title') !== title)
  await evaluate(button + '.click()')
  await waitFor('restore', async () => await evaluate(size) === original && await evaluate(button + '.title') === title)

  await evaluate('void window.manager.setSettings({ minimizeToTray: true }).then(() => document.querySelector(".win-btn").click())')
  // An ordinary minimized window stays in the window manager's client list.
  await waitFor('minimize to tray', () => !managedWindows().length && evaluate('document.hidden'))
  execFileSync(binary, { timeout: 10000, env: { ...process.env, GDK_BACKEND: 'x11' } })
  await waitFor('the original window to return', () => managedWindows().length === 1 && evaluate('!document.hidden'))
  console.log('Preview maximized, restored, hid in the tray and reopened.')
} finally {
  socket?.close()
  preview.kill()
  wm.kill()
}
