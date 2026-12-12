import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const binary = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target', 'debug/spoken-manager-tauri-preview')
const warmups = 3
const trials = 20

function report(name, samples) {
  const ordered = samples.toSorted((a, b) => a - b)
  const midpoint = ordered.length / 2
  const median = (ordered[Math.ceil(midpoint) - 1] + ordered[Math.floor(midpoint)]) / 2
  const p95 = ordered[Math.ceil(ordered.length * 0.95) - 1]
  console.log(`${name} (${ordered.length} runs): ${median.toFixed(2)} ms median, ${p95.toFixed(2)} ms p95`)
}

async function waitFor(label, check) {
  const deadline = performance.now() + 10000
  while (performance.now() < deadline) {
    const result = await check()
    if (result) return result
    await delay(10)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function freeAddress() {
  const server = createServer().listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    return `127.0.0.1:${server.address().port}`
  } finally {
    server.close()
  }
}

async function inspector(address) {
  const path = await waitFor('the WebKit page', async () => {
    const response = await fetch(`http://${address}`, { signal: AbortSignal.timeout(500) }).catch(() => null)
    return response && (await response.text()).match(/\/socket\/\d+\/\d+\/WebPage/)?.[0]
  })
  const socket = new WebSocket(`ws://${address}${path}`)
  let target
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const event = JSON.parse(data)
    if (event.method === 'Target.targetCreated' && event.params.targetInfo.type === 'page') {
      target = event.params.targetInfo.targetId
    }
    if (event.method === 'Target.dispatchMessageFromTarget') {
      const reply = JSON.parse(event.params.message)
      pending.get(reply.id)?.(reply)
    }
  })
  try {
    await waitFor('the page inspector', () => target)
    return {
      close: () => socket.close(),
      async evaluate(expression) {
        const id = ++sequence
        const message = JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })
        const reply = await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            pending.delete(id)
            reject(new Error('The WebKit inspector stopped responding'))
          }, 3000)
          pending.set(id, value => {
            clearTimeout(timeout)
            pending.delete(id)
            resolve(value)
          })
          socket.send(JSON.stringify({ id, method: 'Target.sendMessageToTarget', params: { targetId: target, message } }))
        })
        assert.ok(!reply.error && !reply.result.wasThrown, JSON.stringify(reply))
        return reply.result.result.value
      }
    }
  } catch (error) {
    socket.close()
    throw error
  }
}

async function withPreview(profile, run) {
  const address = await freeAddress()
  const env = {
    ...process.env,
    GDK_BACKEND: 'x11',
    XDG_CONFIG_HOME: join(profile, 'config'),
    XDG_CACHE_HOME: join(profile, 'cache'),
    XDG_DATA_HOME: join(profile, 'data'),
    WEBKIT_INSPECTOR_HTTP_SERVER: address
  }
  const started = performance.now()
  const app = spawn(binary, [], { env, stdio: 'inherit' })
  const closed = once(app, 'exit')
  let page
  try {
    await Promise.race([
      inspector(address).then(value => { page = value }),
      closed.then(([code]) => { throw new Error(`Preview exited (${code}) before the page loaded`) })
    ])
    await waitFor('the rendered Manager', () => page.evaluate('Boolean(document.querySelector(".strip-tile"))'))
    return await run(page.evaluate, performance.now() - started, env)
  } finally {
    page?.close()
    app.kill()
    await closed
  }
}

const profile = await mkdtemp(join(tmpdir(), 'spoken-tauri-benchmark-'))
try {
  const startup = []
  for (let i = 0; i < warmups + trials; i++) {
    const elapsed = await withPreview(profile, (_, elapsed) => elapsed)
    if (i >= warmups) startup.push(elapsed)
  }
  report('Process launch to rendered Manager', startup)
} finally {
  await rm(profile, { recursive: true, force: true })
}
