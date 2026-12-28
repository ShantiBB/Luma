import { createContext, memo, useContext, useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import type { Session } from '../../session/session'
import { requestPhrases } from '../../library/requests'
import { interval, type Cue } from '../../subtitles/timeline'
import { updateExample, type SavedWord } from '../../library/marks'
import { useLabels } from '../../locales'
import { direction } from '../../translation/model'
import { lemma, splitWords } from '../../vocabulary/words'
import { useLookup, type PanelLookup, type Selection } from '../Translation'
import { Speak } from '../Speak'
import { Icon } from './Icon'
import { usePanelText } from './labels'

export type PanelSelection = Selection & {
  cue: Cue
  language?: string
  line?: string
  frequency?: { count: number; rank?: number | null }
}
export interface PanelContext {
  session: Session
  language: string
  savedWords: Map<string, SavedWord>
  wordsByLanguage: Map<string, Map<string, SavedWord>>
  translating: boolean
  savedLines: Set<string>
  inspect: (item?: PanelSelection) => void
  copy: (text: string) => void
}
export const Panel = createContext<PanelContext>(null!)

// Observe all translation placeholders with one observer per scroll container.
// A scroll resets the delay even if the same row remains partially visible.
export function observeVisible(root: HTMLElement) {
  const pending = new Map<Element, () => void>()
  const nearby = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) pending.get(entry.target)?.()
    },
    { root, rootMargin: '600px 0px' },
  )
  const visible = new Set<Element>()
  const watchers = new Map<Element, (state: PanelLookup) => void>()
  let timer: number | undefined
  function schedule() {
    clearTimeout(timer)
    for (const element of visible) watchers.get(element)?.('scrolling')
    timer = window.setTimeout(() => {
      for (const element of visible) watchers.get(element)?.('ready')
    }, 500)
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0) visible.add(entry.target)
        else if (visible.delete(entry.target)) watchers.get(entry.target)?.('hidden')
      }
      schedule()
    },
    { root, threshold: 0.001 },
  )
  root.addEventListener('scroll', schedule)
  return {
    prepare(el: HTMLElement, mount: () => void) {
      pending.set(el, mount)
      nearby.observe(el)
      return () => {
        nearby.unobserve(el)
        pending.delete(el)
      }
    },
    watch(el: HTMLElement, show: (state: PanelLookup) => void) {
      observer.observe(el)
      watchers.set(el, show)
      return () => {
        visible.delete(el)
        observer.unobserve(el)
        watchers.delete(el)
      }
    },
    dispose() {
      root.removeEventListener('scroll', schedule)
      clearTimeout(timer)
      observer.disconnect()
      nearby.disconnect()
    },
  }
}

export const Visibility = createContext<ReturnType<typeof observeVisible> | null>(null)

function LineTranslation({ cue, exampleFor }: { cue: Cue; exampleFor?: string }) {
  const p = usePanelText()
  const { session, language } = useContext(Panel)
  const settings = useStore(session.store, (state) => state.settings)
  const ref = useRef<HTMLDivElement>(null)
  const visibility = useContext(Visibility)
  const [panel, setPanel] = useState<PanelLookup>('hidden')
  useEffect(() => {
    if (ref.current) return visibility?.watch(ref.current.parentElement!, setPanel)
  }, [visibility])
  const result = useLookup('line', cue.text, language, settings, { panel, lines: session.lines })
  const text = result && 'text' in result ? result.text : undefined
  useEffect(() => {
    if (text && exampleFor && chrome.runtime?.id) {
      void updateExample(language, exampleFor, 'sync', {
        videoId: session.target.videoId,
        cue,
        translation: text,
      }).catch(session.saveFailed)
    }
  }, [text, exampleFor, language, cue, session])
  return (
    <div ref={ref} className="panel-translation" aria-busy={!result} data-line-translation={text}>
      {text ?? (result ? p.noTranslation : '•••')}
      {text && <Speak session={session} language={language} text={text} />}
    </div>
  )
}

type LineProps = {
  cancelled?: boolean
  cue: Cue
  language?: string
  current?: boolean
  highlight?: string
  translation?: string | null
  exampleFor?: string
  onDelete?: () => void
}
export const Line = memo(function Line({
  cancelled,
  cue,
  language,
  current,
  highlight,
  translation,
  exampleFor,
  onDelete,
}: LineProps) {
  const p = usePanelText()
  const labels = useLabels()
  const panel = useContext(Panel)
  const { session, savedLines, inspect, copy } = panel
  const savedWords = panel.wordsByLanguage.get(language ?? panel.language)
  const dual = useStore(session.store, (state) => state.settings.dualSubtitles)
  const key = interval(cue)
  const saving = useStore(session.store, (state) => !state.savingPhrases || state.savingPhrases.has(key))
  const saved = savedLines.has(key)
  const label = saved ? labels.removePhrase : labels.savePhrase
  function select(anchor: HTMLElement, expanded: boolean) {
    const line = anchor.closest('.panel-copy')?.querySelector<HTMLElement>('[data-line-translation]')
      ?.dataset.lineTranslation
    inspect({ anchor, word: anchor.textContent!, expanded, cue, language, line: line ?? translation ?? undefined })
  }
  return (
    <div className="panel-line" data-current-line={current || undefined}>
      {session.seekable && (
        <button
          className="panel-icon"
          data-panel-play=""
          title={labels.replay}
          aria-label={labels.replay}
          onClick={(e) => {
            if (e.isTrusted) session.replay(cue, 'sidebar')
          }}
        >
          <Icon name="play" />
        </button>
      )}
      <div
        className="panel-copy"
        onDoubleClick={(e) => {
          if (e.isTrusted) copy(cue.text)
        }}
      >
        {splitWords(cue.text).map((token, i) => {
          if (i % 2 === 0) return token
          const base = lemma(token)
          return (
            <button
              key={i}
              className="luma-word"
              data-panel-word=""
              data-status={savedWords?.get(base)?.status}
              data-match={base === highlight || undefined}
              onClick={(e) => {
                if (e.isTrusted && e.detail < 2) select(e.currentTarget, true)
              }}
              onPointerEnter={(e) => {
                if (e.isTrusted) select(e.currentTarget, false)
              }}
              onPointerLeave={() => inspect()}
            >
              {token}
            </button>
          )
        })}
        {translation ? (
          <div className="panel-translation">
            {translation}
            <Speak session={session} language={language ?? panel.language} text={translation} />
          </div>
        ) : translation === null && !direction(language ?? panel.language) ? (
          <div className="panel-translation">{p.noTranslation}</div>
        ) : translation === null ? (
          <div className="panel-translation">
            {!cancelled && p.pending}
            <button
              data-retry-phrase=""
              onClick={(event) => {
                if (!event.isTrusted || cue.endMs === null) return
                void requestPhrases({
                  type: 'phrases:retry', videoId: session.target.videoId,
                  startMs: cue.startMs, endMs: cue.endMs,
                }).catch(session.saveFailed)
              }}
            >
              {p.retry}
            </button>
          </div>
        ) : (
          (dual || exampleFor) && <LineTranslation cue={cue} exampleFor={exampleFor} />
        )}
      </div>
      {onDelete ? (
        <button
          className="panel-icon"
          data-delete-example=""
          title={p.removeExample}
          aria-label={p.removeExample}
          onClick={(e) => {
            if (e.isTrusted) onDelete()
          }}
        >
          <Icon name="delete" />
        </button>
      ) : (
        <button
          className="panel-icon"
          data-panel-star=""
          title={label}
          aria-label={label}
          aria-pressed={saved}
          disabled={saving || cue.endMs === null}
          onClick={(e) => {
            if (e.isTrusted) void session.togglePhrase(cue)
          }}
        >
          <Icon name="star" filled={saved} />
        </button>
      )}
    </div>
  )
})
