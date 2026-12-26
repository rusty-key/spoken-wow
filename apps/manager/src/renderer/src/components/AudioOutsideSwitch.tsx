import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { VOICE_FILES, type AudioOutside, type GameInstall, type JobProgress } from '@shared/types'
import { api, errorText } from '../api'
import { jobBusy, languageName } from '../catalog'
import { jobKey, useStore, type State } from '../store'
import { S } from '../strings'
import { packName } from '../voices'
import { Switch } from './Controls'
import { JobBar } from './JobBar'

function jobName(state: State, productId: string): string | undefined {
  if (productId === 'spoken') return 'Spoken'
  const product = state.products.find((p) => p.id === productId)
  if (!product) return state.community.packs.find((p) => `community/${p.id}` === productId)?.title
  const { lang } = product
  return lang ? `${packName(product)} · ${state.languages.find((l) => l.code === lang)?.name ?? languageName(lang)}` : packName(product)
}

/** What a waiting job of `game` waits for: the one running on its AddOns folder. */
export function waitText(state: State, game: GameInstall): string {
  const folder = game.addOnsPath.toLowerCase()
  const sharing = new Set(state.games.filter((g) => g.id === game.id || g.addOnsPath.toLowerCase() === folder).map((g) => g.id))
  const running = Object.values(state.jobs).find((j) => sharing.has(j.gameId) && jobBusy(j) && j.phase !== 'queued')
  if (running?.action === 'publish') return S.jobs.waitPublish
  const name = running && jobName(state, running.productId)
  if (!name) return S.jobs.queued
  if (running.action === 'uninstall') return S.jobs.waitRemove(name)
  if (running.phase !== 'downloading' || running.total <= 0) return S.jobs.waitInstall(name)
  return S.jobs.waitDownload(name, Math.min(100, Math.floor((running.received / running.total) * 100)))
}

export function AudioOutsideSwitch({ game }: { game: GameInstall }): ReactNode {
  const { state, actions } = useStore()
  const [now, setNow] = useState<AudioOutside | null>(null)
  const [error, setError] = useState('')
  /** The position clicked, until the main process has taken it. */
  const [asked, setAsked] = useState<boolean | null>(null)
  const [confirming, setConfirming] = useState(false)
  const newest = useRef(0)
  /** Only the newest answer counts: an older one can arrive after it and would move the box back. */
  const load = useCallback(async (): Promise<void> => {
    const seq = ++newest.current
    const next = await api()
      .audioOutside(game.id)
      .catch(() => null)
    if (next && seq === newest.current) setNow(next)
  }, [game.id])
  const job = state.jobs[jobKey(game.id, VOICE_FILES)]
  // The statuses are asked for again when a job ends, and any of them can change this: the move, or a newer Spoken.
  // The reason it is not available comes in the window's language.
  useEffect(() => void load(), [load, state.statuses[game.id], state.games, state.settings.uiLanguage, job?.jobId, job?.phase])
  if (!now) return null

  const move = async (on: boolean): Promise<void> => {
    setConfirming(false)
    try {
      await api().setAudioOutside(game.id, on)
      await load()
    } catch (e) {
      setError(errorText(e))
    }
    setAsked(null)
  }
  const change = async (on: boolean): Promise<void> => {
    setError('')
    setAsked(on)
    const running = await api()
      .gameRunning(game.id)
      .catch(() => false)
    if (running) setConfirming(true)
    else await move(on)
  }
  return (
    <AudioOutsideView
      now={now}
      asked={asked}
      confirming={confirming}
      job={job}
      waiting={job?.phase === 'queued' ? waitText(state, game) : ''}
      error={error}
      onChange={(on) => void change(on)}
      onMove={() => asked !== null && void move(asked)}
      onDismiss={() => {
        setConfirming(false)
        setAsked(null)
      }}
      onCancel={() => job && actions.cancel(job.jobId)}
    />
  )
}

interface ViewProps {
  now: AudioOutside
  asked: boolean | null
  /** The game runs, and the player has not yet said to move anyway. */
  confirming: boolean
  job: JobProgress | undefined
  waiting: string
  error: string
  onChange: (on: boolean) => void
  onMove: () => void
  onDismiss: () => void
  onCancel: () => void
}

export function AudioOutsideView({ now, asked, confirming, job, waiting, error, onChange, onMove, onDismiss, onCancel }: ViewProps): ReactNode {
  const busy = jobBusy(job)
  const settled = !busy && asked === null
  const failed = error || (job?.phase === 'error' ? (job.message ?? S.jobs.error) : '')
  return (
    <div className={`switches audio-outside${now.blocked ? ' is-blocked' : ''}`}>
      <Switch
        checked={asked ?? now.wanted ?? now.on}
        disabled={!settled || now.wanted !== null || now.blocked !== null}
        onChange={onChange}
        label={S.settings.audioOutside}
        text={S.settings.audioOutsideText}
      />
      {confirming && <MoveWhileRunning onMove={onMove} onCancel={onDismiss} />}
      {busy && job.phase === 'queued' && (
        <div className="audio-outside-wait">
          <span className="muted">{waiting}</span>
          <button type="button" className="link" onClick={onCancel}>
            {S.common.cancel}
          </button>
        </div>
      )}
      {busy && job.phase !== 'queued' && <JobBar job={job} size="sm" onCancel={onCancel} />}
      {settled && now.blocked && <p className="muted">{now.blocked}</p>}
      {settled && job?.phase === 'done' && job.message && (
        <p className="muted" role="status">
          {job.message}
        </p>
      )}
      {settled && now.left.length > 0 && <p className="muted">{S.settings.audioOutsideLeft(now.left.join(', '))}</p>}
      {settled && failed && failed !== now.blocked && (
        <p className="text-error" role="alert">
          {failed}
        </p>
      )}
    </div>
  )
}

function MoveWhileRunning({ onMove, onCancel }: { onMove: () => void; onCancel: () => void }): ReactNode {
  return (
    <div className="confirm" role="alertdialog" aria-label={S.settings.audioOutside}>
      <p>{S.settings.audioOutsideRunning}</p>
      <div className="confirm-actions">
        <button type="button" className="btn" onClick={onMove}>
          {S.settings.moveAnyway}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {S.common.cancel}
        </button>
      </div>
    </div>
  )
}
