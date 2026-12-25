// Which games a voice pack is made for, from the channel's entry to what a game is offered and allowed.
import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CLIENTS, readClients, supportsGame } from '../src/shared/clients'
import { productsFor, type ChannelListing } from '../src/shared/products'
import { DEFAULT_SETTINGS, SUPPORTED_FLAVORS, type CommunityPack, type GameInstall, type QuestsSide, type Snapshot } from '../src/shared/types'
import { parseIndexV2 } from '../src/main/packs-remote'
import { ManagerService } from '../src/main/service'
import { CommunityPage } from '../src/renderer/src/pages/CommunityPage'
import { VoicePacksPage } from '../src/renderer/src/pages/VoicePacksPage'
import { initial, StoreContext, type Actions, type State } from '../src/renderer/src/store'
import { channelFixture, channelKeys, githubFetch, serveChannel, type PackSpec } from './channel-helpers'
import { listDir, makeGame, tmpDir, toc, waitFor, write, type TestServer } from './helpers'

let server: TestServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

const keys = channelKeys()
const packOf = (packId: string, clients?: unknown, rev = '20261018T000000Z'): PackSpec => ({ packId, rev, files: { [`${packId}.toc`]: 'toc' }, ...(clients !== undefined ? { clients } : {}) })
const OLD = 'SpokenPlacesAudio'
const RETAIL = 'SpokenPlacesAudio_enUS_midnight'
const retailTeam = { slug: 'midnight', name: 'Midnight', official: false }
const retailPack = (clients: unknown = ['retail'], rev?: string): PackSpec => ({ ...packOf(RETAIL, clients, rev), team: retailTeam })
const RETAIL_ID = 'places-audio-enUS-midnight'

describe('the games a pack is made for', () => {
  it('are Forever, Classic Era and Anniversary when the entry has no list', () => {
    expect(readClients({})).toEqual({})
    expect(SUPPORTED_FLAVORS.filter((f) => supportsGame({}, f))).toEqual(['forever', 'classic_era', 'anniversary'])
    expect(DEFAULT_CLIENTS).not.toContain('retail')
  })

  it('are only those a list names', () => {
    expect(SUPPORTED_FLAVORS.filter((f) => supportsGame({ clients: ['retail'] }, f))).toEqual(['retail'])
    // A game this Manager does not know, alone: made for none it does.
    expect(readClients({ clients: ['mists'] })).toEqual({ clients: [] })
    expect(SUPPORTED_FLAVORS.filter((f) => supportsGame({ clients: [] }, f))).toEqual([])
  })

  it('do not hold Spoken itself back', () => {
    expect(SUPPORTED_FLAVORS.every((f) => supportsGame(productsFor(null).find((p) => p.id === 'spoken')!, f))).toBe(true)
  })
})

describe('clients in index-v2.json', () => {
  it('reads the list, and drops an entry whose list is malformed without losing the others', () => {
    const fx = channelFixture(keys, [packOf(OLD), retailPack(), packOf('SpokenBossesAudio', 'retail'), packOf('SpokenReadablesAudio', ['retail', 5])])
    const reports: string[] = []
    const { packs } = parseIndexV2(JSON.stringify(fx.indexV2), (l) => reports.push(l))
    expect(Object.keys(packs)).toEqual([OLD, RETAIL])
    expect(packs[OLD]).not.toHaveProperty('clients')
    expect(packs[RETAIL]!.clients).toEqual(['retail'])
    expect(reports).toHaveLength(2)
  })

  it("reads Retail's own list, and drops an entry there that is not Retail's alone or takes another pack's id", () => {
    const fx = channelFixture(keys, [packOf(OLD), retailPack()])
    const entry = fx.indexV2.retailPacks![RETAIL]!
    const { clients: _, ...unnamed } = entry
    fx.indexV2.retailPacks = {
      ...fx.indexV2.retailPacks, [OLD]: entry,
      SpokenPlacesAudio_deDE_a1: unnamed, SpokenPlacesAudio_deDE_b1: { ...entry, clients: ['retail', 'forever'] }, SpokenPlacesAudio_deDE_c1: { ...entry, clients: 'retail' }
    }
    const reports: string[] = []
    const { packs } = parseIndexV2(JSON.stringify(fx.indexV2), (l) => reports.push(l))
    expect(Object.keys(packs)).toEqual([OLD, RETAIL])
    expect(packs[OLD]).not.toHaveProperty('clients')
    expect(reports).toHaveLength(4)
    expect(Object.keys(parseIndexV2(JSON.stringify({ ...fx.indexV2, retailPacks: 'x' })).packs)).toEqual([OLD])
  })

  it('makes a quests bundle for the games all its sides are made for', () => {
    const side = (pack: QuestsSide, clients?: ChannelListing['packs'][string]['clients']) => ({ lang: 'enUS', section: 'quests' as const, pack, team: null, authors: [], ...(clients ? { clients } : {}) })
    const products = productsFor({
      packs: {
        SpokenQuestsAudioAlliance: side('alliance', ['forever', 'retail']),
        SpokenQuestsAudioHorde: side('horde', ['forever', 'retail']),
        SpokenQuestsAudioShared: side('shared', ['forever', 'retail']),
        SpokenQuestsAudioGossip: side('gossip')
      },
      languages: {}
    })
    const clientsOf = (id: string) => products.find((p) => p.id === id)?.clients
    expect(clientsOf('quests-audio')).toEqual(['forever'])
    expect(clientsOf('quests-audio-alliance')).toEqual(['forever', 'retail'])
    expect(clientsOf('quests-audio-gossip')).toBeUndefined()
  })
})

describe('a Retail install', () => {
  async function setup(packs: PackSpec[]) {
    const base = tmpDir()
    const forever = await makeGame(base)
    const retail = await makeGame(base, { flavorFolder: '_retail_', product: 'wow' })
    for (const g of [forever, retail]) write(path.join(g.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', '3.14.0'))
    const fx = channelFixture(keys, packs)
    const s = await serveChannel(fx)
    server = s
    const sent: { channel: string; payload: unknown }[] = []
    const svc = new ManagerService({
      dataPath: tmpDir(), appVersion: '0.1.0', send: (channel, payload) => sent.push({ channel, payload }),
      fetchImpl: githubFetch(),
      autoPaths: [path.join(base, 'World of Warcraft')], isRunning: async () => false, backoffMs: 1, packsBaseUrl: s.base, packsPublicKey: keys.publicKey
    })
    await svc.init()
    await svc.refreshCatalog(true)
    const finish = (jobId: string) => waitFor(sent, jobId)
    const voices = async (g: GameInstall) => (await svc.statuses(g.id)).filter((x) => x.productId !== 'spoken')
    return { svc, forever, retail, fx, finish, voices }
  }

  it('is offered only the packs that name Retail, and the other games none of those', async () => {
    const { forever, retail, voices } = await setup([packOf(OLD), retailPack()])
    expect((await voices(retail)).map((s) => s.productId)).toEqual([RETAIL_ID])
    expect((await voices(forever)).map((s) => s.productId)).toEqual(['places-audio'])
  })

  it('installs a pack that names Retail, and is refused any other by the main process, repairs included', async () => {
    const { svc, forever, retail, finish } = await setup([packOf(OLD), retailPack()])
    expect((await finish(svc.install(retail.id, RETAIL_ID))).phase).toBe('done')
    const refused = { phase: 'error', message: 'Places voices: this pack is not made for WoW: Retail.' }
    expect(await finish(svc.install(retail.id, 'places-audio'))).toMatchObject(refused)
    expect(await finish(svc.install(retail.id, 'places-audio', { repair: true }))).toMatchObject(refused)
    expect(listDir(retail.addOnsPath).filter((f) => !f.startsWith('.'))).toEqual(['Spoken', RETAIL])
    expect((await finish(svc.install(forever.id, 'places-audio'))).phase).toBe('done')
    expect((await finish(svc.install(forever.id, RETAIL_ID))).message).toBe('Places voices: this pack is not made for WoW: Forever.')
  })

  it('does not list a pack copied into its folder by hand that is not made for it', async () => {
    const { retail, voices } = await setup([packOf(OLD)])
    write(path.join(retail.addOnsPath, OLD, `${OLD}.toc`), toc(OLD, '1.0.0'))
    expect(await voices(retail)).toEqual([])
  })

  it('can still remove a pack it installed that no longer names Retail, and is not offered its update', async () => {
    const { svc, retail, fx, finish, voices } = await setup([retailPack()])
    expect((await finish(svc.install(retail.id, RETAIL_ID))).phase).toBe('done')
    fx.objects = channelFixture(keys, [retailPack(['forever'], '20261020T000000Z')], { generatedAt: '2026-10-20T00:00:00.000Z' }).objects
    await svc.refreshChannel()
    const [status] = await voices(retail)
    expect(status).toMatchObject({ productId: RETAIL_ID, state: 'unknown' })
    expect(status!.latest).toBeUndefined()
    expect((await finish(svc.uninstall(retail.id, RETAIL_ID))).phase).toBe('done')
    expect(fs.existsSync(path.join(retail.addOnsPath, RETAIL))).toBe(false)
    expect(await voices(retail)).toEqual([])
  })

  function draw(page: typeof VoicePacksPage, snap: Snapshot, game: GameInstall, community: CommunityPack[] = []): string {
    const state: State = {
      ...initial, ready: true, games: snap.games, gameId: game.id, page: 'voices', products: snap.products, languages: snap.languages,
      catalog: snap.catalog, community: { fetchedAt: null, offline: false, packs: community }, settings: DEFAULT_SETTINGS
    }
    return renderToStaticMarkup(createElement(StoreContext.Provider, { value: { state, actions: {} as Actions } }, createElement(page)))
  }

  it('says plainly when no voice pack is made for it, and lists none', async () => {
    const { svc, forever, retail } = await setup([packOf(OLD)])
    const html = draw(VoicePacksPage, svc.snapshot(), retail)
    expect(html).toContain('No voice packs for WoW: Retail yet.')
    expect(html).not.toContain('pack-row')
    expect(html).not.toContain('Install All')
    expect(draw(VoicePacksPage, svc.snapshot(), forever)).toContain('pack-row')
  })

  it('lists a pack made for it, with no row for the sections that have none', async () => {
    const { svc, retail } = await setup([packOf(OLD), retailPack()])
    const html = draw(VoicePacksPage, svc.snapshot(), retail)
    expect(html.split('pack-row').length - 1).toBe(1)
    expect(html).not.toContain('No voice packs for')
  })

  it('says so when only the chosen language has none, and keeps the languages to choose from', async () => {
    const { svc, retail } = await setup([packOf(OLD), packOf('SpokenPlacesAudio_deDE', ['retail'])])
    const html = draw(VoicePacksPage, svc.snapshot(), retail)
    expect(html).toContain('No voice packs in English for WoW: Retail yet.')
    expect(html).not.toContain('No voice packs have been released yet.')
    expect(html).toContain('Deutsch')
  })

  it('says the same on the Community page', async () => {
    const { svc, forever, retail } = await setup([])
    const pack = { id: 'elune', title: 'Elune', author: 'Elune', description: 'x', lang: 'enUS', section: 'quests', version: '1.0.0', size: 1, sha256: '', url: '', addedAt: '2026-10-18' } satisfies CommunityPack
    const html = draw(CommunityPage, svc.snapshot(), retail, [pack])
    expect(html).toContain('No community packs for WoW: Retail yet.')
    expect(html).not.toContain('pack-row')
    expect(draw(CommunityPage, svc.snapshot(), forever, [pack])).toContain('pack-row')
    expect(draw(CommunityPage, svc.snapshot(), retail, [{ ...pack, clients: ['retail'] }])).toContain('pack-row')
  })
})
