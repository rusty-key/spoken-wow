// The window's start-up: the first snapshot, and a catalog or sharing status the main process sends while it is being shown.
import { describe, expect, it } from 'vitest'
import type { ManagerApi } from '../src/shared/api'
import { DEFAULT_SETTINGS, type CatalogUpdate, type GameInstall, type JobProgress, type Product, type ProductStatus, type SharingStatus, type Snapshot } from '../src/shared/types'
import { connect, initial, reducer, type Action, type State } from '../src/renderer/src/store'

const GAME: GameInstall = {
  id: 'g1', root: '/wow/_forever_', addOnsPath: '/wow/_forever_/Interface/AddOns', flavorFolder: '_forever_', flavor: 'forever',
  product: 'wow_forever', label: 'WoW: Forever', source: 'auto', writable: true
}

function update(channel: string): CatalogUpdate {
  return {
    catalog: { fetchedAt: channel, offline: false, releases: {} },
    products: [{ id: `places-audio-${channel}` } as Product],
    languages: [{ code: channel, name: channel }]
  }
}

function snapshot(u: CatalogUpdate): Snapshot {
  return {
    games: [GAME], settings: DEFAULT_SETTINGS, catalog: u.catalog, community: { fetchedAt: null, offline: false, packs: [] },
    products: u.products, languages: u.languages, appVersion: '0.1.0', platform: 'linux', dataPath: '/data'
  }
}

/** An api whose first snapshot is `snap` and whose first statuses wait until released; the catalog listener is handed out. */
function fakeApi(snap: Snapshot) {
  let catalogListener: (u: CatalogUpdate) => void = () => undefined
  let sharingListener: (s: SharingStatus) => void = () => undefined
  let release: (list: ProductStatus[]) => void = () => undefined
  let asked: () => void = () => undefined
  const statusesAsked = new Promise<void>((resolve) => (asked = resolve))
  let first = true
  const api = new Proxy({} as ManagerApi, {
    get: (_, key: string) => {
      if (key === 'snapshot') return async () => snap
      if (key === 'statuses')
        return () => {
          if (!first) return Promise.resolve([])
          first = false
          asked()
          return new Promise<ProductStatus[]>((resolve) => (release = resolve))
        }
      if (key === 'onCatalogChanged')
        return (listener: (u: CatalogUpdate) => void) => {
          catalogListener = listener
          return () => undefined
        }
      if (key === 'onSharing')
        return (listener: (s: SharingStatus) => void) => {
          sharingListener = listener
          return () => undefined
        }
      if (key.startsWith('on')) return () => () => undefined
      return async () => undefined
    }
  })
  return {
    api,
    statusesAsked,
    send: (u: CatalogUpdate) => catalogListener(u),
    share: (s: SharingStatus) => sharingListener(s),
    release: (list: ProductStatus[]) => release(list)
  }
}

async function start(sendDuringStart: CatalogUpdate | null, snap: Snapshot = snapshot(update('A')), sharingDuringStart?: SharingStatus): Promise<State> {
  const fake = fakeApi(snap)
  let state = initial
  let ready: () => void = () => undefined
  const done = new Promise<void>((resolve) => (ready = resolve))
  const dispatch = (a: Action): void => {
    state = reducer(state, a)
  }
  const disconnect = connect(fake.api, dispatch, { games: () => state.games, route: () => ({ page: 'voices' }), ready })
  await fake.statusesAsked
  if (sendDuringStart) fake.send(sendDuringStart)
  if (sharingDuringStart) fake.share(sharingDuringStart)
  fake.release([])
  await done
  disconnect()
  return state
}

describe("the window's start-up", () => {
  it('keeps a catalog sent while the statuses were on their way, over the older snapshot', async () => {
    const s = await start(update('B'))
    expect(s.ready).toBe(true)
    expect(s.catalog.fetchedAt).toBe('B')
    expect(s.products.map((p) => p.id)).toEqual(['places-audio-B'])
    expect(s.languages.map((l) => l.code)).toEqual(['B'])
    expect(s.gameId).toBe('g1')
  })

  it("shows the snapshot's catalog when none was sent meanwhile", async () => {
    const s = await start(null)
    expect(s.catalog.fetchedAt).toBe('A')
    expect(s.products.map((p) => p.id)).toEqual(['places-audio-A'])
    expect(s.languages.map((l) => l.code)).toEqual(['A'])
  })

  it('keeps a send that ended while the statuses were on their way, over the snapshot taken during it', async () => {
    const lastSent = { at: '2026-12-02T12:00:00.000Z', count: 3 }
    const s = await start(null, { ...snapshot(update('A')), sharingStatus: { sending: true, lastSent } }, { sending: false, lastSent })
    expect(s.sharing).toEqual({ sending: false, lastSent })
  })
})

describe('jobs under way when the window opens', () => {
  it('come with the snapshot', async () => {
    const job: JobProgress = { jobId: 'j', gameId: 'g1', productId: 'voice-files', action: 'move', phase: 'queued', received: 0, total: 0, bytesPerSecond: 0 }
    const s = await start(null, { ...snapshot(update('A')), jobs: [job] })
    expect(Object.values(s.jobs)).toEqual([job])
  })
})

describe('a job that ends', () => {
  it('reads the statuses of every game again, since games can share an AddOns folder', () => {
    const asked: string[] = []
    let onJob: (job: JobProgress) => void = () => undefined
    const api = new Proxy({} as ManagerApi, {
      get: (_, key: string) => {
        if (key === 'snapshot') return () => new Promise(() => undefined)
        if (key === 'statuses') return async (id: string) => (asked.push(id), [])
        if (key === 'onJob') return (listener: typeof onJob) => ((onJob = listener), () => undefined)
        return () => () => undefined
      }
    })
    connect(api, () => undefined, { games: () => [GAME, { ...GAME, id: 'g2' }], route: () => ({ page: 'voices' }), ready: () => undefined })
    const job: JobProgress = { jobId: 'j', gameId: 'g1', productId: 'spoken', action: 'install', phase: 'installing', received: 0, total: 0, bytesPerSecond: 0 }
    onJob(job)
    expect(asked).toEqual([])
    onJob({ ...job, phase: 'done' })
    expect(asked).toEqual(['g1', 'g2'])
  })
})
