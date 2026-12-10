import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, catalogFile, ...folders] = process.argv.slice(2)
if (!revision || !catalogFile || !folders.length) {
  throw new Error('Pass the baseline Git revision, cached catalog.json, and one or more AddOns folders')
}
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/status.ts')
const catalog = JSON.parse(await readFile(catalogFile, 'utf8'))
assert.ok(Object.keys(catalog.releases).length, 'The catalog has no releases')
const games = await Promise.all(folders.map(async (folder, index) => {
  const addOnsPath = path.resolve(folder)
  assert.ok((await stat(addOnsPath)).isDirectory(), `${folder} is not an AddOns folder`)
  return { id: String(index), addOnsPath, writable: true }
}))
const state = { version: 1, manualGames: [], hiddenGames: [], installs: {} }
const baseline = execFileSync('git', ['show', `${revision}:apps/manager/src/main/status.ts`], { cwd: root, encoding: 'utf8' })
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-status-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')

async function load(name, replacement) {
  const outDir = path.join(scratch, name)
  await build({
    configFile: false,
    logLevel: 'error',
    plugins: [{
      name: 'status-benchmark',
      load: async (id) => {
        if (id !== source) return
        const code = replacement ?? await readFile(source, 'utf8')
        return `${code}\nexport { DEFAULT_SETTINGS } from '../shared/types'\nexport { PRODUCTS as ALL_PRODUCTS } from '../shared/products'\n`
      }
    }],
    build: {
      ssr: source, outDir,
      rolldownOptions: { output: { format: 'es', entryFileNames: 'status.mjs' } }
    }
  })
  const { computeStatuses, DEFAULT_SETTINGS, ALL_PRODUCTS } = await import(pathToFileURL(path.join(outDir, 'status.mjs')))
  return {
    products: ALL_PRODUCTS.length,
    run: async () => {
      const statuses = []
      for (const game of games) statuses.push(await computeStatuses(game, catalog, DEFAULT_SETTINGS, state))
      return statuses
    }
  }
}

try {
  const implementations = await Promise.all([load('typescript', baseline), load('rust')])
  const statuses = await implementations[0].run()
  assert.deepEqual(await implementations[1].run(), statuses)
  assert.ok(statuses.flat().some((status) => status.installedFolders.length > 0), 'No installed products found')

  const warmups = 5
  const runs = 40
  const samples = [[], []]
  for (let trial = 0; trial < warmups + runs; trial++) {
    for (const index of trial % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      const result = await implementations[index].run()
      const elapsed = performance.now() - start
      assert.deepEqual(result, statuses)
      if (trial >= warmups) samples[index].push(elapsed)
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
    games: games.length, productsPerGame: implementations[0].products,
    installedProducts: statuses.map((list) => list.filter((status) => status.installedFolders.length).length),
    runs, warmups, typescript: summarize(samples[0]), rust: summarize(samples[1])
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
