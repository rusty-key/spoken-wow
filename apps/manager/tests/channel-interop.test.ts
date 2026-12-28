// The real publisher (scripts/manager/publish.mjs) against the manager's own readers: what one
// writes, the other must accept, or the channel looks empty to every player.
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openEnvelope, parseIndex, parseIndexV2, parseManifest } from '../src/main/packs-remote'
// @ts-expect-error plain JS without declarations
import { publish } from '../../../scripts/manager/publish.mjs'
// @ts-expect-error plain JS without declarations
import { generateKeys } from '../../../scripts/manager/sign.mjs'
// @ts-expect-error plain JS without declarations
import { memoryStore } from '../../../scripts/manager/store.mjs'
import { tmpDir, write } from './helpers'

const PACK = 'SpokenPlacesAudio_deDE'

describe('publisher to manager', () => {
  it('a published pack is accepted by the manager with the same file list', async () => {
    const dist = tmpDir()
    const files = { [`${PACK}.toc`]: '## Title: x', 'Sounds/1.ogg': 'one', 'Sounds/sub/2.ogg': 'two' }
    for (const [p, text] of Object.entries(files)) write(path.join(dist, PACK, ...p.split('/')), text)
    const keys = generateKeys() as { privateKey: string; publicKey: string }
    const store = memoryStore() as { objects: Map<string, { body: Buffer }> }

    await publish({
      store,
      packs: [{ folder: PACK, section: 'places', lang: 'deDE' }],
      distDir: dist,
      signingKey: keys.privateKey,
      minSpoken: { quests: '3.0.0', places: '3.0.0', readables: '3.0.0' },
      latestSpoken: '3.0.0',
      cache: new Map(),
      log: () => undefined
    })

    const index = parseIndex(openEnvelope(store.objects.get('index.json')!.body.toString('utf8'), keys.publicKey))
    const entry = index.packs[PACK]!
    const manifest = parseManifest(openEnvelope(store.objects.get(`packs/${PACK}/${entry.rev}.json`)!.body.toString('utf8'), keys.publicKey), PACK, entry)

    expect(manifest.files.map((f) => f.path).sort()).toEqual(Object.keys(files).sort())
    expect(manifest.fileCount).toBe(3)
    for (const f of manifest.files) {
      expect(store.objects.get(`blobs/${f.sha256}`)!.body.toString('utf8')).toBe(files[f.path as keyof typeof files])
      expect(f.size).toBe(Buffer.byteLength(files[f.path as keyof typeof files]))
    }
  })

  it("index-v2.json is read with each pack's language, section, side and team, and index.json without a team's pack", async () => {
    const TEAM = 'SpokenPlacesAudio_deDE_stimmen'
    const SIDE = 'SpokenQuestsAudioHorde_jaJP'
    const dist = tmpDir()
    for (const folder of [PACK, TEAM, SIDE]) write(path.join(dist, folder, `${folder}.toc`), '## Title: x')
    const keys = generateKeys() as { privateKey: string; publicKey: string }
    const store = memoryStore() as { objects: Map<string, { body: Buffer }> }
    const stimmen = { slug: 'stimmen', name: 'Stimmen', official: false }

    await publish({
      store,
      packs: [
        { folder: PACK, section: 'places', lang: 'deDE' },
        { folder: TEAM, section: 'places', lang: 'deDE', team: stimmen, authors: ['Ada', 'Bo'] },
        { folder: SIDE, section: 'quests', lang: 'jaJP', pack: 'horde', team: { slug: 'nihongo', name: 'Nihongo', official: true } }
      ],
      languages: [{ code: 'jaJP', name: 'Japanese', native: '日本語' }],
      distDir: dist,
      signingKey: keys.privateKey,
      minSpoken: { quests: '3.0.0', places: '3.0.0', readables: '3.0.0' },
      minSpokenTeam: '3.0.0',
      latestSpoken: '3.0.0',
      cache: new Map(),
      log: () => undefined
    })

    const v2 = parseIndexV2(openEnvelope(store.objects.get('index-v2.json')!.body.toString('utf8'), keys.publicKey))
    expect(Object.keys(v2.packs).sort()).toEqual([PACK, SIDE, TEAM].sort())
    expect(v2.packs[PACK]).toMatchObject({ lang: 'deDE', section: 'places', pack: null, team: null })
    expect(v2.packs[TEAM]).toMatchObject({ lang: 'deDE', section: 'places', pack: null, team: stimmen, authors: ['Ada', 'Bo'] })
    expect(v2.packs[SIDE]).toMatchObject({ lang: 'jaJP', section: 'quests', pack: 'horde', team: { slug: 'nihongo', official: true } })
    expect(v2.languages.jaJP).toEqual({ name: 'Japanese', native: '日本語' })
    const team = v2.packs[TEAM]!
    expect(parseManifest(openEnvelope(store.objects.get(`packs/${TEAM}/${team.rev}.json`)!.body.toString('utf8'), keys.publicKey), TEAM, team).fileCount).toBe(1)

    const v1 = parseIndex(openEnvelope(store.objects.get('index.json')!.body.toString('utf8'), keys.publicKey))
    expect(Object.keys(v1.packs).sort()).toEqual([PACK, SIDE].sort())
  })

  it("a Retail pack is read from its own list, which is not where a Manager from before it looks", async () => {
    const RETAIL = 'SpokenPlacesAudio_deDE_midnight'
    const dist = tmpDir()
    for (const folder of [PACK, RETAIL]) write(path.join(dist, folder, `${folder}.toc`), '## Title: x')
    const keys = generateKeys() as { privateKey: string; publicKey: string }
    const store = memoryStore() as { objects: Map<string, { body: Buffer }> }
    await publish({
      store,
      packs: [
        { folder: PACK, section: 'places', lang: 'deDE' },
        { folder: RETAIL, section: 'places', lang: 'deDE', team: { slug: 'midnight', name: 'Midnight', official: false }, clients: ['retail'] }
      ],
      distDir: dist,
      signingKey: keys.privateKey,
      minSpoken: { quests: '3.0.0', places: '3.0.0', readables: '3.0.0' },
      minSpokenTeam: '3.0.0',
      latestSpoken: '3.0.0',
      cache: new Map(),
      log: () => undefined
    })
    const signed = openEnvelope(store.objects.get('index-v2.json')!.body.toString('utf8'), keys.publicKey)
    expect(Object.keys((JSON.parse(signed) as { packs: object }).packs)).toEqual([PACK])
    const { packs } = parseIndexV2(signed)
    expect(packs[RETAIL]!.clients).toEqual(['retail'])
    expect(packs[PACK]).not.toHaveProperty('clients')
  })
})
