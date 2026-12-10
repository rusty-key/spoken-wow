import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, packPath] = process.argv.slice(2)
if (!revision || !packPath) throw new Error('Pass the baseline Git revision and an installed pack folder')
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/download.ts')
const baseline = execFileSync('git', ['show', `${revision}:apps/manager/src/main/packs-sync.ts`], { cwd: root, encoding: 'utf8' })
const download = execFileSync('git', ['show', `${revision}:apps/manager/src/main/download.ts`], { cwd: root, encoding: 'utf8' })
const start = baseline.indexOf('  const missing: [string, number][] = []')
const end = baseline.indexOf('  const total = missing.reduce', start)
assert.ok(start !== -1 && end > start, 'The baseline blob-check loop was not found')
const reference = `${download}
export async function findMissingBlobs(blobs, wanted, signal) {
  const ctx = { signal }
${baseline.slice(start, end)}
  return missing
}
`
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-blob-cache-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')

async function load(name, replacement) {
  const outDir = path.join(scratch, name)
  await build({
    configFile: false,
    logLevel: 'error',
    plugins: [{ name: 'cache-benchmark', load: (id) => id === source ? replacement : undefined }],
    build: { ssr: source, outDir, rolldownOptions: { output: { format: 'es', entryFileNames: 'cache.mjs' } } }
  })
  return (await import(pathToFileURL(path.join(outDir, 'cache.mjs')))).findMissingBlobs
}

try {
  const wanted = new Map()
  const inputs = new Map()
  for (const item of await readdir(packPath, { recursive: true, withFileTypes: true })) {
    if (!item.isFile() || item.name === '.DS_Store') continue
    const file = path.join(item.parentPath, item.name)
    const digest = createHash('sha256')
    for await (const bytes of createReadStream(file)) digest.update(bytes)
    const hash = digest.digest('hex')
    wanted.set(hash, (await stat(file)).size)
    inputs.set(hash, file)
  }
  assert.ok(wanted.size > 1)
  const hashes = [...wanted.keys()]
  const cache = path.join(scratch, 'blobs')
  await mkdir(cache)
  const checks = await Promise.all([load('typescript', reference), load('rust')])
  const warmups = 3
  const runs = 20
  const summarize = (times) => {
    const sorted = times.toSorted((a, b) => a - b)
    return {
      medianMs: (sorted[runs / 2 - 1] + sorted[runs / 2]) / 2,
      p95Ms: sorted[Math.ceil(runs * 0.95) - 1]
    }
  }
  const results = {}
  for (const resumed of [false, true]) {
    const valid = new Set(resumed ? hashes.filter((_, i) => i % 2 === 0) : [])
    const corrupt = hashes.find((hash) => !valid.has(hash) && wanted.get(hash) > 0)
    assert.ok(corrupt)
    for (const hash of valid) await copyFile(inputs.get(hash), path.join(cache, hash))
    const expected = [...wanted].filter(([hash]) => !valid.has(hash))
    const samples = [[], []]
    for (let trial = 0; trial < warmups + runs; trial++) {
      for (const index of trial % 2 === 0 ? [0, 1] : [1, 0]) {
        if (resumed) await writeFile(path.join(cache, corrupt), Buffer.alloc(wanted.get(corrupt)))
        const start = performance.now()
        const missing = await checks[index](cache, wanted)
        const elapsed = performance.now() - start
        assert.deepEqual(missing, expected)
        if (resumed) await assert.rejects(stat(path.join(cache, corrupt)), { code: 'ENOENT' })
        if (trial >= warmups) samples[index].push(elapsed)
      }
    }
    results[resumed ? 'halfCached' : 'emptyCache'] = {
      cached: valid.size, typescript: summarize(samples[0]), rust: summarize(samples[1])
    }
  }
  console.log(JSON.stringify({
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    electron: process.versions.electron, node: process.versions.node, files: wanted.size,
    runs, warmups, results
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
