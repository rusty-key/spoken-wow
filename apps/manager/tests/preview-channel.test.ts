import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ManagerService } from '../src/main/service'
import { channelFixture, channelKeys, githubFetch, seal, serveChannel, type PackSpec } from './channel-helpers'
import { makeGame, release, tmpDir, toc, waitFor, write, type TestServer } from './helpers'

let server: TestServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

const keys = channelKeys()
const PACK = 'SpokenPlacesAudio_deDE'
const ID = 'places-audio-deDE'
const OLD = '20261018T000000Z'
const NEW = '20261020T000000Z'
const pack = (rev: string, text: string, requires = '3.0.0'): PackSpec => ({ packId: PACK, rev, requires, files: { [`${PACK}.toc`]: 'toc', 'Sounds/1.ogg': text } })

async function setup(options: { stable?: PackSpec[]; preview?: PackSpec[]; spoken?: string } = {}) {
  const game = await makeGame(tmpDir())
  write(path.join(game.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', options.spoken ?? '3.0.0'))
  const fx = channelFixture(keys, options.stable ?? [pack(OLD, 'one')])
  const previewFx = channelFixture(keys, options.preview ?? [pack(NEW, 'two')])
  for (const [key, body] of previewFx.objects) if (!key.startsWith('/index')) fx.objects.set(key, body)
  fx.objects.set('/index-preview.json', Buffer.from(seal(previewFx.indexV2, keys).text))
  const s = await serveChannel(fx)
  server = s
  const sent: { channel: string; payload: unknown }[] = []
  const dataPath = tmpDir()
  const create = () =>
    new ManagerService({
      dataPath, appVersion: '0.1.0', send: (channel, payload) => sent.push({ channel, payload }),
      fetchImpl: githubFetch(), autoPaths: [game.root], isRunning: async () => false, backoffMs: 1, packsBaseUrl: s.base, packsPublicKey: keys.publicKey
    })
  const svc = create()
  await svc.init()
  await svc.refreshCatalog(true)
  const tag = (of = svc) => of.snapshot().catalog.releases[ID]?.[0]?.tag
  const onPreview = async () => {
    svc.setSettings({ includePrereleases: true })
    await svc.refreshChannel()
  }
  return { svc, game, sent, fx, tag, onPreview, create }
}

describe('the Preview channel', () => {
  it('is asked for and offered only when picked', async () => {
    const { svc, tag, onPreview } = await setup()
    expect(server!.requests.some((r) => r.url?.includes('preview'))).toBe(false)
    expect(tag()).toBe(`channel/${OLD}`)
    await onPreview()
    expect(tag()).toBe(`channel/${NEW}`)
    expect(svc.snapshot().catalog.releases[ID]?.[0]?.prerelease).toBe(true)
    svc.setSettings({ includePrereleases: false })
    expect(tag()).toBe(`channel/${OLD}`)
  })

  it('installs the preview, and Stable then goes back to the released files', async () => {
    const { svc, game, sent, onPreview } = await setup()
    const clip = () => fs.readFileSync(path.join(game.addOnsPath, PACK, 'Sounds', '1.ogg'), 'utf8')
    await onPreview()
    expect((await waitFor(sent, svc.install(game.id, ID))).phase).toBe('done')
    expect(clip()).toBe('two')
    svc.setSettings({ includePrereleases: false })
    expect((await svc.statuses(game.id)).find((s) => s.productId === ID)?.state).toBe('update-available')
    expect((await waitFor(sent, svc.install(game.id, ID))).phase).toBe('done')
    expect(clip()).toBe('one')
  })

  it('keeps a released pack that is newer than its preview', async () => {
    const { tag, onPreview } = await setup({ stable: [pack(NEW, 'one')], preview: [pack(OLD, 'two')] })
    await onPreview()
    expect(tag()).toBe(`channel/${NEW}`)
  })

  it('leaves the released packs when the preview index is not signed by us', async () => {
    const { tag, fx, onPreview } = await setup()
    fx.objects.set('/index-preview.json', Buffer.from(seal({ generatedAt: '2027-01-01T00:00:00.000Z', packs: {} }, channelKeys()).text))
    await onPreview()
    expect(tag()).toBe(`channel/${OLD}`)
  })

  it('drops the preview once the channel has none, and remembers one over a restart until then', async () => {
    const { svc, tag, fx, onPreview, create } = await setup()
    await onPreview()
    expect(tag(create())).toBe(`channel/${NEW}`)
    fx.objects.delete('/index-preview.json')
    await svc.refreshChannel()
    expect(tag()).toBe(`channel/${OLD}`)
    expect(tag(create())).toBe(`channel/${OLD}`)
  })

  it('keeps the preview when a check begun on Stable answers after the switch', async () => {
    const { svc, tag, fx, onPreview } = await setup()
    const index = fx.objects.get('/index-v2.json')!
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const real = svc['opts'].fetchImpl!
    let first = true
    svc['opts'].fetchImpl = (async (url: string, init?: RequestInit) => {
      if (first && String(url).endsWith('index-v2.json')) {
        first = false
        await held
        return new Response(index.toString())
      }
      return real(url, init)
    }) as typeof fetch
    const late = svc.refreshChannel()
    await onPreview()
    release()
    await late
    expect(tag()).toBe(`channel/${NEW}`)
  })

  it('takes a beta of the Spoken a pack needs', async () => {
    const needs = async (spoken: string) => {
      const { svc, game, onPreview } = await setup({ preview: [pack(NEW, 'two', '3.1.0')], spoken })
      await onPreview()
      const status = (await svc.statuses(game.id)).find((s) => s.productId === ID)
      await server!.close()
      return status?.needsSpoken
    }
    expect(await needs('3.1.0-beta.1')).toBeUndefined()
    expect(await needs('3.0.9')).toBe('3.1.0')
  })

  it('asks for the finished Spoken over its beta once that is released', async () => {
    const { svc, game, sent, onPreview } = await setup({ preview: [pack(NEW, 'two', '3.1.0')], spoken: '3.1.0-beta.1' })
    await onPreview()
    svc.catalog.releases.spoken = [release('spoken', '3.1.0', Buffer.from(''), 'http://127.0.0.1:9/x.zip')]
    expect((await svc.statuses(game.id)).find((s) => s.productId === ID)?.needsSpoken).toBe('3.1.0')
    // The fake release cannot be downloaded, so the job failing shows the install was tried.
    expect((await waitFor(sent, svc.install(game.id, ID))).phase).toBe('error')
  })
})
