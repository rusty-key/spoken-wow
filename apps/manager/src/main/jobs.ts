// Runs install and uninstall jobs: one at a time per AddOns folder, the rest wait in a queue.
import { randomUUID } from 'node:crypto'
import type { JobProgress } from '../shared/types'
import { isAbortError, plainMessage, PlainError } from './errors'
import { log } from './state'
import { t } from './i18n'

export interface JobSpec {
  gameId: string
  /** Jobs on one lane never run side by side; games sharing an AddOns folder must share a lane. Default: the game's id. */
  lane?: string
  productId: string
  action: JobProgress['action']
  /** The work. Emits its own progress and `done`; throws to fail. */
  run: (ctx: { jobId: string; signal: AbortSignal; emit: (p: JobProgress) => void }) => Promise<void>
  version?: string
  /** Called when the job is cancelled while queued, since `run` will then never be called. */
  onDropped?: () => void
  /** Called once with how the job ended. */
  onEnded?: (phase: 'done' | 'error' | 'cancelled') => void
}

interface Job {
  id: string
  lane: string
  spec: JobSpec
  controller: AbortController
  state: 'queued' | 'running' | 'finished'
}

export class JobManager {
  private queues = new Map<string, Job[]>()
  private running = new Set<string>()
  private jobs = new Map<string, Job>()
  private waiters: (() => void)[] = []

  constructor(private broadcast: (p: JobProgress) => void) {}

  /**
   * Queues a job and returns its id. The same product on the same game while one is waiting or running gives that job's
   * id, unless that one was cancelled and is still stopping.
   */
  enqueue(spec: JobSpec): string {
    for (const j of this.jobs.values()) {
      if (
        j.state !== 'finished' &&
        !j.controller.signal.aborted &&
        j.spec.gameId === spec.gameId &&
        j.spec.productId === spec.productId &&
        j.spec.action === spec.action
      ) {
        return j.id
      }
    }
    const job: Job = { id: randomUUID(), lane: spec.lane ?? spec.gameId, spec, controller: new AbortController(), state: 'queued' }
    this.jobs.set(job.id, job)
    const q = this.queues.get(job.lane) ?? []
    q.push(job)
    this.queues.set(job.lane, q)
    this.publish(job, 'queued', q.length > 1 || this.running.has(job.lane) ? t('jobs.waiting') : undefined)
    void this.pump(job.lane)
    return job.id
  }

  /** Stops a job: a queued one is dropped, a running one is aborted. */
  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId)
    if (!job || job.state === 'finished') return false
    if (job.state === 'queued') {
      const q = this.queues.get(job.lane) ?? []
      this.queues.set(
        job.lane,
        q.filter((j) => j !== job)
      )
      job.state = 'finished'
      this.jobs.delete(job.id)
      this.tell(() => job.spec.onDropped?.())
      this.tell(() => job.spec.onEnded?.('cancelled'))
      this.publish(job, 'cancelled', t('errors.cancelled'))
      this.settle()
      return true
    }
    job.controller.abort()
    return true
  }

  /** Leaves out removing an addon and publishing a pack: the player asked for those, so they finish. */
  installsOf(gameId: string): string[] {
    const installs = ['install', 'repair', 'move']
    return [...this.jobs.values()].filter((j) => j.spec.gameId === gameId && installs.includes(j.spec.action)).map((j) => j.id)
  }

  /** Stops every job (queued ones are dropped, running ones roll back) and resolves when all have ended. */
  async cancelAll(): Promise<void> {
    for (const id of this.active()) this.cancel(id)
    if (this.jobs.size === 0) return
    await new Promise<void>((resolve) => this.waiters.push(resolve))
  }

  private settle(): void {
    if (this.jobs.size > 0) return
    for (const resolve of this.waiters.splice(0)) resolve()
  }

  /** Jobs that are waiting or running. */
  active(): string[] {
    return [...this.jobs.values()].filter((j) => j.state !== 'finished').map((j) => j.id)
  }

  busy(lane: string, productId: string): boolean {
    return [...this.jobs.values()].some((j) => j.state !== 'finished' && j.lane === lane && j.spec.productId === productId)
  }

  private publish(job: Job, phase: JobProgress['phase'], message?: string): void {
    this.emit(job, {
      jobId: job.id,
      gameId: job.spec.gameId,
      productId: job.spec.productId,
      action: job.spec.action,
      phase,
      received: 0,
      total: 0,
      bytesPerSecond: 0,
      ...(job.spec.version ? { version: job.spec.version } : {}),
      ...(message ? { message } : {})
    })
  }

  private emit(job: Job, progress: JobProgress): void {
    try {
      this.broadcast({ ...progress, lane: job.lane })
    } catch (err) {
      log('Could not send job progress:', err)
    }
  }

  /** A hook that throws must not stop the jobs behind it, or a quit that waits for them all. */
  private tell(hook: () => void): void {
    try {
      hook()
    } catch (err) {
      log('A job ended, but what follows it failed:', err)
    }
  }

  private async pump(lane: string): Promise<void> {
    if (this.running.has(lane)) return
    const q = this.queues.get(lane) ?? []
    const job = q.shift()
    if (!job) return
    this.running.add(lane)
    job.state = 'running'
    let ended = false
    let outcome: 'done' | 'error' | 'cancelled' = 'done'
    try {
      await job.spec.run({
        jobId: job.id,
        signal: job.controller.signal,
        emit: (p) => {
          if (p.phase === 'done') {
            // Over from here on: a new request for the same thing is a new job, not this one.
            ended = true
            job.state = 'finished'
            this.jobs.delete(job.id)
          }
          this.emit(job, p)
        }
      })
      if (!ended) this.publish(job, 'done')
    } catch (err) {
      // A plain error wins over a cancel: a cancelled install whose rollback failed must say so.
      if (!(err instanceof PlainError) && (isAbortError(err) || job.controller.signal.aborted)) {
        outcome = 'cancelled'
        this.publish(job, 'cancelled', t('errors.cancelled'))
      } else {
        outcome = 'error'
        log(`Job ${job.spec.action} ${job.spec.productId} failed:`, err)
        this.publish(job, 'error', plainMessage(err))
      }
    } finally {
      job.state = 'finished'
      this.jobs.delete(job.id)
      this.running.delete(lane)
      this.tell(() => job.spec.onEnded?.(outcome))
      this.settle()
      void this.pump(lane)
    }
  }
}
