import { memo, useContext, useState } from 'react'
import { useStore } from 'zustand'
import { useLabels } from '../../locales'
import { interval, type Cue } from '../../subtitles/timeline'
import { Panel, Line, Visibility } from './Line'
import { usePanelText } from './labels'

// A film can contain thousands of lines. Lay out plain text immediately,
// then mount the individual word buttons as the viewer approaches a row.
const TranscriptLine = memo(function TranscriptLine({
  cue,
  current,
  dual,
}: {
  cue: Cue
  current: boolean
  dual: boolean
}) {
  const viewport = useContext(Visibility)
  const [mounted, mount] = useState(false)
  if (mounted) return <Line cue={cue} current={current} />
  return (
    <div
      className="panel-line panel-placeholder"
      data-current-line={current || undefined}
      ref={(el) => {
        if (el) return viewport?.prepare(el, () => mount(true))
      }}
    >
      <div className="panel-copy">
        {cue.text}
        {dual && (
          <div className="panel-translation" aria-busy="true">
            •••
          </div>
        )}
      </div>
    </div>
  )
})

export function Transcript() {
  const labels = useLabels()
  const { session } = useContext(Panel)
  const rows = useStore(session.store, (state) => state.rows)
  const active = useStore(session.store, (state) => state.active)
  const panelCue = useStore(session.store, (state) => state.panelCue)
  const dual = useStore(session.store, (state) => state.settings.dualSubtitles)
  if (!rows.length) return <p className="panel-empty">{labels.choose}</p>
  return rows.map((cue) => {
    const current = cue === panelCue || active.includes(cue)
    return rows.length > 150 ? (
      <TranscriptLine key={interval(cue) + cue.text} cue={cue} current={current} dual={dual} />
    ) : (
      <Line key={interval(cue) + cue.text} cue={cue} current={current} />
    )
  })
}

export function Saved() {
  const labels = useLabels()
  const p = usePanelText()
  const { session } = useContext(Panel)
  const phrases = useStore(session.store, (state) => state.phrases)
  return (
    <>
      <div className="panel-section">
        <h3>
          {p.phrases} <span>{phrases.length}</span>
        </h3>
      </div>
      {!phrases.length && <p className="panel-empty">{labels.empty}</p>}
      {phrases.map((cue) => (
        <Line key={interval(cue)} cue={cue} language={cue.language}
          translation={cue.translation} cancelled={cue.cancelled} />
      ))}
    </>
  )
}
