import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { availableParallelism, cpus, tmpdir } from 'node:os'
import { mkdtemp, stat, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const folders = process.argv.slice(2).map((dir) => path.resolve(dir))
if (folders.length === 0) throw new Error('Pass one or more installed voice-pack folders')

const nativePath = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')
const baselineRef = '0b92cdf335704b8df6fb3188ceb9687dbcdf5888'
const sourceDir = await mkdtemp(path.join(tmpdir(), 'spoken-pack-baseline-'))
const outDir = await mkdtemp(path.join(root, 'node_modules/.spoken-pack-bench-'))
try {
  const baseline = path.join(sourceDir, 'packs-plan.ts')
  await writeFile(baseline, execFileSync('git', ['show', `${baselineRef}:apps/manager/src/main/packs-plan.ts`], { cwd: root }))

  const bundle = async (source, file) => {
    await build({ configFile: false, logLevel: 'error', build: {
      ssr: source, outDir, emptyOutDir: false,
      rolldownOptions: { output: { format: 'es', entryFileNames: file } }
    } })
    return import(pathToFileURL(path.join(outDir, file)))
  }
  const { listLocal: baselineScan } = await bundle(baseline, 'baseline.mjs')
  const { listLocal, planPack } = await bundle(path.join(root, 'src/main/packs-plan.ts'), 'current.mjs')

  const fixtures = []
  const oldHash = 'a'.repeat(64)
  const newHash = 'b'.repeat(64)
  for (const dir of folders) {
    const local = await baselineScan(dir)
    assert.ok(local.size > 0, `${dir} is empty or missing`)
    assert.deepEqual(await listLocal(dir), local)
    const files = [...local].map(([name, info], i) => ({
      path: name, size: info.size, sha256: i % 100 === 0 ? newHash : oldHash
    }))
    const state = { files: Object.fromEntries([...local].map(([name, info]) => [name, { ...info, sha256: oldHash }])) }
    fixtures.push({ dir, manifest: { files }, state, changes: files.filter((file) => file.sha256 === newHash) })
  }

  const run = async (scan) => {
    const plans = []
    for (const { dir, manifest, state } of fixtures) {
      plans.push(await planPack(manifest, state, await scan(dir), () => {
        throw new Error('The scan failed to preserve the cached file metadata')
      }))
    }
    return plans
  }

  const implementations = [baselineScan, listLocal]
  for (const scan of implementations) assert.deepEqual(await run(scan), fixtures.map(({ changes }) => changes))
  const samples = [[], []]
  for (let i = -5; i < 40; i++) {
    for (const index of i % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      await run(implementations[index])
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
    baselineRef,
    packs: fixtures.map(({ manifest, changes }) => ({ files: manifest.files.length, changes: changes.length })),
    samples: 40, warmup: 5, nativeBytes: (await stat(nativePath)).size,
    nodePlanner: summarize(samples[0]), rustScanner: summarize(samples[1]), rawMs: samples
  }, null, 2))
} finally {
  await rm(outDir, { recursive: true })
  await rm(sourceDir, { recursive: true })
}
