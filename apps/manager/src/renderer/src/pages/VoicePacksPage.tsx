import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SECTIONS, type Product, type ProductStatus } from '@shared/types'
import { isChannelRelease } from '@shared/channel'
import { BASE_LANGUAGE, LANGUAGES } from '@shared/products'
import { jobBusy, latestOf, releasesFor, statusOf } from '../catalog'
import { RailTop } from '../components/Brand'
import { IconAlert, IconCheck, IconGear, IconX } from '../components/Icons'
import { JobBar } from '../components/JobBar'
import { NoGame } from '../components/EmptyGames'
import { NotesModal } from '../components/NotesModal'
import { PackRow } from '../components/PackRow'
import { formatBytes, formatDate, formatNames } from '../format'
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
  const releasedVoices = useMemo(() => voices.filter((p) => releasesFor(state.catalog, p.id, pre).length > 0), [voices, state.catalog, pre])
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

  const inLang = voices.filter((p) => p.lang === chosen)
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
    void (async () => {
      for (const p of todo) await actions.install(game.id, p.id)
    })()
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

          {shown.length === 0 ? (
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
        if (sides.length > 0) return <QuestsRow key="quests" bundle={bundle} sides={sides} gameId={gameId} writable={writable} />
        return bundle && <VoiceRow key={bundle.id} product={bundle} gameId={gameId} writable={writable} />
      })}
    </>
  )
}

function packName(p: Product): string {
  if (p.section === 'quests' && p.pack && p.pack !== 'all') return S.voices.packNames[p.pack]
  return S.voices.sections[p.section ?? 'quests'].title
}

/** With every part ticked and none installed, Install takes the bundle: one download instead of four. */
function QuestsRow({ bundle, sides, gameId, writable }: { bundle: Product | null; sides: Product[]; gameId: string; writable: boolean }): ReactNode {
  const { state, actions } = useStore()
  const stateOf = (p: Product): ProductStatus['state'] => statusOf(state, gameId, p.id)?.state ?? 'not-installed'
  // The bundle's folders are its parts' folders, so an installed bundle is every part installed.
  const bundleState = bundle ? stateOf(bundle) : 'not-installed'
  const partState = (p: Product): ProductStatus['state'] => (bundleState !== 'not-installed' ? bundleState : stateOf(p))
  const installed = sides.filter((p) => partState(p) !== 'not-installed')
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set((installed.length > 0 ? installed : sides).map((p) => p.id)))
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!popRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const chosen = sides.filter((p) => ticked.has(p.id))
  const whole = chosen.length === sides.length
  const present = chosen.filter((p) => partState(p) !== 'not-installed')
  const missing = chosen.filter((p) => partState(p) === 'not-installed')
  const stale = chosen.filter((p) => partState(p) === 'update-available')
  const useBundle = !!bundle && whole && (bundleState !== 'not-installed' || present.length === 0)
  const members = useBundle ? [bundle] : chosen
  const job = [bundle, ...sides].map((p) => p && state.jobs[jobKey(gameId, p.id)]).find((j) => j && jobBusy(j))
  const failed = [bundle, ...sides].map((p) => p && { p, j: state.jobs[jobKey(gameId, p.id)] }).find((x) => x?.j?.phase === 'error')
  const latest = latestOf(state, gameId, (members[0] ?? sides[0]!).id)
  const bytes = (ps: (Product | null)[]): number => ps.reduce((sum, p) => sum + (p ? (latestOf(state, gameId, p.id)?.assetSize ?? 0) : 0), 0)
  const size = formatBytes(bytes(useBundle ? [bundle] : chosen))
  const maker = makerOf(sides[0]!)
  const reason = writable ? null : S.common.readOnly

  const run = (fn: (id: string) => Promise<unknown>, ps: Product[]): void => {
    void (async () => {
      for (const p of ps) await fn(p.id)
    })()
  }
  const install = (): void => run((id) => actions.install(gameId, id), useBundle ? [bundle!] : missing)
  const update = (): void => run((id) => actions.install(gameId, id), bundleState === 'update-available' ? [bundle!] : stale)
  const remove = (): void => run((id) => actions.uninstall(gameId, id), bundleState !== 'not-installed' ? [bundle!] : present)

  const all = present.length === chosen.length && chosen.length > 0
  const badge = !all ? null : stale.length > 0 ? (
    <span className="badge badge-warn">
      <IconAlert size={13} />
      {S.voices.badge.update}
    </span>
  ) : (
    <span className="badge badge-ok">
      <IconCheck size={13} />
      {S.voices.badge.installed}
    </span>
  )
  const progress = present.length === 0 ? S.voices.notInstalled : all ? null : S.voices.partsInstalled(present.length, chosen.length)
  const dated = formatDate(latest?.publishedAt)

  let action: ReactNode
  if (job) action = <JobBar job={job} size="sm" onCancel={() => actions.cancel(job.jobId)} />
  else if (!latest) action = <span className="muted">{S.common.notReleased}</span>
  else if (confirm)
    action = (
      <span className="inline-confirm">
        <span>{S.voices.confirmRemove}</span>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          onClick={() => {
            setConfirm(false)
            remove()
          }}
        >
          {S.common.remove}
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setConfirm(false)}>
          {S.common.keep}
        </button>
      </span>
    )
  else
    action = (
      <span className="row-buttons">
        {missing.length > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={!!reason} onClick={install}>
            {S.voices.install}
          </button>
        )}
        {stale.length > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={!!reason} onClick={update}>
            {S.voices.update}
          </button>
        )}
        {present.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={!!reason} onClick={() => setConfirm(true)}>
            {S.common.remove}
          </button>
        )}
      </span>
    )

  const toggle = (id: string, on: boolean): void => {
    const next = new Set(ticked)
    if (on) next.add(id)
    else next.delete(id)
    setTicked(next)
  }

  return (
    <li className="row pack-row">
      <div className="row-main">
        <span className="row-title row-title-parts">
          {S.voices.sections.quests.title}
          {!whole && <span className="row-parts">{chosen.map(packName).join(', ')}</span>}
          <span className="parts" ref={popRef}>
            <button type="button" className="icon-btn icon-btn-sm" aria-label={S.voices.parts} title={S.voices.parts} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <IconGear size={15} />
            </button>
            {open && (
              <div className="parts-pop" role="group" aria-label={S.voices.parts}>
                {sides.map((p) => {
                  const on = ticked.has(p.id)
                  const st = partState(p)
                  return (
                    <label key={p.id} className="switch parts-item">
                      <input type="checkbox" checked={on} disabled={on && ticked.size === 1} onChange={(e) => toggle(p.id, e.target.checked)} />
                      <span className="switch-track" aria-hidden="true" />
                      <span className="switch-copy">
                        <span className="switch-label">{packName(p)}</span>
                        <span className="switch-text">
                          {formatBytes(bytes([p]))}
                          {st !== 'not-installed' ? ` · ${S.voices.badge.installed}` : ''}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </span>
        </span>
        <span className="row-text">
          {maker ? `${S.voices.by(maker)} · ` : ''}
          {latest ? `${size} · ` : ''}
          {progress ? `${progress}${dated ? ' · ' : ''}` : ''}
          {dated}
        </span>
        {failed?.j && (
          <span className="row-error" role="alert">
            <IconAlert size={14} />
            {failed.j.message ?? S.jobs.error}
            <button type="button" className="icon-btn icon-btn-sm" aria-label={S.common.dismiss} onClick={() => actions.dismissJob(jobKey(gameId, failed.p!.id))}>
              <IconX size={13} />
            </button>
          </span>
        )}
      </div>
      {!job && badge}
      <div className="row-action">{action}</div>
    </li>
  )
}

/** A team that is not official is named, so a player knows whose code they install; its people follow. */
function makerOf(p: Product): string | null {
  const team = p.team?.official === false ? p.team.name : null
  const people = p.authors?.length ? formatNames(p.authors, 3) : null
  return team && people ? S.voices.teamWith(team, people) : (team ?? people)
}

function VoiceRow({ product, gameId, writable }: { product: Product; gameId: string; writable: boolean }): ReactNode {
  const { state } = useStore()
  const status = statusOf(state, gameId, product.id)
  const latest = latestOf(state, gameId, product.id)
  const s = status?.state ?? 'not-installed'
  const present = s !== 'not-installed'
  const channel = isChannelRelease(latest)
  const size = latest ? formatBytes(status?.delta ? status.delta.bytes : latest.assetSize) : ''
  const dated = formatDate(latest?.publishedAt)
  const latestLabel = channel ? dated : (latest?.version ?? '')
  // Every state shows some release, so its notes stay reachable.
  const release = s === 'up-to-date' || s === 'not-installed' ? dated : latestLabel
  const maker = makerOf(product)
  const title = packName(product)
  const notes = latest?.notes ?? ''
  // Here, not in the link: the link moves when an update finishes, and open notes must survive it.
  const [notesOpen, setNotesOpen] = useState(false)
  const closeNotes = useCallback(() => setNotesOpen(false), [])
  return (
    <PackRow
      gameId={gameId}
      productId={product.id}
      writable={writable}
      released={!!latest}
      title={title}
      text={
        <>
          {maker ? `${S.voices.by(maker)} · ` : ''}
          {latest ? `${size} · ` : ''}
          {present && status?.installedVersion ? S.voices.installedVersion(status.installedVersion) : S.voices.notInstalled}
          {latest && release ? (
            <>
              {s === 'update-available' ? ' → ' : ' · '}
              {notes ? (
                <button type="button" className="link link-version" aria-label={`${S.voices.whatsNew}: ${release}`} title={S.voices.whatsNew} onClick={() => setNotesOpen(true)}>
                  {release}
                </button>
              ) : (
                release
              )}
            </>
          ) : null}
          {/* Out of the row: a dialog inside its text would sit in a <span> in an <li>. */}
          {notesOpen && notes && createPortal(<NotesModal title={title} version={latestLabel} notes={notes} onClose={closeNotes} />, document.body)}
        </>
      }
    />
  )
}
