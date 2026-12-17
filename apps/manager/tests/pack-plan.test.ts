// Which products a quests row's buttons act on, for the parts the player ticked.
import { describe, expect, it } from 'vitest'
import { questsPlan, singlePlan } from '../src/renderer/src/pack-plan'
import type { Product, ProductStatus } from '../src/shared/types'

const product = (id: string, pack: Product['pack']): Product => ({ id, kind: 'voices', title: '', description: '', section: 'quests', lang: 'deDE', tagPrefix: id, folders: [id], assetPattern: '', pack })
const BUNDLE = product('all', 'all')
const SIDES = (['alliance', 'horde', 'shared', 'gossip'] as const).map((s) => product(s, s))
const ALL = new Set(SIDES.map((p) => p.id))
const status = (id: string, state: ProductStatus['state'], extra: Partial<ProductStatus> = {}): ProductStatus => ({ gameId: 'g', productId: id, state, installedVersion: '1.0.0', installedFolders: [], ...extra })
const lookup = (...list: ProductStatus[]) => (id: string) => list.find((s) => s.productId === id)
const released = () => true

describe('questsPlan', () => {
  it('installs the bundle when every part is ticked and none installed', () => {
    expect(questsPlan(BUNDLE, SIDES, ALL, lookup(), released).install).toEqual(['all'])
  })

  it('installs only the ticked parts missing otherwise', () => {
    const plan = questsPlan(BUNDLE, SIDES, new Set(['alliance', 'gossip']), lookup(status('alliance', 'up-to-date')), released)
    expect(plan.install).toEqual(['gossip'])
    expect(plan.remove).toEqual(['alliance'])
  })

  it('removes the bundle only when every part is ticked', () => {
    const disk = lookup(status('all', 'up-to-date'))
    expect(questsPlan(BUNDLE, SIDES, ALL, disk, released).remove).toEqual(['all'])
    expect(questsPlan(BUNDLE, SIDES, new Set(['gossip']), disk, released).remove).toEqual([])
  })

  it('offers nothing for a linked part', () => {
    const plan = questsPlan(BUNDLE, SIDES, ALL, lookup(status('horde', 'linked')), released)
    expect(plan.state).toBe('linked')
    expect([...plan.install, ...plan.update, ...plan.repair, ...plan.remove]).toEqual([])
  })

  it('removes parts with no release, and updates or repairs none of them', () => {
    const plan = questsPlan(BUNDLE, SIDES, ALL, lookup(status('alliance', 'unknown')), () => false)
    expect(plan.present).toBe(true)
    expect(plan.remove).toEqual(['alliance'])
    expect([...plan.update, ...plan.repair]).toEqual([])
  })

  it('updates and repairs a part installed by hand, and asks for Spoken where a part needs it', () => {
    const plan = questsPlan(null, SIDES, ALL, lookup(status('shared', 'unknown'), status('horde', 'not-installed', { needsSpoken: '3.5.0' })), released)
    expect(plan.update).toEqual(['shared'])
    expect(plan.repair).toEqual(['shared'])
    expect(plan.needsSpoken).toBe(true)
  })

  it('ticks the parts on disk, or every part when none is', () => {
    expect([...questsPlan(BUNDLE, SIDES, null, lookup(status('horde', 'up-to-date')), released).ticked]).toEqual(['horde'])
    expect(questsPlan(BUNDLE, SIDES, null, lookup(), released).ticked).toEqual(ALL)
  })
})

describe('singlePlan', () => {
  it('repairs nothing installed by hand without a version', () => {
    expect(singlePlan('p', status('p', 'unknown', { installedVersion: undefined }), true).repair).toEqual([])
  })
})
