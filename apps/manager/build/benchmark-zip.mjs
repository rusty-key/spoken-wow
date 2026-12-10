import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, filename, ...folders] = process.argv.slice(2)
if (!revision || !filename || folders.length === 0) {
  throw new Error('Pass the baseline Git revision, ZIP path, and allowed root folders')
}
const root = fileURLToPath(new URL('../', import.meta.url))
const archive = path.resolve(filename)
const nativePath = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')
process.env.SPOKEN_PACK_SCANNER = nativePath
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-zip-bench-'))
const limits = { entries: 200_000, bytes: 6 * 1024 ** 3 }

async function load(entry, name, plugins = []) {
  await build({
    configFile: false, logLevel: 'error', plugins,
    build: {
      ssr: path.join(root, 'src/main', entry), outDir: path.join(scratch, name),
      rolldownOptions: { output: { format: 'es', entryFileNames: 'zip.mjs' } }
    }
  })
  return import(pathToFileURL(path.join(scratch, name, 'zip.mjs')))
}

async function snapshot(dir, relative = '', result = {}) {
  for (const item of await readdir(path.join(dir, relative), { withFileTypes: true })) {
    const name = path.join(relative, item.name)
    if (item.isDirectory()) {
      await snapshot(dir, name, result)
    } else {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(path.join(dir, name))) hash.update(chunk)
      result[name] = hash.digest('hex')
    }
  }
  return result
}

try {
  const sources = new Map(['install.ts', 'guard.ts'].map((name) => [name,
    execFileSync('git', ['show', `${revision}:apps/manager/src/main/${name}`], { cwd: root, encoding: 'utf8' })
  ]))
  const baseline = await load('install.ts', 'baseline', [{
    name: 'baseline-zip',
    load(id) {
      const name = path.relative(path.join(root, 'src/main'), id)
      const source = sources.get(name)
      return name === 'install.ts' ? source + '\nexport { extractZip }\n' : source
    }
  }])
  const rust = await load('archive.ts', 'rust')
  const implementations = [
    { scan: baseline.scanZip, extract: (dest) => baseline.extractZip(archive, dest, folders, undefined, () => {}) },
    { scan: rust.scanZip, extract: (dest) => rust.extractZip(archive, dest, folders, limits, undefined, () => {}) }
  ]
  const samples = [[], []]
  const expected = await baseline.scanZip(archive, limits)
  let baselineFiles
  for (let i = -3; i < 20; i++) {
    for (const index of i % 2 === 0 ? [0, 1] : [1, 0]) {
      const dest = path.join(scratch, 'stage')
      const { scan, extract } = implementations[index]
      const start = performance.now()
      const size = await scan(archive, limits)
      await extract(dest)
      const elapsedMs = performance.now() - start
      assert.deepEqual(size, expected)
      if (i === -2) {
        if (index === 0) baselineFiles = await snapshot(dest)
        else assert.deepEqual(await snapshot(dest), baselineFiles)
      }
      if (i >= 0) samples[index].push(elapsedMs)
      await rm(dest, { recursive: true })
    }
  }
  const summarize = (values) => {
    const sorted = values.toSorted((a, b) => a - b)
    return { medianMs: (sorted[9] + sorted[10]) / 2, p95Ms: sorted[18] }
  }
  console.log(JSON.stringify({
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    electron: process.versions.electron, node: process.versions.node,
    archive: path.basename(archive), archiveBytes: (await stat(archive)).size, ...expected,
    samples: 20, warmup: 3, baseline: summarize(samples[0]), rust: summarize(samples[1]), rawMs: samples
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
