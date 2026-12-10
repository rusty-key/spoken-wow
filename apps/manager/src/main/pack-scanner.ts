import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'

interface PackScanner {
  listLocal(dir: string): Promise<string>
}

function loadScanner(): PackScanner | undefined {
  const testFile = process.type === undefined ? process.env.SPOKEN_PACK_SCANNER : undefined
  const resource = process.resourcesPath && path.join(process.resourcesPath, 'spoken-pack-scanner.node')
  const file = testFile || (resource && existsSync(resource) ? resource : undefined)
  if (!file) return undefined
  try {
    return createRequire(import.meta.url)(path.resolve(file)) as PackScanner
  } catch (error) {
    if (testFile) throw error
    console.warn('Could not load the native voice-pack scanner', error)
    return undefined
  }
}

export const packScanner = loadScanner()
