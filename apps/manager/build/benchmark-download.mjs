import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { cpus } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const [revision, archive] = process.argv.slice(2)
if (!revision || !archive) throw new Error('Pass the baseline Git revision and the path to a voice pack ZIP')
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'src/main/download.ts')
const payload = await readFile(archive)
const digest = createHash('sha256').update(payload).digest('hex')
const midpoint = Math.floor(payload.length / 2)
const validator = '"benchmark"'
const scratch = await mkdtemp(path.join(root, 'node_modules/.spoken-download-bench-'))
process.env.SPOKEN_PACK_SCANNER = path.join(root, 'rust/backend/target/spoken-pack-scanner.node')

function serve(req, res) {
  const range = req.headers.range
  if (range && req.headers['if-range'] === validator) {
    const offset = Number(range.slice('bytes='.length, -1))
    res.writeHead(206, {
      ETag: validator,
      'Content-Length': payload.length - offset,
      'Content-Range': `bytes ${offset}-${payload.length - 1}/${payload.length}`
    })
    res.end(payload.subarray(offset))
  } else {
    res.writeHead(200, { ETag: validator, 'Content-Length': payload.length })
    res.end(payload)
  }
}

async function load(name, replacement) {
  const out = path.join(scratch, name)
  await build({
    configFile: false, logLevel: 'error',
    plugins: [{ name: 'baseline-download', load: (id) => id === source ? replacement : undefined }],
    build: {
      ssr: source, outDir: out,
      rolldownOptions: { output: { format: 'es', entryFileNames: 'download.mjs' } }
    }
  })
  return (await import(pathToFileURL(path.join(out, 'download.mjs')))).downloadAsset
}

const server = createServer(serve).listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const baseline = execFileSync('git', ['show', `${revision}:apps/manager/src/main/download.ts`], { cwd: root, encoding: 'utf8' })
  const largerBuffer = baseline.replace('Readable.fromWeb(res.body as never)', 'Readable.fromWeb(res.body as never, { highWaterMark: 512 * 1024 })')
  assert.notEqual(largerBuffer, baseline)
  const implementations = await Promise.all([load('baseline', baseline), load('node-buffered', largerBuffer), load('rust')])
  const url = `http://127.0.0.1:${server.address().port}/download`
  const runs = 15
  const warmups = 3
  const results = {}
  const summarize = (samples) => {
    const sorted = samples.toSorted((a, b) => a - b)
    return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] }
  }
  for (const resumed of [false, true]) {
    const samples = implementations.map(() => [])
    for (let trial = 0; trial < runs + warmups; trial++) {
      for (let k = 0; k < implementations.length; k++) {
        const index = (trial + k) % implementations.length
        const dir = await mkdtemp(path.join(scratch, 'run-'))
        const file = path.join(dir, 'pack.zip')
        if (resumed) {
          await writeFile(`${file}.part`, payload.subarray(0, midpoint))
          await writeFile(`${file}.part.meta`, JSON.stringify({ etag: validator }))
        }
        const start = performance.now()
        const result = await implementations[index]({ dir, baseName: 'pack', url, expectedSize: payload.length, digest: `sha256:${digest}` })
        const elapsed = performance.now() - start
        assert.equal(result.file, file)
        assert.equal(result.fetched, payload.length - (resumed ? midpoint : 0))
        if (trial === 0) assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'), digest)
        if (trial >= warmups) samples[index].push(elapsed)
        await rm(dir, { recursive: true })
      }
    }
    results[resumed ? 'resumed' : 'fresh'] = Object.fromEntries(
      ['baseline', 'nodeBuffered', 'rust'].map((name, i) => [name, summarize(samples[i])])
    )
  }
  console.log(JSON.stringify({
    bytes: payload.length, platform: process.platform, arch: process.arch, cpu: cpus()[0].model,
    electron: process.versions.electron, node: process.versions.node, runs, warmups, results
  }, null, 2))
} finally {
  server.closeAllConnections()
  server.close()
  await rm(scratch, { recursive: true })
}
