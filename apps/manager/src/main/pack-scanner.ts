import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

interface PackScanner {
  listLocal(dir: string): Promise<string>
}

const requireAddon = createRequire(import.meta.url)

export function loadPackScanner(): PackScanner {
  const file = process.type === undefined || process.defaultApp
    ? fileURLToPath(new URL('../../rust/backend/target/spoken-pack-scanner.node', import.meta.url))
    : path.join(process.resourcesPath, 'spoken-pack-scanner.node')
  return requireAddon(file) as PackScanner
}
