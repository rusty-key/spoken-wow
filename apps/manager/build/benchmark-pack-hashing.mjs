import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { availableParallelism, cpus, tmpdir } from 'node:os'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const folders = process.argv.slice(2).map((dir) => path.resolve(dir))
if (folders.length === 0) throw new Error('Pass one or more installed voice-pack folders')

const nativePath = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')
process.env.SPOKEN_PACK_SCANNER = nativePath
const outDir = await mkdtemp(path.join(root, 'node_modules/.spoken-pack-hash-bench-'))

async function nodeHash(file) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) digest.update(chunk)
  return digest.digest('hex')
}

try {
  await build({ configFile: false, logLevel: 'error', build: {
    ssr: path.join(root, 'src/main/packs-plan.ts'), outDir,
    rolldownOptions: { output: { format: 'es', entryFileNames: 'planner.mjs' } }
  } })
  const { planPack } = await import(pathToFileURL(path.join(outDir, 'planner.mjs')))
  const native = (await import('node:module')).createRequire(import.meta.url)(nativePath)
  const fixtures = []
  for (const dir of folders) {
    const local = new Map(JSON.parse(await native.listLocal(dir)))
    assert.ok(local.size > 0, `${dir} is empty or missing`)
    const files = []
    for (const [name, info] of local) files.push({ path: name, size: info.size, sha256: await nodeHash(path.join(dir, ...name.split('/'))) })
    const state = { files: Object.fromEntries(files.map((file) => [file.path, { ...local.get(file.path), sha256: file.sha256, mtimeMs: 0 }])) }
    fixtures.push({ dir, local, manifest: { files }, state })
  }

  const run = async (hashMany) => {
    const plans = []
    for (const { dir, local, manifest, state } of fixtures) {
      plans.push(await planPack(manifest, state, local, (relative) => nodeHash(path.join(dir, ...relative.split('/'))), true, hashMany ? async (paths) => {
        return new Map(JSON.parse(await native.hashFiles(JSON.stringify({ dir, paths }))))
      } : undefined))
    }
    return plans
  }

  assert.deepEqual(await run(false), await run(true))
  const samples = [[], []]
  for (let i = -5; i < 40; i++) {
    for (const index of i % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      await run(index === 1)
      if (i >= 0) samples[index].push(performance.now() - start)
    }
  }
  const summarize = (values) => {
    const sorted = values.toSorted((a, b) => a - b)
    return { medianMs: (sorted[19] + sorted[20]) / 2, p95Ms: sorted[37] }
  }
  console.log(JSON.stringify({
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, availableCpus: availableParallelism(),
    electron: process.versions.electron, node: process.versions.node,
    packs: fixtures.map(({ manifest }) => ({ files: manifest.files.length })),
    samples: 40, warmup: 5, nativeBytes: (await stat(nativePath)).size,
    nodeHasher: summarize(samples[0]), rustHasher: summarize(samples[1]), rawMs: samples
  }, null, 2))
} finally {
  await rm(outDir, { recursive: true })
}
