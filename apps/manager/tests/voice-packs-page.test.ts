// The Voice Packs page drawn from a made-up state: which languages, which rows, and who made each.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { installedVoiceProduct, languagesFor, productsFor, type ChannelListing } from '../src/shared/products'
import { DEFAULT_SETTINGS, type ChannelTeam, type GameInstall, type Product, type ProductStatus, type QuestsSide, type ReleaseInfo, type Section, type Settings } from '../src/shared/types'
import { InstallAllConfirm, VoicePacksPage } from '../src/renderer/src/pages/VoicePacksPage'
import { GameCard } from '../src/renderer/src/components/GameCard'
import { NotesModal } from '../src/renderer/src/components/NotesModal'
import { initial, StoreContext, type Actions, type State } from '../src/renderer/src/store'
import { setUiLanguage } from '../src/renderer/src/strings'
import { ALL_AUTHORS, authorsOf, groupByAuthor, installAllPlan, type InstallAllPlan } from '../src/renderer/src/voices'

const STIMMEN: ChannelTeam = { slug: 'stimmen', name: 'Stimmen', official: false }
const KLANG: ChannelTeam = { slug: 'klang', name: 'Klang', official: false }
const NIHONGO: ChannelTeam = { slug: 'nihongo', name: 'Nihongo', official: false }

const at = (lang: string, section: Section, pack: QuestsSide | null, team: ChannelTeam | null) => ({ lang, section, pack, team, authors: [] as string[] })

/** deDE: the page packs and Stimmen's places; jaJP: one team; frFR: page packs only. */
const LISTING: ChannelListing = {
  packs: {
    SpokenPlacesAudio_deDE: at('deDE', 'places', null, null),
    SpokenReadablesAudio_deDE: at('deDE', 'readables', null, null),
    SpokenPlacesAudio_deDE_stimmen: at('deDE', 'places', null, STIMMEN),
    SpokenPlacesAudio_frFR: at('frFR', 'places', null, null),
    SpokenPlacesAudio_jaJP: at('jaJP', 'places', null, NIHONGO)
  },
  languages: { jaJP: { name: 'Japanese', native: '日本語' } }
}

const GAME: GameInstall = {
  id: 'g1', root: '/wow/_forever_', addOnsPath: '/wow/_forever_/Interface/AddOns', flavorFolder: '_forever_', flavor: 'forever',
  product: 'wow_forever', label: 'WoW: Forever', source: 'auto', writable: true
}

function release(productId: string): ReleaseInfo {
  return { productId, tag: 'channel/20261018T000000Z', version: '20261018T000000Z', prerelease: false, publishedAt: '2026-10-18T00:00:00Z', notes: '', assetName: '', assetSize: 1024, assetUrl: '', htmlUrl: '' }
}

function stateFor(listing: ChannelListing, settings: Partial<Settings> = {}): State {
  const products = productsFor(listing)
  const folders = new Set(Object.keys(listing.packs))
  const releases = Object.fromEntries(products.filter((p) => p.kind === 'voices' && p.folders!.every((f) => folders.has(f))).map((p) => [p.id, [release(p.id)]]))
  return {
    ...initial,
    ready: true,
    games: [GAME],
    gameId: GAME.id,
    page: 'voices',
    products,
    languages: languagesFor(listing),
    catalog: { fetchedAt: '2026-10-18T00:00:00Z', offline: false, releases },
    settings: { ...DEFAULT_SETTINGS, ...settings }
  }
}

function draw(state: State): string {
  const actions = {} as Actions
  return renderToStaticMarkup(createElement(StoreContext.Provider, { value: { state, actions } }, createElement(VoicePacksPage)))
}

/** The rows titled `title`, every team's, in the order the list shows them. */
function section(html: string, title: string): string {
  const rows = html.split('<li class="row pack-row">').slice(1).map((r) => r.slice(0, r.indexOf('</li>')))
  // The title's text, which for a quests row runs on into its parts.
  const titleOf = (row: string): string => (/<span class="row-title">(.*?)<\/span><span class="row-text">/.exec(row)?.[1] ?? '').replace(/<[^>]*>/g, '')
  const titled = rows.filter((r) => titleOf(r).startsWith(title))
  expect(titled.length).toBeGreaterThan(0)
  return titled.join('\n')
}

/** The list from the heading `name` to the next heading. */
function team(html: string, name: string): string {
  const start = html.indexOf(`<li class="row-label">${name}</li>`)
  expect(start).toBeGreaterThan(-1)
  const end = html.indexOf('<li class="row-label">', start + 1)
  return html.slice(start, end < 0 ? undefined : end)
}

afterEach(() => setUiLanguage('enUS'))

describe('Voice Packs: every language, and who made each pack', () => {
  it('has a pill for jaJP, named in Japanese', () => {
    expect(draw(stateFor(LISTING))).toContain('>日本語</button>')
  })

  it("says who made a non-official team's pack, and nothing on an official one", () => {
    const ja = draw(stateFor(LISTING, { voiceLanguage: 'jaJP' }))
    expect(section(ja, 'Places')).toContain('by Nihongo · ')
    const fr = draw(stateFor(LISTING, { voiceLanguage: 'frFR' }))
    expect(section(fr, 'Places')).not.toContain('by ')
    const official = { ...LISTING, packs: { SpokenPlacesAudio_jaJP: at('jaJP', 'places', null, { ...NIHONGO, official: true }) } }
    expect(section(draw(stateFor(official, { voiceLanguage: 'jaJP' })), 'Places')).not.toContain('by ')
  })

  it("credits every pack to its people, after the team's name when it is not official", () => {
    const credited = {
      packs: {
        SpokenPlacesAudio_frFR: { ...at('frFR', 'places', null, null), authors: ['Ada', 'Bo'] },
        SpokenPlacesAudio_jaJP: { ...at('jaJP', 'places', null, NIHONGO), authors: ['Kei'] }
      },
      languages: LISTING.languages
    }
    expect(section(draw(stateFor(credited, { voiceLanguage: 'frFR' })), 'Places')).toContain('by Ada, Bo · ')
    expect(section(draw(stateFor(credited, { voiceLanguage: 'jaJP' })), 'Places')).toContain('by Nihongo (Kei) · ')
  })

  it('names the first three people and counts the rest', () => {
    const many = { packs: { SpokenPlacesAudio_frFR: { ...at('frFR', 'places', null, null), authors: ['Ada', 'Bo', 'Cy', 'Di', 'Ed'] } }, languages: {} }
    expect(section(draw(stateFor(many, { voiceLanguage: 'frFR' })), 'Places')).toContain('by Ada, Bo, Cy, +2 · ')
  })

  it('brackets the people in full-width brackets in Chinese', () => {
    setUiLanguage('zhCN')
    const credited = { packs: { SpokenPlacesAudio_jaJP: { ...at('jaJP', 'places', null, NIHONGO), authors: ['Kei'] } }, languages: LISTING.languages }
    expect(draw(stateFor(credited, { voiceLanguage: 'jaJP' }))).toContain('由 Nihongo（Kei） 制作')
  })

  it('credits each quests side and the bundle of a team the table does not name', () => {
    const packs: ChannelListing['packs'] = {}
    for (const side of ['alliance', 'horde', 'shared', 'gossip'] as const) {
      packs[`SpokenQuestsAudio${side[0]!.toUpperCase()}${side.slice(1)}_jaJP`] = { ...at('jaJP', 'quests', side, NIHONGO), authors: ['Kei'] }
    }
    const quests = productsFor({ packs, languages: {} }).filter((p) => p.lang === 'jaJP' && p.section === 'quests')
    expect(quests).toHaveLength(5)
    for (const p of quests) expect(p.authors).toEqual(['Kei'])
  })

  it('says it in Chinese too', () => {
    setUiLanguage('zhCN')
    expect(draw(stateFor(LISTING, { voiceLanguage: 'jaJP' }))).toContain('由 Nihongo 制作')
  })

  it('lists each team under its name, official first, and gives one team no heading', () => {
    const html = draw(stateFor(LISTING, { voiceLanguage: 'deDE' }))
    expect(html.indexOf('<li class="row-label">Official</li>')).toBeGreaterThan(-1)
    expect(html.indexOf('<li class="row-label">Official</li>')).toBeLessThan(html.indexOf('<li class="row-label">Stimmen</li>'))
    expect(team(html, 'Official')).toContain('<span class="row-title">Readables</span>')
    expect(team(html, 'Stimmen')).toContain('<span class="row-title">Places</span>')
    expect(draw(stateFor(LISTING, { voiceLanguage: 'frFR' }))).not.toContain('<li class="row-label">')
  })
})

describe('Voice Packs: an installed pack the channel no longer lists', () => {
  const installed = (productId: string, folder: string): ProductStatus => ({ gameId: GAME.id, productId, state: 'unknown', installedVersion: '1.0.0', installedFolders: [folder] })
  /** The page as main sends it with the pack installed: its product rebuilt from the id, after the listed ones. */
  const withInstalled = (settings: Partial<Settings>, productId: string, folder: string): State => {
    const state = stateFor(LISTING, settings)
    return { ...state, products: [...state.products, installedVoiceProduct(productId)!], statuses: { [GAME.id]: [installed(productId, folder)] } }
  }

  it('shows it, with Remove and nothing to install, update or repair', () => {
    const state = withInstalled({ voiceLanguage: 'plPL' }, 'places-audio-plPL-klang', 'SpokenPlacesAudio_plPL_klang')
    const html = draw(state)
    // A team's language the channel no longer names goes by its code.
    expect(html).toContain('>plPL</button>')
    const places = section(html, 'Places')
    expect(places).toContain('by klang')
    expect(places).toContain('>Remove</button>')
    for (const label of ['>Install</button>', '>Update</button>', '>Repair</button>']) expect(places).not.toContain(label)
  })

  it('shows it beside the released packs of its language', () => {
    const state = withInstalled({ voiceLanguage: 'deDE' }, 'places-audio-deDE-klang', 'SpokenPlacesAudio_deDE_klang')
    const places = section(draw(state), 'Places')
    expect(places).toContain('by Stimmen')
    expect(places).toContain('by klang')
  })

  it("gives its language to the game's card", () => {
    const state = withInstalled({}, 'places-audio-jaJP-klang', 'SpokenPlacesAudio_jaJP_klang')
    const html = renderToStaticMarkup(createElement(StoreContext.Provider, { value: { state, actions: {} as Actions } }, createElement(GameCard, { game: GAME })))
    expect(html).toContain('<span class="tag">JA</span>')
  })

  it('rebuilds its folders from its id, and nothing from an id that is no pack', () => {
    expect(installedVoiceProduct('quests-audio-deDE-stimmen')?.folders).toEqual(['SpokenQuestsAudioAlliance_deDE_stimmen', 'SpokenQuestsAudioHorde_deDE_stimmen', 'SpokenQuestsAudioShared_deDE_stimmen', 'SpokenQuestsAudioGossip_deDE_stimmen'])
    expect(installedVoiceProduct('quests-audio-gossip-jaJP')?.folders).toEqual(['SpokenQuestsAudioGossip_jaJP'])
    for (const id of ['spoken', 'places-audio-enUS', 'places-audio-alliance-deDE', 'places-audio-deDE-../x', 'places-audio-deDE-Stimmen']) expect(installedVoiceProduct(id), id).toBeNull()
  })
})

describe("Voice Packs: a release's notes", () => {
  const withNotes = (notes: string): State => {
    const state = stateFor(LISTING, { voiceLanguage: 'frFR' })
    const releases = Object.fromEntries(Object.entries(state.catalog.releases).map(([id, list]) => [id, list.map((r) => ({ ...r, notes }))]))
    return { ...state, catalog: { ...state.catalog, releases } }
  }

  it("makes a pack's release date open its notes", () => {
    expect(section(draw(withNotes('- New lines')), 'Places')).toContain('aria-label="What&#x27;s New: Oct 18, 2026"')
  })

  it('links the release of a pack installed by hand, whose text names none', () => {
    const state = withNotes('- New lines')
    const id = state.products.find((p) => p.lang === 'frFR' && p.section === 'places')!.id
    const unknown: ProductStatus = { gameId: GAME.id, productId: id, state: 'unknown', installedVersion: '1.0.0', installedFolders: [] }
    expect(section(draw({ ...state, statuses: { [GAME.id]: [unknown] } }), 'Places')).toContain('aria-label="What&#x27;s New: Oct 18, 2026"')
  })

  it('leaves the date plain when the release has no notes', () => {
    expect(section(draw(withNotes('')), 'Places')).not.toContain('link-version')
  })

  it("opens an update's changed lines even when its release has no notes", () => {
    const state = withNotes('')
    const id = state.products.find((p) => p.lang === 'frFR' && p.section === 'places')!.id
    const update: ProductStatus = { gameId: GAME.id, productId: id, state: 'update-available', installedVersion: '1.0.0', installedFolders: [], lines: { added: 12, updated: 0, removed: 1 } }
    expect(section(draw({ ...state, statuses: { [GAME.id]: [update] } }), 'Places')).toContain('aria-label="What&#x27;s New: Oct 18, 2026"')
  })

  it("lists an update's changed lines above its notes, leaving out the kinds it has none of", () => {
    const html = renderToStaticMarkup(createElement(NotesModal, { title: 'Places', version: 'Oct 18, 2026', notes: '- Fixes', lines: { added: 12, updated: 0, removed: 1 }, onClose: () => {} }))
    expect(html).toContain('<li>12 new voiced lines</li>')
    expect(html).toContain('<li>1 line removed</li>')
    expect(html).not.toContain('re-voiced')
    expect(html.indexOf('new voiced')).toBeLessThan(html.indexOf('Fixes'))
  })

  it('shows the notes as Markdown under the pack and its version', () => {
    const html = renderToStaticMarkup(createElement(NotesModal, { title: 'Places', version: 'Oct 18, 2026', notes: '- **New** lines', onClose: () => {} }))
    expect(html).toContain('role="dialog"')
    expect(html).toContain('>Places</h2>')
    expect(html).toContain('Oct 18, 2026')
    expect(html).toContain('<strong>New</strong>')
  })
})

describe('Voice Packs: the Author filter', () => {
  const authorPills = (html: string): string | null => {
    const at = html.indexOf('id="voice-author"')
    return at < 0 ? null : html.slice(at, html.indexOf('</div>', html.indexOf('class="pills"', at)))
  }

  it('shows for a language with two teams, All first, official before the rest, and not for one with one', () => {
    const pills = authorPills(draw(stateFor(LISTING, { voiceLanguage: 'deDE' })))!
    expect(pills).toContain('>Author<')
    expect([...pills.matchAll(/aria-pressed="(\w+)">([^<]+)</g)].map((m) => [m[2], m[1]])).toEqual([['All', 'true'], ['Official', 'false'], ['Stimmen', 'false']])
    expect(authorPills(draw(stateFor(LISTING, { voiceLanguage: 'frFR' })))).toBeNull()
    expect(authorPills(draw(stateFor(LISTING, { voiceLanguage: 'jaJP' })))).toBeNull()
  })

  it("shows only the chosen team's rows", () => {
    const html = draw(stateFor(LISTING, { voiceLanguage: 'deDE', voiceAuthors: { deDE: 'stimmen' } }))
    expect(authorPills(html)).toContain('aria-pressed="true">Stimmen<')
    const places = section(html, 'Places')
    expect(places).toContain('by Stimmen')
    expect(html).not.toContain('<li class="row-label">')
    expect(places.split('Not Installed').length - 1).toBe(1)
    expect(html).not.toContain('<span class="row-title">Readables</span>')
  })

  it("shows a team whose slug is 'all' as that team, not as All", () => {
    const ALLTEAM: ChannelTeam = { slug: 'all', name: 'Alle', official: false }
    const listing: ChannelListing = { ...LISTING, packs: { ...LISTING.packs, SpokenPlacesAudio_deDE_all: at('deDE', 'places', null, ALLTEAM) } }
    const html = draw(stateFor(listing, { voiceLanguage: 'deDE', voiceAuthors: { deDE: 'all' } }))
    expect(authorPills(html)).toContain('aria-pressed="true">Alle<')
    expect(authorPills(html)).toContain('aria-pressed="false">All<')
    expect(section(html, 'Places')).toContain('by Alle')
    expect(section(html, 'Places')).not.toContain('by Stimmen')
  })

  it('reads a saved team with no packs left as All', () => {
    const html = draw(stateFor(LISTING, { voiceLanguage: 'deDE', voiceAuthors: { deDE: 'gone' } }))
    expect(authorPills(html)).toContain('aria-pressed="true">All<')
    expect(team(html, 'Stimmen')).toContain('<span class="row-title">Places</span>')
    expect(html).toContain('<span class="row-title">Readables</span>')
  })
})

describe('authorsOf', () => {
  const product = (id: string, team: ChannelTeam): Product => ({
    id, kind: 'voices', title: '', description: '', section: 'places', lang: 'deDE', tagPrefix: id, folders: [id], assetPattern: '', team
  })

  it('orders official teams first, then by name', () => {
    const official = { slug: 'zeta', name: 'Zeta', official: true }
    const list = authorsOf([product('a', STIMMEN), product('b', KLANG), product('c', official)]).list
    expect(list.map((a) => a.key)).toEqual(['zeta', 'klang', 'stimmen'])
  })

  it("keeps page packs their own author beside an official second team", () => {
    const official = { ...STIMMEN, official: true }
    const sides = (suffix: string, team: ChannelTeam | null) =>
      Object.fromEntries((['alliance', 'horde', 'shared', 'gossip'] as QuestsSide[]).map((s) => [`SpokenQuestsAudio${s[0]!.toUpperCase()}${s.slice(1)}_deDE${suffix}`, at('deDE', 'quests', s, team)]))
    const listing: ChannelListing = {
      packs: { ...sides('', null), ...sides('_stimmen', official), SpokenPlacesAudio_deDE_stimmen: at('deDE', 'places', null, official) },
      languages: {}
    }
    const products = productsFor(listing).filter((p) => p.kind === 'voices' && p.lang === 'deDE' && p.folders!.every((f) => listing.packs[f]))
    const authors = authorsOf(products)
    expect(authors.list.map((a) => a.key)).toEqual(['', 'stimmen'])
    expect(draw(stateFor(listing, { voiceLanguage: 'deDE' }))).toContain('id="voice-author"')
    const plan = installAllPlan(products, authors, ALL_AUTHORS, () => true)
    const ids = plan.kind === 'install' ? plan.products.map((p) => p.id) : []
    expect(ids.filter((id) => id.startsWith('quests-audio'))).toEqual(['quests-audio-deDE'])
    expect(ids).toEqual(['quests-audio-deDE', 'places-audio-deDE-stimmen'])
  })

  it('gives page packs no name, whatever official teams the language has', () => {
    const two = { ...LISTING, packs: { ...LISTING.packs, SpokenReadablesAudio_deDE_aa: at('deDE', 'readables', null, { slug: 'aa', name: 'A', official: true }) } }
    for (const listing of [LISTING, two]) expect(authorsOf(productsFor(listing).filter((p) => p.id === 'places-audio-deDE')).list).toEqual([{ key: '', name: null, official: true }])
  })
})

describe('Install All with several teams', () => {
  const sides = (lang: string, suffix: string, team: ChannelTeam | null) =>
    Object.fromEntries((['alliance', 'horde', 'shared', 'gossip'] as QuestsSide[]).map((s) => [`SpokenQuestsAudio${s[0]!.toUpperCase()}${s.slice(1)}_${lang}${suffix}`, at(lang, 'quests', s, team)]))
  /** deDE: page packs and Stimmen's, each with all four quests sides; plPL: Klang's and Stimmen's, no official team. */
  const TEAMS: ChannelListing = {
    packs: {
      ...sides('deDE', '', null),
      ...sides('deDE', '_stimmen', STIMMEN),
      SpokenPlacesAudio_deDE: at('deDE', 'places', null, null),
      SpokenPlacesAudio_deDE_stimmen: at('deDE', 'places', null, STIMMEN),
      SpokenReadablesAudio_deDE_stimmen: at('deDE', 'readables', null, STIMMEN),
      SpokenPlacesAudio_plPL: at('plPL', 'places', null, KLANG),
      SpokenPlacesAudio_plPL_stimmen: at('plPL', 'places', null, STIMMEN),
      SpokenReadablesAudio_plPL_stimmen: at('plPL', 'readables', null, STIMMEN)
    },
    languages: {}
  }

  function planFor(lang: string, choice: string = ALL_AUTHORS, installed: string[] = []): InstallAllPlan {
    const released = productsFor(TEAMS).filter((p) => p.kind === 'voices' && p.lang === lang && p.folders!.every((f) => TEAMS.packs[f]))
    return installAllPlan(released, authorsOf(released), choice, (p) => !installed.includes(p.id))
  }
  const ids = (plan: InstallAllPlan): string[] => (plan.kind === 'install' ? plan.products.map((p) => p.id) : [])
  /** No section twice: two teams' packs of one section would play over each other. */
  function oneTeamPerSection(plan: InstallAllPlan): void {
    const sections = plan.kind === 'install' ? plan.products.map((p) => p.section) : []
    expect(new Set(sections).size).toBe(sections.length)
  }

  it("with All, installs the official packs only, not a team's beside them", () => {
    const plan = planFor('deDE')
    expect(ids(plan)).toEqual(['quests-audio-deDE', 'places-audio-deDE'])
    oneTeamPerSection(plan)
  })

  it('with All and no official team, asks whose packs and installs nothing until one is picked', () => {
    const plan = planFor('plPL')
    expect(plan).toMatchObject({ kind: 'ask', authors: [{ key: 'klang' }, { key: 'stimmen' }] })
    const html = renderToStaticMarkup(createElement(InstallAllConfirm, { plan, lang: 'Polski', size: '~1 MB', onPick: () => undefined, onInstall: () => undefined, onCancel: () => undefined }))
    expect(html).toContain("Which team&#x27;s packs?")
    expect(html).toContain('>Klang</button>')
    expect(html).toContain('>Stimmen</button>')
    expect(html).not.toContain('>Install</button>')
    expect(ids(planFor('plPL', 'stimmen'))).toEqual(['places-audio-plPL-stimmen', 'readables-audio-plPL-stimmen'])
    expect(ids(planFor('plPL', 'klang'))).toEqual(['places-audio-plPL'])
  })

  it("with an author chosen, installs that author's packs, the quests bundle in place of its sides", () => {
    const plan = planFor('deDE', 'stimmen')
    expect(ids(plan)).toEqual(['quests-audio-deDE-stimmen', 'places-audio-deDE-stimmen', 'readables-audio-deDE-stimmen'])
    oneTeamPerSection(plan)
    expect(ids(planFor('deDE', 'stimmen', ['places-audio-deDE-stimmen']))).toEqual(['quests-audio-deDE-stimmen', 'readables-audio-deDE-stimmen'])
  })

  it("finishes an author's partly installed quests with the sides it lacks, not the bundle", () => {
    // A bundle with some of its sides installed is neither installed nor missing, so it is not needed itself.
    const partly = ['quests-audio-alliance-deDE-stimmen', 'quests-audio-deDE-stimmen']
    expect(ids(planFor('deDE', 'stimmen', partly))).toEqual([
      'quests-audio-horde-deDE-stimmen', 'quests-audio-shared-deDE-stimmen', 'quests-audio-gossip-deDE-stimmen',
      'places-audio-deDE-stimmen', 'readables-audio-deDE-stimmen'
    ])
    expect(ids(planFor('deDE', ALL_AUTHORS, ['quests-audio-gossip-deDE', 'quests-audio-deDE']))).toEqual([
      'quests-audio-alliance-deDE', 'quests-audio-horde-deDE', 'quests-audio-shared-deDE', 'places-audio-deDE'
    ])
    const all = ['quests-audio-deDE-stimmen', ...['alliance', 'horde', 'shared', 'gossip'].map((s) => `quests-audio-${s}-deDE-stimmen`)]
    expect(ids(planFor('deDE', 'stimmen', all))).toEqual(['places-audio-deDE-stimmen', 'readables-audio-deDE-stimmen'])
  })

  it('never installs two packs of one section in one press', () => {
    for (const lang of ['deDE', 'plPL']) for (const choice of [ALL_AUTHORS, '', 'stimmen', 'klang']) oneTeamPerSection(planFor(lang, choice))
  })

  it('asks in Chinese too', () => {
    setUiLanguage('zhCN')
    const html = renderToStaticMarkup(createElement(InstallAllConfirm, { plan: planFor('plPL'), lang: 'Polski', size: '~1 MB', onPick: () => undefined, onInstall: () => undefined, onCancel: () => undefined }))
    expect(html).toContain('安装哪个团队的语音包？')
  })
})

describe('Voice Packs: a team\'s quests', () => {
  const sides = (lang: string, suffix: string, team: ChannelTeam | null) =>
    Object.fromEntries((['alliance', 'horde', 'shared', 'gossip'] as QuestsSide[]).map((s) => [`SpokenQuestsAudio${s[0]!.toUpperCase()}${s.slice(1)}_${lang}${suffix}`, at(lang, 'quests', s, team)]))
  const QUESTS: ChannelListing = { packs: { ...sides('deDE', '_stimmen', STIMMEN), ...sides('frFR', '_stimmen', STIMMEN) }, languages: {} }
  const on = (id: string, state: ProductStatus['state'] = 'up-to-date'): ProductStatus => ({ gameId: GAME.id, productId: id, state, installedVersion: '1.0.0', installedFolders: [] })

  it('is one Quests row with a cog, not a row per part', () => {
    const html = draw(stateFor(QUESTS, { voiceLanguage: 'deDE' }))
    const quests = section(html, 'Quests')
    expect(quests).toContain('aria-label="Choose Parts"')
    for (const part of ['Alliance', 'Horde', 'Shared', 'Gossip']) expect(html).not.toContain(`<span class="row-title">${part}</span>`)
  })

  it('ticks the parts on disk, shows Remove for them and Install for none', () => {
    const state = stateFor(QUESTS, { voiceLanguage: 'deDE' })
    const quests = section(draw({ ...state, statuses: { [GAME.id]: [on('quests-audio-alliance-deDE-stimmen')] } }), 'Quests')
    expect(quests).toContain('Alliance')
    expect(quests).toContain('>Remove</button>')
    expect(quests).not.toContain('>Install</button>')
  })

  it('keeps Remove for installed parts that have no release left', () => {
    const state = stateFor(QUESTS, { voiceLanguage: 'deDE' })
    const bare = { ...state, catalog: { ...state.catalog, releases: {} }, statuses: { [GAME.id]: [on('quests-audio-horde-deDE-stimmen', 'unknown')] } }
    const quests = section(draw(bare), 'Quests')
    expect(quests).toContain('>Remove</button>')
    expect(quests).not.toContain('Not Released Yet')
  })

  it('shows a linked part as linked, with nothing to press', () => {
    const state = stateFor(QUESTS, { voiceLanguage: 'deDE' })
    const quests = section(draw({ ...state, statuses: { [GAME.id]: [on('quests-audio-gossip-deDE-stimmen', 'linked')] } }), 'Quests')
    expect(quests).toContain('Linked')
    expect(quests).not.toContain('>Remove</button>')
  })
})
