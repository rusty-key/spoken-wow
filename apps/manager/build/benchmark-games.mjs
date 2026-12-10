import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, ...installPaths] = process.argv.slice(2)
if (!revision || !installPaths.length) {
  throw new Error('Pass the baseline Git revision and one or more World of Warcraft install paths')
}

const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/games.ts')
const baseline = new Map(['games', 'guard'].map((name) => {
  const file = `src/main/${name}.ts`
  return [path.join(root, file), execFileSync('git', ['show', `${revision}:apps/manager/${file}`], { cwd: root, encoding: 'utf8' })]
}))
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-games-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')
process.env.NODE_ENV = 'test'

async function load(name, replacements) {
  const outDir = path.join(scratch, name)
  await build({
    configFile: false,
    logLevel: 'error',
    plugins: [{ name: 'game-scan-benchmark', load: (id) => replacements?.get(id) }],
    build: {
      ssr: source, outDir,
      rolldownOptions: { output: { format: 'es', entryFileNames: 'games.mjs' } }
    }
  })
  return (await import(pathToFileURL(path.join(outDir, 'games.mjs')))).scanGames
}

try {
  const incomplete = path.join(scratch, 'incomplete')
  await mkdir(path.join(incomplete, '_anniversary_'), { recursive: true })
  const autoPaths = [...installPaths, path.join(scratch, 'missing'), incomplete]
  const data = path.join(scratch, 'data')
  const scans = await Promise.all([load('typescript', baseline), load('rust')])
  const expected = await scans[0](data, { autoPaths })
  assert.ok(expected.length > 0, 'No supported game installations found')

  const warmups = 5
  const runs = 40
  const samples = [[], []]
  for (let trial = 0; trial < warmups + runs; trial++) {
    for (const index of trial % 2 === 0 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      const result = await scans[index](data, { autoPaths })
      const elapsed = performance.now() - start
      assert.deepEqual(result, expected)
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
    candidates: autoPaths.length, games: expected.map((game) => game.flavor),
    runs, warmups, typescript: summarize(samples[0]), rust: summarize(samples[1])
  }, null, 2))
} finally {
  await rm(scratch, { recursive: true })
}
