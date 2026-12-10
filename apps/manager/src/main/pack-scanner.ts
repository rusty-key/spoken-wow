import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NativeZipExtraction, ZipLimits } from './archive'

export interface NativeDownloadIo {
  cancel(): void
  hash(file: string): Promise<string | undefined>
  checkBlobs(dir: string, wanted: string): Promise<string | null>
  open(file: string, offset: number | undefined, checksum: boolean): Promise<{
    write(chunk: Buffer): Promise<void>
    close(): Promise<string | undefined>
  } | undefined>
}

interface InstalledStatus {
  folders: string[]
  linked: boolean
  version?: string
}

interface GameProbe {
  index: number
  addOnsPath: string
  product: string
  gameVersion?: string
  writable: boolean
}

interface PackScanner {
  listLocal(dir: string): Promise<string>
  hashFiles(request: string): Promise<string>
  scanZip(file: string, limits: ZipLimits): Promise<{ entries: number; bytes: number }>
  ZipExtraction: new () => NativeZipExtraction
  DownloadIo: new () => NativeDownloadIo
  probeInstalled(addOns: string, products: string[][]): Promise<InstalledStatus[]>
  parseTocVersion(text: string): string | null
  probeGameInstalls(candidates: { root: string; defaultProduct: string }[]): Promise<GameProbe[]>
  discoverGamePaths(options: {
    platform: string; home: string; root: string; winePrefix?: string | undefined; budgetMs: number; prefixesOnly: boolean
  }): Promise<string[]>
  parseProductDb(data: Buffer): string[]
  PublishZip: new () => {
    cancel(): void
    create(addOns: string, folder: string, dest: string): Promise<void>
  }
}

const requireAddon = createRequire(import.meta.url)

export function loadPackScanner(): PackScanner {
  const testFile = process.type === undefined ? process.env.SPOKEN_PACK_SCANNER : undefined
  const file = testFile || (process.type === undefined || process.defaultApp
    ? fileURLToPath(new URL('../../rust/backend/target/spoken-pack-scanner.node', import.meta.url))
    : path.join(process.resourcesPath, 'spoken-pack-scanner.node'))
  return requireAddon(file) as PackScanner
}

export function hashFiles(dir: string, paths: string[]): Promise<Map<string, string>> {
  return loadPackScanner().hashFiles(JSON.stringify({ dir, paths })).then((result) => new Map(JSON.parse(result) as [string, string][]))
}

export function parseTocVersion(text: string): string | undefined {
  return loadPackScanner().parseTocVersion(text) ?? undefined
}
