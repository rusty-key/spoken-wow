import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SECTIONS, type Product, type ProductStatus } from '@shared/types'
import { supportsGame } from '@shared/clients'
import { isChannelRelease } from '@shared/channel'
import { BASE_LANGUAGE, LANGUAGES } from '@shared/products'
import { api } from '../api'
import { inSequence, jobBusy, latestOf, releasesFor, statusOf } from '../catalog'
import { RailTop } from '../components/Brand'
import { useDismiss, Switch } from '../components/Controls'
import { IconGear } from '../components/Icons'
import { NoGame } from '../components/EmptyGames'
import { NotesModal } from '../components/NotesModal'
import { PackRow } from '../components/PackRow'
import { formatBytes, formatDate, formatNames } from '../format'
import { questsPlan, singlePlan } from '../pack-plan'
import { jobKey, useGame, useLanguageName, useStore } from '../store'
import { S } from '../strings'
import { ALL_AUTHORS, authorsOf, chosenAuthor, groupByAuthor, installAllHasWork, installAllPlan, type Author, type InstallAllPlan } from '../voices'

export function VoicePacksPage(): ReactNode {
  const { state, actions } = useStore()
  const languageName = useLanguageName()
  const game = useGame()
  const [confirmAll, setConfirm] = useState(false)
  // The team picked in Install All's question, when the language has several and none official.
  const [picked, setPicked] = useState<string | null>(null)
  const setConfirmAll = (open: boolean): void => {
    setConfirm(open)
    setPicked(null)
  }
  const pre = state.settings.includePrereleases

  const voices = useMemo(() => state.products.filter((p) => p.kind === 'voices'), [state.products])
  const releasedAnywhere = useMemo(() => voices.filter((p) => releasesFor(state.catalog, p.id, pre).length > 0), [voices, state.catalog, pre])
  const flavor = game?.flavor
  const releasedVoices = useMemo(() => releasedAnywhere.filter((p) => !!flavor && supportsGame(p, flavor)), [releasedAnywhere, flavor])
  const withRelease = useMemo(() => new Set(releasedVoices.map((p) => p.lang)), [releasedVoices])
  const gameStatuses = game ? state.statuses[game.id] : undefined
  // Installed packs with no release, a delisted team's among them: shown so they can be removed.
  const shelved = useMemo(() => {
    const installed = new Set((gameStatuses ?? []).filter((st) => st.state !== 'not-installed').map((st) => st.productId))
    const released = new Set(releasedVoices.map((p) => p.id))
    return voices.filter((p) => installed.has(p.id) && !released.has(p.id))
  }, [gameStatuses, releasedVoices, voices])
  const chosen = state.settings.voiceLanguage || BASE_LANGUAGE
  const languages = state.languages.length > 0 ? state.languages : LANGUAGES
  const shelvedLangs = new Set(shelved.map((p) => p.lang).filter((code): code is string => !!code))
  // A language the channel no longer lists at all is named by its code.
  const unlisted = [...shelvedLangs].filter((code) => !languages.some((l) => l.code === code)).map((code) => ({ code, name: code }))
  const chips = [...languages.filter((l) => withRelease.has(l.code) || shelvedLangs.has(l.code) || l.code === chosen), ...unlisted]

  if (!game) return <NoGame />

  // Nothing to choose a language for: every released pack is made for other games.
  const noneForGame = releasedAnywhere.length > 0 && releasedVoices.length === 0 && shelved.length === 0
  const inLang = voices.filter((p) => p.lang === chosen && supportsGame(p, game.flavor))
  const releasedInLang = releasedVoices.filter((p) => p.lang === chosen)
  const shown = [...releasedInLang, ...shelved.filter((p) => p.lang === chosen)]
  const authors = authorsOf(releasedInLang)
  const author = chosenAuthor(state.settings.voiceAuthors[chosen], authors)
  const byAuthor = (p: Product): boolean => author === ALL_AUTHORS || authors.keyOf(p) === author
  const chooseAuthor = (key: string): void => {
    setConfirmAll(false)
    void actions.setSettings({ voiceAuthors: { ...state.settings.voiceAuthors, [chosen]: key } })
  }
  const statusFor = (p: Product): ProductStatus | undefined => statusOf(state, game.id, p.id)

  const needed = (p: Product): boolean => {
    const s = statusFor(p)
    if (s?.state === 'linked' || jobBusy(state.jobs[jobKey(game.id, p.id)])) return false
    return (s?.state ?? 'not-installed') === 'not-installed'
  }
  const plan = installAllPlan(releasedInLang, authors, picked ?? author, needed)
  const todo = plan.kind === 'install' ? plan.products : []
  const anything = installAllHasWork(plan, releasedInLang, authors, needed)
  const totalBytes = todo.reduce((sum, p) => sum + (latestOf(state, game.id, p.id)?.assetSize ?? 0), 0)
  const lang = languageName(chosen)
  const installAll = (): void => {
    setConfirmAll(false)
    void inSequence(
      todo.map((p) => p.id),
      (id) => actions.install(game.id, id)
    )
  }
  // A section with nothing released still shows its first product, as not released; under one team's name it would
  // read as that team's.
  const listed = SECTIONS.flatMap((section) => {
    const some = shown.filter((p) => p.section === section)
    if (some.length > 0) return some.filter(byAuthor)
    return author === ALL_AUTHORS ? inLang.filter((p) => p.section === section).slice(0, 1) : []
  })
  const groups = groupByAuthor(listed, authorsOf(listed))
  const showInstallAll = chips.some((c) => c.code === chosen && withRelease.has(c.code))

  return (
    <div className="frame">
      <aside className="rail scroll" aria-label={S.voices.title}>
        <RailTop game={game} />
        <div className="rail-bottom">
          {showInstallAll &&
            (confirmAll ? (
              <InstallAllConfirm plan={plan} lang={lang} size={`~${formatBytes(totalBytes)}`} onPick={setPicked} onInstall={installAll} onCancel={() => setConfirmAll(false)} />
            ) : (
              <button type="button" className="btn btn-primary btn-play btn-wrap" disabled={!anything || !game.writable} onClick={() => setConfirmAll(true)}>
                {anything ? S.voices.installAll(lang) : S.voices.allInstalled(lang)}
              </button>
            ))}
        </div>
      </aside>

      <section className="center scroll">
        <div className="center-inner">
          <h1 className="page-title">{S.voices.title}</h1>
          {!noneForGame && (
            <div className="filter-group">
              <span className="field-label" id="voice-lang">
                {S.voices.languages}
              </span>
              <div className="pills" role="group" aria-labelledby="voice-lang">
                {chips.map((l) => (
                  <button
                    key={l.code}
                    type="button"
                    className="pill"
                    aria-pressed={chosen === l.code}
                    onClick={() => {
                      setConfirmAll(false)
                      void actions.setSettings({ voiceLanguage: l.code })
                    }}
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {authors.list.length > 1 && (
            <div className="filter-group">
              <span className="field-label" id="voice-author">
                {S.voices.author}
              </span>
              <div className="pills" role="group" aria-labelledby="voice-author">
                <button type="button" className="pill" aria-pressed={author === ALL_AUTHORS} onClick={() => chooseAuthor(ALL_AUTHORS)}>
                  {S.voices.allAuthors}
                </button>
                {authors.list.map((a) => (
                  <button key={a.key} type="button" className="pill" aria-pressed={author === a.key} onClick={() => chooseAuthor(a.key)}>
                    {authorName(a)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {noneForGame ? (
            <div className="card pad state-box">
              <h2>{S.voices.noneForGame(game.label)}</h2>
              <p className="muted">{S.voices.noneForGameText}</p>
            </div>
          ) : shown.length === 0 && releasedAnywhere.some((p) => p.lang === chosen) ? (
            <p className="card pad muted">{S.voices.noneForGameIn(game.label, lang)}</p>
          ) : shown.length === 0 ? (
            <p className="card pad muted">
              {S.common.notReleased}. {S.voices.nothingReleased}
            </p>
          ) : (
            <ul className="card list">
              {groups.map(({ author, rows }) => (
                <AuthorRows key={author.key} heading={groups.length > 1 ? authorName(author) : null} rows={rows} gameId={game.id} writable={game.writable} />
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}

interface ConfirmProps {
  plan: InstallAllPlan
  lang: string
  size: string
  onPick: (author: string) => void
  onInstall: () => void
  onCancel: () => void
}

/** Install All's confirmation; with several teams and none official, first the question whose packs. */
export function InstallAllConfirm({ plan, lang, size, onPick, onInstall, onCancel }: ConfirmProps): ReactNode {
  return (
    <div className="confirm" role="alertdialog" aria-label={S.voices.installAll(lang)}>
      {plan.kind === 'ask' ? (
        <>
          <p id="which-team">{S.voices.whichTeam}</p>
          <div className="pills" role="group" aria-labelledby="which-team">
            {plan.authors.map((a) => (
              <button key={a.key} type="button" className="pill" onClick={() => onPick(a.key)}>
                {authorName(a)}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p>{S.voices.confirmAll(plan.products.length, size, lang)}</p>
      )}
      <div className="confirm-actions">
        {plan.kind === 'install' && (
          <button type="button" className="btn btn-primary" disabled={plan.products.length === 0} onClick={onInstall}>
            {S.voices.confirmInstall}
          </button>
        )}
        <button type="button" className="btn" onClick={onCancel}>
          {S.common.cancel}
        </button>
      </div>
    </div>
  )
}

export function authorName(author: Author): string {
  return author.name ?? S.voices.pageAuthor
}

function AuthorRows({ heading, rows, gameId, writable }: { heading: string | null; rows: Product[]; gameId: string; writable: boolean }): ReactNode {
  return (
    <>
      {heading !== null && <li className="row-label">{heading}</li>}
      {SECTIONS.map((section) => {
        const own = rows.filter((p) => p.section === section)
        if (section !== 'quests') return own.map((p) => <VoiceRow key={p.id} product={p} gameId={gameId} writable={writable} />)
        const bundle = own.find((p) => p.pack === 'all') ?? null
        const sides = own.filter((p) => p.pack !== 'all')
        // Keyed by its products: another language's row must not inherit these ticks.
        if (sides.length > 0) return <QuestsRow key={sides.map((p) => p.id).join()} bundle={bundle} sides={sides} gameId={gameId} writable={writable} />
        return bundle && <VoiceRow key={bundle.id} product={bundle} gameId={gameId} writable={writable} />
      })}
    </>
  )
}

function packName(p: Product): string {
  if (p.section === 'quests' && p.pack && p.pack !== 'all') return S.voices.packNames[p.pack]
  return S.voices.sections[p.section ?? 'quests'].title
}

function QuestsRow({ bundle, sides, gameId, writable }: { bundle: Product | null; sides: Product[]; gameId: string; writable: boolean }): ReactNode {
  const { state } = useStore()
  const status = (id: string): ProductStatus | undefined => statusOf(state, gameId, id)
  // Null until the player ticks something, so the ticks follow statuses that arrive late.
  const [edited, setEdited] = useState<ReadonlySet<string> | null>(null)
  const plan = questsPlan(bundle, sides, edited, status, (id) => !!latestOf(state, gameId, id))
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const popRef = useRef<HTMLSpanElement>(null)
  useDismiss(popRef, open, close)

  const lead = plan.viaBundle && bundle ? bundle : (plan.chosen[0] ?? sides[0]!)
  const bytes = (ps: readonly Product[]): number => ps.reduce((sum, p) => sum + (latestOf(state, gameId, p.id)?.assetSize ?? 0), 0)
  const size = bytes(plan.viaBundle && bundle ? [bundle] : plan.chosen)
  const progress = !plan.present ? S.voices.notInstalled : plan.installed.length === plan.chosen.length ? null : S.voices.partsInstalled(plan.installed.length, plan.chosen.length)
  const toggle = (id: string, on: boolean): void => {
    const next = new Set(plan.ticked)
    if (on) next.add(id)
    else next.delete(id)
    setEdited(next)
  }

  return (
    <PackRow
      gameId={gameId}
      writable={writable}
      plan={plan}
      icon={lead.icon}
      title={
        <span className="row-title-parts">
          {S.voices.sections.quests.title}
          {!plan.whole && <span className="row-parts">{plan.chosen.map(packName).join(', ')}</span>}
          <span className="parts" ref={popRef} onKeyDown={(e) => e.key === 'Escape' && close()}>
            <button type="button" className="icon-btn icon-btn-sm" aria-label={S.voices.parts} title={S.voices.parts} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <IconGear size={15} />
            </button>
            {open && (
              <span className="parts-pop" role="group" aria-label={S.voices.parts}>
                {sides.map((p) => {
                  const on = plan.ticked.has(p.id)
                  const installed = plan.partState(p) !== 'not-installed' ? ` · ${S.voices.badge.installed}` : ''
                  return (
                    <Switch
                      key={p.id}
                      checked={on}
                      disabled={on && plan.ticked.size === 1}
                      onChange={(v) => toggle(p.id, v)}
                      label={packName(p)}
                      text={`${formatBytes(bytes([p]))}${installed}`}
                    />
                  )
                })}
              </span>
            )}
          </span>
        </span>
      }
      text={
        <>
          {rowMaker(sides[0]!)}
          {size > 0 ? `${formatBytes(size)} · ` : ''}
          {progress ?? installedText(status(lead.id))}
          <Release gameId={gameId} product={lead} title={S.voices.sections.quests.title} />
          <Donate product={lead} />
        </>
      }
    />
  )
}

/** A team that is not official is named, so a player knows whose code they install; its people follow. */
function makerOf(p: Product): string | null {
  const team = p.team?.official === false ? p.team.name : null
  const people = p.authors?.length ? formatNames(p.authors, 3) : null
  return team && people ? S.voices.teamWith(team, people) : (team ?? people)
}

function installedText(status: ProductStatus | undefined): string {
  return status?.installedVersion ? S.voices.installedVersion(status.installedVersion) : S.voices.badge.installed
}

function rowMaker(p: Product): string {
  const maker = makerOf(p)
  return maker ? `${S.voices.by(maker)} · ` : ''
}

function VoiceRow({ product, gameId, writable }: { product: Product; gameId: string; writable: boolean }): ReactNode {
  const { state } = useStore()
  const status = statusOf(state, gameId, product.id)
  const latest = latestOf(state, gameId, product.id)
  const present = (status?.state ?? 'not-installed') !== 'not-installed'
  const size = latest ? formatBytes(status?.delta ? status.delta.bytes : latest.assetSize) : ''
  const title = packName(product)
  return (
    <PackRow
      gameId={gameId}
      writable={writable}
      plan={singlePlan(product.id, status, !!latest)}
      icon={product.icon}
      title={title}
      text={
        <>
          {rowMaker(product)}
          {latest ? `${size} · ` : ''}
          {present && status?.installedVersion ? S.voices.installedVersion(status.installedVersion) : S.voices.notInstalled}
          <Release gameId={gameId} product={product} title={title} />
          <Donate product={product} />
        </>
      }
    />
  )
}

/** The donation page of the team that released the pack, opened in the browser. */
function Donate({ product }: { product: Product }): ReactNode {
  const url = product.donation
  if (!url) return null
  return (
    <>
      {' · '}
      <button type="button" className="link" title={url} onClick={() => void api().openDonation(product.id).catch(() => undefined)}>
        {S.voices.donate}
      </button>
    </>
  )
}

/** A row's release, which opens its notes. Always rendered, so open notes survive an update finishing. */
function Release({ gameId, product, title }: { gameId: string; product: Product; title: string }): ReactNode {
  const { state } = useStore()
  const [notesOpen, setNotesOpen] = useState(false)
  const closeNotes = useCallback(() => setNotesOpen(false), [])
  const latest = latestOf(state, gameId, product.id)
  const status = statusOf(state, gameId, product.id)
  const s = status?.state ?? 'not-installed'
  const dated = formatDate(latest?.publishedAt)
  const latestLabel = isChannelRelease(latest) ? dated : (latest?.version ?? '')
  // Every state shows some release, so its notes stay reachable.
  const release = s === 'up-to-date' || s === 'not-installed' ? dated : latestLabel
  const notes = latest?.notes ?? ''
  const lines = status?.lines
  const hasNews = !!notes || !!lines
  return (
    <>
      {latest && release ? (
        <>
          {s === 'update-available' ? ' → ' : ' · '}
          {hasNews ? (
            <button type="button" className="link link-version" aria-label={`${S.voices.whatsNew}: ${release}`} title={S.voices.whatsNew} onClick={() => setNotesOpen(true)}>
              {release}
            </button>
          ) : (
            release
          )}
        </>
      ) : null}
      {/* Out of the row: a dialog inside its text would sit in a <span> in an <li>. */}
      {notesOpen && hasNews && createPortal(<NotesModal title={title} version={latestLabel} notes={notes} lines={lines} onClose={closeNotes} />, document.body)}
    </>
  )
}
