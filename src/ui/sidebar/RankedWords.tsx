import { useContext, useMemo, useRef, useState } from 'react'
import { countRows, englishRank, rankBands, type CountRow, type WordGroup } from '../../vocabulary/words'
import { Icon } from './Icon'
import { Panel } from './Line'
import { usePanelText } from './labels'
import { WordExamples } from './WordEntries'

function CountedWord({ group, ranked }: { group: WordGroup; ranked: boolean }) {
  const p = usePanelText()
  const { savedWords, inspect } = useContext(Panel)
  const [expanded, setExpanded] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const { word, count, cues } = group
  const status = savedWords.get(word)?.status ?? 'new'
  const rank = ranked ? (englishRank(word) ?? null) : undefined
  const description = [p[status], rank && p.rank + ' ' + rank, p.countInVideo + ' ' + count]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <button
        ref={anchor}
        className="count-word"
        data-rank-word={ranked ? word : undefined}
        data-group={!ranked ? word : undefined}
        data-count={count}
        data-status={status}
        data-examples-open={expanded || undefined}
        aria-description={description}
        aria-haspopup="dialog"
        onPointerEnter={(event) => {
          if (event.isTrusted)
            inspect({ anchor: event.currentTarget, word, cue: cues[0]!, expanded: false })
        }}
        onPointerLeave={() => inspect()}
        onClick={(event) => {
          if (!event.isTrusted) return
          inspect({
            anchor: event.currentTarget,
            word,
            cue: cues[0]!,
            expanded: true,
            frequency: { rank, count },
            showExamples: ranked || expanded ? undefined : () => setExpanded(true),
          })
        }}
      >
        {word}
      </button>
      {expanded && (
        <WordExamples
          group={group}
          close={() => {
            setExpanded(false)
            anchor.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

function CountRows({ rows, ranked = false }: { rows: CountRow[]; ranked?: boolean }) {
  const p = usePanelText()
  return rows.map(({ min, groups }) => (
    <div className="count-row" key={min} data-count-min={min}>
      <span className="count-label" title={p.countInVideo}>
        {min}
        {min >= 5 ? '+' : '×'}
      </span>
      <div>
        {groups.map((group) => (
          <CountedWord key={group.word} group={group} ranked={ranked} />
        ))}
      </div>
    </div>
  ))
}

export function VideoWords({ groups }: { groups: WordGroup[] }) {
  const rows = useMemo(() => countRows(groups), [groups])
  return (
    <div className="video-counts">
      <CountRows rows={rows} />
    </div>
  )
}

export function RankedWords({ groups }: { groups: WordGroup[] }) {
  const p = usePanelText()
  const bands = useMemo(() => rankBands(groups), [groups])

  return bands.map(({ from, to, rows }) => (
    <details
      className="rank-band"
      key={from ?? 'unranked'}
      data-rank-from={from ?? 'unranked'}
      data-rank-to={to ?? undefined}
      open
    >
      <summary>
        <Icon name="arrow" />
        {from ? p.rank + ' ' + from + '–' + to : p.unranked}
        <span>{rows.reduce((total, row) => total + row.groups.length, 0)}</span>
      </summary>
      <CountRows rows={rows} ranked />
    </details>
  ))
}
