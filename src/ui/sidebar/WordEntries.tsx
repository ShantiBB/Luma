import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { deleteExample, retryWordTranslations, setMark, type SavedWord } from '../../library/marks'
import type { WordGroup } from '../../vocabulary/words'
import { interval } from '../../subtitles/timeline'
import { Panel, Line } from './Line'
import { Icon } from './Icon'
import { usePanelText } from './labels'

export function WordExamples({ group, close }: { group: WordGroup; close: () => void }) {
  const p = usePanelText()
  const button = useRef<HTMLButtonElement>(null)
  const { word, count, forms, cues } = group
  useLayoutEffect(() => {
    const target = button.current!
    target.focus({ preventScroll: true })
    const scroll = target.closest<HTMLElement>('.panel-scroll')
    if (!scroll) return
    // Keep the first examples visible without scrolling the whole page.
    const bottom = target.getBoundingClientRect().bottom + 110
    const overflow = bottom - scroll.getBoundingClientRect().bottom
    if (overflow > 0) scroll.scrollTop += overflow
  }, [])
  return (
    <section className="panel-entry word-examples" data-word-examples={word} aria-label={word}>
      <div className="panel-forms">
        <b>
          {word} · {count}×
        </b>
        {forms.map((form) => (
          <span key={form.word}>
            {form.word} <b>{form.count}×</b>
          </span>
        ))}
        <button
          ref={button}
          className="panel-icon"
          data-close-examples=""
          aria-label={p.closeExamples}
          onClick={close}
        >
          <Icon name="close" />
        </button>
      </div>
      {cues.map((cue) => (
        <Line key={interval(cue) + cue.text} cue={cue} highlight={word} />
      ))}
    </section>
  )
}

export function SavedEntry({ entry, all, group }: { entry: SavedWord; all: boolean; group?: WordGroup }) {
  const p = usePanelText()
  const { session, language, translating } = useContext(Panel)
  const [expanded, toggle] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const { word, status, examples, translation } = entry
  const { videoId } = session.target
  const localExamples = examples.filter((ex) => ex.videoId === videoId)
  const next = status === 'learn' ? 'known' : 'learn'
  function update(action: Promise<void>) {
    action.catch(session.saveFailed)
  }
  return (
    <section className="panel-entry">
      <div className="panel-summary">
        <button
          aria-expanded={expanded}
          data-saved-word={word}
          data-absent={(!group && !localExamples.length) || undefined}
          onClick={() => {
            toggle(!expanded)
            setConfirm(false)
          }}
        >
          <span className="panel-term" data-status={status}>
            {word}
          </span>
          <span className="panel-gloss">{translation || (translating && !entry.cancelled ? p.pending : p.noTranslation)}</span>
          <Icon name="arrow" />
        </button>
      </div>
      {expanded && (
        <>
          <div className="panel-actions">
            {!translation && !confirm && (!translating || entry.cancelled) && (
              <button data-retry-word="" onClick={(event) => {
                if (event.isTrusted) update(retryWordTranslations(language, word))
              }}>
                {p.retry}
              </button>
            )}
            {confirm ? (
              <>
                <span>{p.confirm.replace('{word}', word).replace('{count}', String(examples.length))}</span>
                <button onClick={() => setConfirm(false)}>{p.cancel}</button>
                <button
                  data-remove=""
                  onClick={(e) => {
                    if (e.isTrusted) update(setMark(language, word, null))
                  }}
                >
                  {p.remove}
                </button>
              </>
            ) : (
              <>
                <button
                  data-set-status={next}
                  data-status={next}
                  onClick={(e) => {
                    if (e.isTrusted) update(setMark(language, word, next))
                  }}
                >
                  {p[next]}
                </button>
                <button data-remove="" onClick={() => setConfirm(true)}>
                  {p.remove}
                </button>
              </>
            )}
          </div>
          {(all && group) || !localExamples.length
            ? group?.cues.map((cue) => <Line key={interval(cue) + cue.text} cue={cue} highlight={word} />)
            : localExamples.map((ex) => (
                <Line
                  key={interval(ex.cue) + ex.cue.text}
                  cue={ex.cue}
                  highlight={word}
                  exampleFor={word}
                  translation={ex.translation}
                  onDelete={() => update(deleteExample(language, word, videoId, ex.cue))}
                />
              ))}
        </>
      )}
    </section>
  )
}
