import { useState, type ReactNode } from 'react'
import type { JobProgress } from '@shared/types'
import { jobBusy, statusOf } from '../catalog'
import { singlePlan, type RowPlan } from '../pack-plan'
import { jobKey, useStore } from '../store'
import { S } from '../strings'
import { IconAlert, IconCheck, IconLink, IconX } from './Icons'
import { JobBar } from './JobBar'

interface Props {
  gameId: string
  /** The product id: `quests-audio-deDE`, `community/elune-quests-deDE`. */
  productId: string
  writable: boolean
  /** Why nothing may be installed or removed here, besides a read-only folder. */
  blockedReason?: string | null
  /** False when there is nothing to install and nothing installed. */
  released: boolean
  /** For a row over several products: what it shows and what its buttons act on. */
  plan?: RowPlan
  /** Every product whose jobs the row shows, for a row over several. */
  productIds?: readonly string[]
  title: ReactNode
  /** The first muted line under the title. */
  text: ReactNode
  /** More lines under it. */
  children?: ReactNode
}

/** One pack in a list: title, state badge, and Install / Update / Remove or the job's progress bar. */
export function PackRow({ gameId, productId, writable, blockedReason, released, plan: given, productIds, title, text, children }: Props): ReactNode {
  const { state, actions } = useStore()
  const [confirm, setConfirm] = useState(false)
  const status = statusOf(state, gameId, productId)
  const plan = given ?? singlePlan(productId, status, released)
  const ids = productIds ?? [productId]
  const jobOf = (id: string): JobProgress | undefined => state.jobs[jobKey(gameId, id)]
  const job = ids.map(jobOf).find(jobBusy)
  const failedId = ids.find((id) => jobOf(id)?.phase === 'error')
  const failed = failedId ? jobOf(failedId) : undefined
  const reason = blockedReason ?? (writable ? null : S.common.readOnly)

  const s = plan.state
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
  // One after another: two jobs at once would race over the same AddOns folder.
  const run = (targets: readonly string[], fn: (id: string) => Promise<unknown>): void => {
    void (async () => {
      for (const id of targets) await fn(id)
    })()
  }
  const install = (targets: readonly string[]): void => run(targets, (id) => actions.install(gameId, id))
  const retry = (): void => {
    if (!failedId) return
    if (failed?.action === 'uninstall') void actions.uninstall(gameId, failedId)
    else if (failed?.action === 'repair') void actions.repair(gameId, failedId)
    else void actions.install(gameId, failedId)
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
  } else if (plan.linked) {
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
      <div className="row-main">
        <span className="row-title">{title}</span>
        <span className="row-text">{text}</span>
        {children}
        {reason && !job && !plan.linked && (
          <span className="row-note">
            <IconAlert size={14} />
            {reason}
          </span>
        )}
        {failed && failedId && (
          <span className="row-error" role="alert">
            <IconAlert size={14} />
            {failed.message ?? S.jobs.error}
            <button type="button" className="link" onClick={retry}>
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
