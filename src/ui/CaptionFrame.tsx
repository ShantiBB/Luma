import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import type { Settings } from '../library/settings'
import type { Session } from '../session/session'
import type { Cue } from '../subtitles/timeline'
import { changeSettings } from './sidebar/layout'
import { usePanelText } from './sidebar/labels'

type Drag = {
  mode: 'move' | 'resize'
  x: number
  y: number
  resizeSpan: number
  videoHeight: number
  bottom: number
  size: number
  translation: number
}

function dragValues(start: Drag, event: PointerEvent) {
  const up = start.y - event.clientY
  if (start.mode === 'move') {
    const bottom = start.bottom + (up * 100) / start.videoHeight
    return { subtitleBottom: Math.max(0, Math.min(90, Math.round(bottom))) }
  }
  // The upper-right corner scales around the fixed bottom centre.
  const outward = event.clientX - start.x + up
  const factor = Math.max(
    12 / start.size,
    10 / start.translation,
    Math.min(96 / start.size, 96 / start.translation, 1 + outward / start.resizeSpan),
  )
  return {
    subtitleSize: Math.round(start.size * factor),
    translationSize: Math.round(start.translation * factor),
  }
}

type Props = {
  session: Session
  settings: Settings
  active: readonly Cue[]
  preview: boolean
  children: (cue: Cue) => ReactNode
}

export function CaptionFrame({ session, settings, active, preview, children }: Props) {
  const p = usePanelText()
  const frame = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<ReturnType<typeof dragValues>>()
  const editable = !settings.subtitleLocked
  if (!active.length && !preview && !draft) return null

  function handle(mode: Drag['mode']) {
    return {
      onPointerDown(e: PointerEvent<HTMLDivElement>) {
        if (!e.isTrusted || !e.isPrimary || e.button !== 0 || !row.current || !frame.current) return
        e.preventDefault()
        const box = row.current.getBoundingClientRect()
        const area = frame.current.getBoundingClientRect()
        drag.current = {
          mode,
          x: e.clientX,
          y: e.clientY,
          resizeSpan: box.width / 2 + box.height,
          videoHeight: area.height,
          bottom: ((area.bottom - box.bottom) * 100) / area.height,
          size: settings.subtitleSize,
          translation: settings.translationSize,
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        setDraft(dragValues(drag.current, e))
      },
      onPointerMove(e: PointerEvent<HTMLDivElement>) {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
          setDraft(dragValues(drag.current, e))
      },
      onPointerUp(e: PointerEvent<HTMLDivElement>) {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        const patch = dragValues(drag.current, e)
        drag.current = null
        setDraft(undefined)
        session.store.setState({ settings: { ...settings, ...patch } })
        changeSettings(patch)
      },
      onLostPointerCapture() {
        drag.current = null
        setDraft(undefined)
      },
    }
  }

  const appearance = draft && editable ? { ...settings, ...draft } : settings
  const pixels = (value: number) =>
    settings.subtitleAutoScale ? 'calc(var(--luma-scale-unit, 1px) * ' + value + ')' : value + 'px'
  const style = {
    '--luma-size': pixels(appearance.subtitleSize),
    '--luma-translation-size': pixels(appearance.translationSize),
    '--luma-bottom': appearance.subtitleBottom + '%',
    '--luma-opacity': settings.subtitleOpacity + '%',
  } as CSSProperties

  return (
    <div ref={frame} className="luma-caption-frame" style={style}>
      <div ref={row} className="luma-caption-stack" onPointerLeave={() => session.hover(null)}>
        {(active.length ? active : [undefined]).map((cue, index) => (
          <div
            key={cue ? JSON.stringify(cue) : 'preview'}
            className="luma-row"
            data-dragging={draft ? '' : undefined}
            onPointerEnter={() => {
              if (cue) session.hover(cue)
            }}
          >
            {cue ? (
              children(cue)
            ) : (
              <div className="luma-lines" data-preview="">
                <div data-current="">
                  <span>{p.sample}</span>
                </div>
                {settings.dualSubtitles && (
                  <div data-translation="">
                    <span>{p.sampleTranslation}</span>
                  </div>
                )}
              </div>
            )}
            {editable && index === 0 && (
              <div className="luma-handles" aria-hidden="true">
                <div data-subtitle-move="" {...handle('move')} />
                <div data-subtitle-resize="top-right" {...handle('resize')}>
                  <svg viewBox="0 0 28 28" fill="none" strokeLinecap="round">
                    <path d="M5 7h8a8 8 0 0 1 8 8v8" stroke="#372456" strokeWidth="9" />
                    <path d="M5 7h8a8 8 0 0 1 8 8v8" stroke="currentColor" strokeWidth="5" />
                  </svg>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
