import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import yauzl from 'yauzl'

const [revision, packPath] = process.argv.slice(2)
if (!revision || !packPath) throw new Error('Pass the baseline Git revision and an installed pack folder')
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/contributor-upload.ts')
const baseline = execFileSync('git', ['show', `${revision}:apps/manager/src/main/contributor-upload.ts`], { cwd: root, encoding: 'utf8' })
const pack = path.resolve(packPath)
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-publish-zip-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')

async function load(name, replacement) {
  const outDir = path.join(scratch, name)
  await build({
    configFile: false,
    logLevel: 'error',
    plugins: [{ name: 'publish-benchmark', load: (id) => id === source ? replacement : undefined }],
    build: {
      ssr: source, outDir,
      rolldownOptions: { output: { format: 'es', entryFileNames: 'publish.mjs' } }
    }
  })
  return (await import(pathToFileURL(path.join(outDir, 'publish.mjs')))).zipFolder
}

async function snapshot(file) {
  const zip = await yauzl.openPromise(file, { lazyEntries: true, strictFileNames: true })
  const entries = {}
  try {
    for await (const entry of zip.eachEntry()) {
      const hash = createHash('sha256')
      for await (const chunk of await zip.openReadStreamPromise(entry)) hash.update(chunk)
      entries[entry.fileName] = {
        size: entry.uncompressedSize, method: entry.compressionMethod,
        mtime: entry.getLastModDate().getTime(), sha256: hash.digest('hex')
      }
    }
  } finally {
    zip.close()
  }
  return entries
}

try {
  const zip = await Promise.all([load('typescript', baseline), load('rust')])
  const warmups = 3
  const runs = 20
  const samples = [[], []]
  let expected
  let bytes
  for (let trial = 0; trial < warmups + runs; trial++) {
    for (const index of trial % 2 === 0 ? [0, 1] : [1, 0]) {
      const dest = path.join(scratch, 'pack.zip')
      const signal = new AbortController().signal
      const start = performance.now()
      await zip[index](path.dirname(pack), path.basename(pack), dest, signal)
      const elapsed = performance.now() - start
      if (trial === 0) {
        const entries = await snapshot(dest)
        if (index === 0) {
          assert.ok(Object.keys(entries).length > 0, 'The pack is empty')
          expected = entries
        } else {
          assert.deepEqual(entries, expected)
          bytes = (await stat(dest)).size
        }
      }
      if (trial >= warmups) samples[index].push(elapsed)
      await rm(dest)
    }
  }
  const summarize = (times) => {
    const sorted = times.toSorted((a, b) => a - b)
    return {
      medianMs: (sorted[runs / 2 - 1] + sorted[runs / 2]) / 2,
      p95Ms: sorted[Math.ceil(runs * 0.95) - 1]
    }
  }
  console.log(JSON.stringify({
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    electron: process.versions.electron, node: process.versions.node,
    entries: Object.keys(expected).length, bytes, runs, warmups,
    typescript: summarize(samples[0]), rust: summarize(samples[1])
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
