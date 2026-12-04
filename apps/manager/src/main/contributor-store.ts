// Secrets are written only through the SecretBox (Electron's safeStorage) and never returned by config().
import path from 'node:path'
import { PlainError } from './errors'
import type { ContributorConfig, StoreId } from '../shared/types'
import { readJsonFile, writeJsonAtomic } from './state'
import { t } from './i18n'

/**
 * Every call can raise the system's keyring dialog (the macOS Keychain, a Linux Secret Service), so only
 * signing in, saving a token or a page that needs the session may make one, never the Manager's start.
 */
export interface SecretBox {
  available(): boolean
  seal(s: string): string
  open(s: string): string
}

export interface UploadRecord {
  store: StoreId
  folder: string
  version: string
  fileId: string | null
  at: string
}

export const DEFAULT_GAME_VERSIONS = '1.15.9 2.5.6 1.60.1'

export interface SavedAccount {
  email: string
  adminLangs: string[]
}

interface ContributorFile {
  projects: Record<string, string>
  repo: string
  gameVersions: string
  tokens: Partial<Record<StoreId, string>>
  cookie: string | null
  /** The account the sealed cookie belongs to, kept in the clear so the start can show it without the keyring. */
  account?: SavedAccount
}

type Secret = 'curseforge' | 'github' | 'cookie'

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const DIGITS = /^\d+$/

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null
}

function savedAccount(v: unknown): SavedAccount | undefined {
  const { email, adminLangs } = (v ?? {}) as { email?: unknown; adminLangs?: unknown }
  if (typeof email !== 'string' || !Array.isArray(adminLangs) || !adminLangs.every((l) => typeof l === 'string')) return undefined
  return { email, adminLangs: adminLangs as string[] }
}

/** One pack on another's public project would reach the wrong players, and the other pack would read Live unsent. */
function refuseSharedProjects(projects: Record<string, string>): void {
  const holder = new Map<string, string>()
  for (const [folder, id] of Object.entries(projects)) {
    const other = holder.get(id)
    if (other) throw new PlainError(t('store.duplicateProject', { other, folder, id }))
    holder.set(id, folder)
  }
}

export class ContributorStore {
  private readonly file: string
  private readonly uploadsFile: string
  /** Secrets the system had no keyring for, so held for this run only. */
  private readonly unsaved = new Map<Secret, string>()
  /** So the keyring is asked once a run. Null is a refused opening, not asked again this run. */
  private readonly opened = new Map<string, string | null>()

  constructor(
    dataPath: string,
    private readonly box: SecretBox
  ) {
    this.file = path.join(dataPath, 'contributor.json')
    this.uploadsFile = path.join(dataPath, 'contributor-uploads.json')
  }

  private load(): ContributorFile {
    const raw = readJsonFile<unknown>(this.file, {})
    const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
    const projects: Record<string, string> = {}
    if (typeof r.projects === 'object' && r.projects !== null) {
      for (const [k, v] of Object.entries(r.projects as Record<string, unknown>)) {
        if (typeof v === 'string' && DIGITS.test(v)) projects[k] = v
      }
    }
    const tokens: Partial<Record<StoreId, string>> = {}
    const t = typeof r.tokens === 'object' && r.tokens !== null ? (r.tokens as Record<string, unknown>) : {}
    for (const id of ['curseforge', 'github'] as const) {
      const v = str(t[id])
      if (v) tokens[id] = v
    }
    const account = savedAccount(r.account)
    return {
      projects,
      repo: typeof r.repo === 'string' ? r.repo : '',
      gameVersions: str(r.gameVersions) ?? DEFAULT_GAME_VERSIONS,
      tokens,
      cookie: str(r.cookie),
      ...(account ? { account } : {})
    }
  }

  /** Null without a usable keyring: signing in must not depend on one. */
  private trySeal(value: string): string | null {
    try {
      return this.box.available() ? this.box.seal(value) : null
    } catch {
      return null
    }
  }

  private keep(key: Secret, value: string): string | null {
    const sealed = this.trySeal(value)
    if (sealed) {
      this.unsaved.delete(key)
      this.opened.set(sealed, value)
    } else this.unsaved.set(key, value)
    return sealed
  }

  private read(key: Secret, sealed: string | null | undefined): string | null {
    const unsaved = this.unsaved.get(key)
    if (unsaved !== undefined) return unsaved
    if (!sealed) return null
    if (!this.opened.has(sealed)) {
      let value: string | null = null
      try {
        value = this.box.open(sealed) || null
      } catch {
        value = null
      }
      this.opened.set(sealed, value)
    }
    return this.opened.get(sealed)!
  }

  forgetsOnQuit(): boolean {
    return this.unsaved.size > 0
  }

  config(): ContributorConfig {
    const f = this.load()
    return {
      projects: f.projects,
      repo: f.repo,
      gameVersions: f.gameVersions,
      hasCfToken: this.unsaved.has('curseforge') || Boolean(f.tokens.curseforge),
      hasGhToken: this.unsaved.has('github') || Boolean(f.tokens.github)
    }
  }

  saveConfig(patch: { projects?: Record<string, string>; repo?: string; gameVersions?: string }): ContributorConfig {
    const f = this.load()
    if (patch.projects) {
      const next = { ...f.projects }
      for (const [lang, raw] of Object.entries(patch.projects)) {
        const id = raw.trim()
        if (id === '') delete next[lang]
        else if (DIGITS.test(id)) next[lang] = id
        else throw new PlainError(t('store.digitsOnly', { lang }))
      }
      refuseSharedProjects(next)
      f.projects = next
    }
    if (patch.repo !== undefined) {
      const repo = patch.repo.trim()
      if (repo !== '' && !REPO.test(repo)) throw new PlainError(t('upload.repoShape'))
      f.repo = repo
    }
    if (patch.gameVersions !== undefined) {
      f.gameVersions = patch.gameVersions.trim().split(/\s+/).filter(Boolean).join(' ') || DEFAULT_GAME_VERSIONS
    }
    writeJsonAtomic(this.file, f)
    return this.config()
  }

  /** An empty token forgets the stored one. */
  setToken(store: StoreId, token: string): void {
    const value = token.trim()
    const f = this.load()
    const sealed = value === '' ? null : this.keep(store, value)
    if (value === '') this.unsaved.delete(store)
    // An older sealed token must not come back at the next start in place of one held for this run.
    if (sealed) f.tokens[store] = sealed
    else delete f.tokens[store]
    writeJsonAtomic(this.file, f)
  }

  token(store: StoreId): string | null {
    return this.read(store, this.load().tokens[store])
  }

  /** Setting or clearing the session forgets its saved account, which belonged to the old one. */
  setCookie(cookie: string | null): void {
    const value = cookie?.trim() ?? ''
    const f = this.load()
    if (value === '') this.unsaved.delete('cookie')
    f.cookie = value === '' ? null : this.keep('cookie', value)
    delete f.account
    writeJsonAtomic(this.file, f)
  }

  cookie(): string | null {
    return this.read('cookie', this.load().cookie)
  }

  savedAccount(): SavedAccount | null {
    const f = this.load()
    return f.cookie ? (f.account ?? null) : null
  }

  /** Only for a session on disk: one held for this run alone is gone at the next start. */
  saveAccount(account: SavedAccount): void {
    const f = this.load()
    if (!f.cookie) return
    f.account = { email: account.email, adminLangs: [...account.adminLangs] }
    writeJsonAtomic(this.file, f)
  }

  private allUploads(): UploadRecord[] {
    const raw = readJsonFile<unknown>(this.uploadsFile, [])
    return Array.isArray(raw) ? (raw as UploadRecord[]) : []
  }

  uploads(store: StoreId): UploadRecord[] {
    return this.allUploads().filter((r) => r.store === store)
  }

  recordUpload(r: UploadRecord): void {
    writeJsonAtomic(this.uploadsFile, [...this.allUploads(), r])
  }
}
