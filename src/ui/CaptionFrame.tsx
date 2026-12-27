import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { appearanceRanges, type Settings } from '../library/settings'
import type { Session } from '../session/session'
import type { Cue } from '../subtitles/timeline'
import { changeSettings } from './sidebar/layout'
import { usePanelText } from './sidebar/labels'
import { splitWords } from '../vocabulary/words'

const fonts: Record<Settings['subtitleFont'], string> = {
  Roboto: '"Luma Roboto", Arial, sans-serif',
  Arial: 'Arial, sans-serif',
  Verdana: 'Verdana, sans-serif',
  Georgia: 'Georgia, serif',
  'Courier New': '"Courier New", monospace',
}

function captionStyle(settings: Settings) {
  const pixels = (value: number) =>
    settings.subtitleAutoScale ? 'calc(var(--luma-scale-unit, 1px) * ' + value + ')' : value + 'px'
  return {
    '--luma-font': fonts[settings.subtitleFont],
    '--luma-size': pixels(settings.subtitleSize),
    '--luma-translation-size': pixels(settings.translationSize),
    '--luma-weight': settings.subtitleWeight,
    '--luma-translation-weight': settings.translationWeight,
    '--luma-color': settings.subtitleColor,
    '--luma-translation-color': settings.translationColor,
    '--luma-learn': settings.learnColor,
    '--luma-known': settings.knownColor,
    '--luma-bottom': settings.subtitleBottom + '%',
    '--luma-surface': `rgb(from ${settings.subtitleBackgroundColor} r g b / ${settings.subtitleOpacity}%)`,
    '--luma-radius': pixels(settings.subtitleRadius),
    '--luma-gap': pixels(settings.subtitleLineGap),
    '--luma-pad-x': pixels(13),
    '--luma-pad-y': pixels(5),
    '--luma-translation-pad-y': pixels(4),
    '--luma-shadow': settings.subtitleShadow ? '0 1px 3px #000b, 0 0 8px #0009' : 'none',
  } as CSSProperties
}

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
    const [min, max] = appearanceRanges.subtitleBottom
    return { subtitleBottom: Math.max(min, Math.min(max, Math.round(bottom))) }
  }
  // The upper-right corner scales around the fixed bottom centre.
  const outward = event.clientX - start.x + up
  const [min, max] = appearanceRanges.subtitleSize
  const [minTranslation, maxTranslation] = appearanceRanges.translationSize
  const factor = Math.max(
    min / start.size,
    minTranslation / start.translation,
    Math.min(max / start.size, maxTranslation / start.translation, 1 + outward / start.resizeSpan),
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
  return (
    <div ref={frame} className="luma-caption-frame" style={captionStyle(appearance)}>
      <div
        ref={row}
        className="luma-caption-stack"
        data-background={settings.subtitleBackground}
        onPointerLeave={() => session.hover(null)}
      >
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
                  <span>
                    {splitWords(p.sample).map((token, i) =>
                      i === 5 || i === 11 ? (
                        <span key={i} data-status={i === 5 ? 'learn' : 'known'}>{token}</span>
                      ) : token,
                    )}
                  </span>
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
