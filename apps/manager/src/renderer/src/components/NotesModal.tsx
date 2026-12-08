import { memo, useEffect, useRef, type ReactNode } from 'react'
import type { LineChanges } from '@shared/types'
import { Markdown } from '../markdown'
import { S } from '../strings'

interface Props {
  title: string
  version: string
  notes: string
  lines?: LineChanges
  onClose: () => void
}

const KINDS = ['added', 'updated', 'removed'] as const

export const NotesModal = memo(function NotesModal({ title, version, notes, lines, onClose }: Props): ReactNode {
  const close = useRef<HTMLButtonElement>(null)

  // Only on opening: the row behind redraws on every job tick, and focus would snap back to Close.
  useEffect(() => close.current?.focus(), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-notes" role="dialog" aria-modal="true" aria-labelledby="notes-title">
        <p className="eyebrow">{S.voices.whatsNew}</p>
        <h2 id="notes-title" className="modal-title">
          {title}
        </h2>
        <p className="modal-note">{version}</p>
        <div className="modal-notes-body">
          {lines && (
            <div className="md">
              <ul>
                {KINDS.filter((k) => lines[k] > 0).map((k) => (
                  <li key={k}>{S.voices.lines[k](lines[k])}</li>
                ))}
              </ul>
            </div>
          )}
          {notes && <Markdown text={notes} />}
        </div>
        <div className="modal-actions">
          <button ref={close} type="button" className="btn" onClick={onClose}>
            {S.window.close}
          </button>
        </div>
      </div>
    </div>
  )
})
