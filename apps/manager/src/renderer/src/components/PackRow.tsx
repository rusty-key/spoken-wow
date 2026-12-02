import { useEffect, useState, type ReactNode } from 'react'
import type { JobProgress } from '@shared/types'
import { api } from '../api'
import { inSequence, jobBusy } from '../catalog'
import type { RowPlan } from '../pack-plan'
import { jobKey, useStore } from '../store'
import { S } from '../strings'
import { IconAlert, IconCheck, IconLink, IconX } from './Icons'
import { JobBar } from './JobBar'

interface Props {
  gameId: string
  writable: boolean
  /** Why nothing may be installed or removed here, besides a read-only folder. */
  blockedReason?: string | null
  plan: RowPlan
  title: ReactNode
  /** The sha256 of the pack's icon on the channel; none shows no icon. */
  icon?: string
  /** The first muted line under the title. */
  text: ReactNode
  /** More lines under it. */
  children?: ReactNode
}

/** One pack in a list: title, state badge, and Install / Update / Remove or the job's progress bar. */
export function PackRow({ gameId, writable, blockedReason, plan, title, icon, text, children }: Props): ReactNode {
  const { state, actions } = useStore()
  const [confirm, setConfirm] = useState(false)
  const jobOf = (id: string): JobProgress | undefined => state.jobs[jobKey(gameId, id)]
  const job = plan.ids.map(jobOf).find(jobBusy)
  const failedId = plan.ids.find((id) => jobOf(id)?.phase === 'error')
  const failed = failedId ? jobOf(failedId) : undefined
  const reason = blockedReason ?? (writable ? null : S.common.readOnly)

  const s = plan.state
  const linked = s === 'linked'
  const badge =
    s === 'up-to-date' ? (
      <span className="badge badge-ok">
        <IconCheck size={13} />
        {S.voices.badge.installed}
      </span>
    ) : s === 'update-available' ? (
      <span className="badge badge-warn">
        <IconAlert size={13} />
        {S.voices.badge.update}
      </span>
    ) : s === 'linked' ? (
      <span className="badge badge-dev">
        <IconLink size={13} />
        {S.voices.badge.linked}
      </span>
    ) : s === 'ahead' ? (
      <span className="badge badge-ok">{S.voices.badge.ahead}</span>
    ) : s === 'unknown' ? (
      <span className="badge badge-muted">{S.voices.badge.unknown}</span>
    ) : null

  const label = (base: string): string => (plan.needsSpoken ? S.voices.withSpoken(base) : base)
  const run = (targets: readonly string[], fn: (id: string) => Promise<unknown>): void => void inSequence(targets, fn)
  const install = (targets: readonly string[]): void => run(targets, (id) => actions.install(gameId, id))
  const retry = (id: string): void => {
    if (failed?.action === 'uninstall') void actions.uninstall(gameId, id)
    else if (failed?.action === 'repair') void actions.repair(gameId, id)
    else void actions.install(gameId, id)
  }

  let action: ReactNode
  if (job) {
    action = <JobBar job={job} size="sm" onCancel={() => actions.cancel(job.jobId)} />
  } else if (!plan.released && !plan.present) {
    action = <span className="muted">{S.common.notReleased}</span>
  } else if (confirm) {
    action = (
      <span className="inline-confirm">
        <span>{S.voices.confirmRemove}</span>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          onClick={() => {
            setConfirm(false)
            run(plan.remove, (id) => actions.uninstall(gameId, id))
          }}
        >
          {S.common.remove}
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setConfirm(false)}>
          {S.common.keep}
        </button>
      </span>
    )
  } else if (linked) {
    action = null
  } else {
    action = (
      <span className="row-buttons">
        {plan.install.length > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={!!reason} onClick={() => install(plan.install)}>
            {label(S.voices.install)}
          </button>
        )}
        {plan.update.length > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={!!reason} onClick={() => install(plan.update)}>
            {label(S.voices.update)}
          </button>
        )}
        {plan.repair.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={!!reason} onClick={() => run(plan.repair, (id) => actions.repair(gameId, id))}>
            {S.common.repair}
          </button>
        )}
        {plan.remove.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={!!reason} onClick={() => setConfirm(true)}>
            {S.common.remove}
          </button>
        )}
      </span>
    )
  }

  return (
    <li className="row pack-row">
      {icon && <PackIcon sha256={icon} />}
      <div className="row-main">
        <span className="row-title">{title}</span>
        <span className="row-text">{text}</span>
        {children}
        {reason && !job && !linked && (
          <span className="row-note">
            <IconAlert size={14} />
            {reason}
          </span>
        )}
        {failedId && (
          <span className="row-error" role="alert">
            <IconAlert size={14} />
            {failed?.message ?? S.jobs.error}
            <button type="button" className="link" onClick={() => retry(failedId)}>
              {S.common.retry}
            </button>
            <button type="button" className="icon-btn icon-btn-sm" aria-label={S.common.dismiss} onClick={() => actions.dismissJob(jobKey(gameId, failedId))}>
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

/** The icon the game shows beside the pack in its AddOns list; nothing until it arrives, or if it never does. */
function PackIcon({ sha256 }: { sha256: string }): ReactNode {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    setSrc(null)
    void api()
      .packIcon(sha256)
      .then((url) => current && setSrc(url))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [sha256])
  return src ? <img className="pack-icon" src={src} alt="" width={32} height={32} /> : null
}
