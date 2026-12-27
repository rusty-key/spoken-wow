// The Keep Voice Files Outside AddOns switch as drawn in each state, and what a waiting move says it waits for.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { productById } from '../src/shared/products'
import { VOICE_FILES, type AudioOutside, type JobProgress, type Product } from '../src/shared/types'
import { AudioOutsideView, waitText } from '../src/renderer/src/components/AudioOutsideSwitch'
import { initial, jobKey, reducer, type State } from '../src/renderer/src/store'
import { setUiLanguage } from '../src/renderer/src/strings'

afterEach(() => setUiLanguage('enUS'))

const OFF: AudioOutside = { on: false, wanted: null, blocked: null, linked: null, left: [] }
const ES = productById('quests-audio-esES')!

const progress = (over: Partial<JobProgress>): JobProgress => ({ jobId: 'j', gameId: 'g1', lane: 'g1', productId: ES.id, action: 'install', phase: 'installing', received: 0, total: 0, bytesPerSecond: 0, ...over })
const move = (over: Partial<JobProgress> = {}): JobProgress => progress({ jobId: 'm', productId: VOICE_FILES, action: 'move', ...over })

function stateWith(jobs: JobProgress[], products: Product[] = [ES, productById('spoken')!]): State {
  return { ...initial, products, jobs: Object.fromEntries(jobs.map((j) => [jobKey(j.gameId, j.productId), j])) }
}

type ViewProps = Parameters<typeof AudioOutsideView>[0]
function draw(props: Partial<ViewProps>): string {
  const none = (): void => undefined
  return renderToStaticMarkup(createElement(AudioOutsideView, { now: OFF, asked: null, confirming: null, job: undefined, waiting: '', error: '', onChange: none, onMove: none, onDismiss: none, onCancel: none, ...props }))
}
const checked = (html: string): boolean => /<input[^>]* checked=""/.test(html)
const disabled = (html: string): boolean => /<input[^>]* disabled=""/.test(html)

describe('the switch', () => {
  it('shows the position asked for at once, and the real one when nothing is asked', () => {
    expect(checked(draw({}))).toBe(false)
    expect(checked(draw({ asked: true }))).toBe(true)
    expect(checked(draw({ now: { ...OFF, on: true }, asked: false }))).toBe(false)
    expect(checked(draw({ now: { ...OFF, wanted: true }, job: move({ phase: 'queued' }) }))).toBe(true)
    expect(checked(draw({ now: { ...OFF, on: true, wanted: false }, job: move() }))).toBe(false)
  })

  it('says what a waiting move waits for, with a way to cancel', () => {
    const html = draw({ now: { ...OFF, wanted: true }, job: move({ phase: 'queued' }), waiting: 'Waiting for X' })
    expect(html).toContain('Waiting for X')
    expect(html).toContain('>Cancel</button>')
    expect(html).not.toContain('role="progressbar"')
  })

  it('shows how many files have moved, never as megabytes, with a way to cancel', () => {
    const html = draw({ now: { ...OFF, wanted: true }, job: move({ received: 12000, total: 48000, unit: 'files' }) })
    expect(html).toContain('aria-valuenow="25"')
    expect(html).toContain('12,000 of 48,000 files')
    expect(html).not.toMatch(/\d [KMG]B/)
    expect(html).toContain('>Cancel</button>')
  })

  it('is shown disabled with the reason when it is not available', () => {
    const html = draw({ now: { ...OFF, blocked: 'Needs Spoken 3.17.0' } })
    expect(disabled(html)).toBe(true)
    expect(html).toContain('Needs Spoken 3.17.0')
    expect(disabled(draw({}))).toBe(false)
  })

  it('asks once, with every reason to stop', () => {
    const linked = { ...OFF, linked: 'Interface' }
    const both = draw({ now: linked, asked: true, confirming: { linked: true, running: true } })
    expect(both).toContain('Interface is a link to another folder')
    expect(both).toContain('World of Warcraft is running')
    expect(both.split('>Move Anyway</button>')).toHaveLength(2)
    expect(draw({ now: linked, asked: true, confirming: { linked: true, running: false } })).not.toContain('is running')
    expect(draw({ asked: true, confirming: { linked: false, running: true } })).not.toContain('is a link')
    expect(draw({ now: linked })).not.toContain('Move Anyway')
  })

  it('keeps the message of a finished move, and shows a failure once', () => {
    expect(draw({ now: { ...OFF, on: true }, job: move({ phase: 'done', message: 'Restart the game' }) })).toContain('Restart the game')
    const failed = draw({ now: { ...OFF, blocked: 'No room' }, job: move({ phase: 'error', message: 'No room' }) })
    expect(failed.split('No room')).toHaveLength(2)
    expect(draw({ job: move({ phase: 'error', message: 'Disk full' }) })).toContain('Disk full')
  })
})

describe('what a waiting move waits for', () => {
  const waiting = move({ phase: 'queued' })
  const wait = (job: Partial<JobProgress>): string => waitText(stateWith([progress(job), waiting]), waiting)

  it('names the pack and how far its download is', () => {
    expect(wait({ phase: 'downloading', received: 42, total: 100 })).toBe('Waiting for Quests · Español (España) to finish downloading (42%)')
    expect(wait({ phase: 'extracting', received: 100, total: 100 })).toBe('Waiting for Quests · Español (España) to finish installing')
    expect(wait({ action: 'uninstall' })).toBe('Waiting for Quests · Español (España) to be removed')
    expect(wait({ productId: 'spoken' })).toBe('Waiting for Spoken to finish installing')
    expect(wait({ productId: 'publish/github', action: 'publish' })).toBe('Waiting for a pack upload to finish')
  })

  it('looks at other games only when they share the AddOns folder', () => {
    expect(wait({ gameId: 'g2', lane: 'g2' })).toBe('Waiting')
    expect(wait({ gameId: 'g2' })).toContain('Quests')
    expect(wait({ phase: 'queued' })).toBe('Waiting')
  })
})

describe('the store', () => {
  it("an old job's cancel does not hide the one that took its place", () => {
    const s = reducer(stateWith([move({ jobId: 'new', phase: 'queued' })]), { type: 'job', job: move({ jobId: 'old', phase: 'cancelled' }) })
    expect(s.jobs[jobKey('g1', VOICE_FILES)]?.jobId).toBe('new')
    expect(reducer(s, { type: 'job', job: move({ jobId: 'new', phase: 'cancelled' }) }).jobs).toEqual({})
  })
})
