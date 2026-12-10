import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, winePrefix] = process.argv.slice(2)
if (!revision) throw new Error('Pass the baseline Git revision and optionally a live Wine prefix')
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/games.ts')
const baseline = execFileSync('git', ['show', `${revision}:apps/manager/src/main/games.ts`], { cwd: root, encoding: 'utf8' })
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-discovery-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')
process.env.NODE_ENV = 'test'

async function load(name, replacement) {
  const outDir = path.join(scratch, name)
  await build({
    configFile: false,
    logLevel: 'error',
    plugins: [{ name: 'discovery-benchmark', load: (id) => id === source ? replacement : undefined }],
    build: {
      ssr: source, outDir,
      rolldownOptions: { output: { format: 'es', entryFileNames: 'games.mjs' } }
    }
  })
  return (await import(pathToFileURL(path.join(outDir, 'games.mjs')))).scanGames
}

try {
  const home = path.join(scratch, 'home')
  const fsRoot = path.join(scratch, 'root')
  const wow = 'World of Warcraft'
  const steam = path.join(home, '.local', 'share', 'Steam', 'steamapps', 'compatdata')
  await Promise.all([
    mkdir(path.join(home, '.wine', 'drive_c', 'Program Files (x86)', wow, '_forever_', 'Interface'), { recursive: true }),
    mkdir(path.join(steam, 'wow', 'pfx', 'drive_c', 'Program Files', wow, '_classic_era_', 'Interface'), { recursive: true }),
    mkdir(path.join(fsRoot, 'Applications', wow, '_forever_', 'Interface'), { recursive: true }),
    mkdir(path.join(fsRoot, 'Volumes', 'Other', 'Applications', wow, '_classic_era_', 'Interface'), { recursive: true }),
    ...Array.from({ length: 12 }, (_, i) => mkdir(path.join(steam, String(i), 'pfx'), { recursive: true })),
  ])
  await symlink(fsRoot, path.join(fsRoot, 'Volumes', 'Startup'), 'junction')
  const scenarios = [
    { platform: 'linux', home, fsRoot, winePrefix: winePrefix ?? path.join(home, 'missing-prefix') },
    { platform: 'darwin', home, fsRoot }
  ]
  if (process.platform === 'win32') scenarios.push({ platform: 'win32', home, fsRoot })

  const scans = await Promise.all([load('typescript', baseline), load('rust')])
  const data = path.join(scratch, 'data')
  const warmups = 5
  const runs = 40
  const summarize = (times) => {
    const sorted = times.toSorted((a, b) => a - b)
    return {
      medianMs: (sorted[runs / 2 - 1] + sorted[runs / 2]) / 2,
      p95Ms: sorted[Math.ceil(runs * 0.95) - 1]
    }
  }
  const results = {}
  for (const { platform, home, fsRoot, winePrefix } of scenarios) {
    const options = { platform, discovery: { homedir: home, fsRoot, winePrefix } }
    const expected = await scans[0](data, options)
    if (platform !== 'win32') assert.ok(expected.length >= 2)
    const samples = [[], []]
    for (let trial = 0; trial < warmups + runs; trial++) {
      for (const index of trial % 2 === 0 ? [0, 1] : [1, 0]) {
        const start = performance.now()
        const result = await scans[index](data, options)
        const elapsed = performance.now() - start
        assert.deepEqual(result, expected)
        if (trial >= warmups) samples[index].push(elapsed)
      }
    }
    results[platform] = { games: expected.length, typescript: summarize(samples[0]), rust: summarize(samples[1]) }
  }
  console.log(JSON.stringify({
    platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    electron: process.versions.electron, node: process.versions.node, runs, warmups, results
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
