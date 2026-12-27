import { useContext, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { retryWordTranslations, type SavedWord, type WordStatus } from '../../library/marks'
import { useLabels } from '../../locales'
import { direction } from '../../translation/model'
import { vocabulary, type WordGroup } from '../../vocabulary/words'
import { Icon } from './Icon'
import { usePanelText } from './labels'
import { Panel } from './Line'
import { RankedWords, VideoWords } from './RankedWords'
import { SavedEntry } from './WordEntries'

type View = 'rank' | 'video' | 'library'
type Status = WordStatus | 'new'
type Counts = Record<WordStatus, number> & { new?: number }

function wordLibrary(
  groups: WordGroup[],
  savedWords: Map<string, SavedWord>,
  videoId: string,
  all: boolean,
) {
  const byWord = new Map(groups.map((group) => [group.word, group]))
  const video: SavedWord[] = []
  const other: SavedWord[] = []
  const counts: Counts = { learn: 0, known: 0 }
  for (const entry of savedWords.values()) {
    // Saved examples establish membership even before the track finishes loading.
    const inVideo = byWord.has(entry.word) || entry.examples.some((ex) => ex.videoId === videoId)
    if (!inVideo && !all) continue
    counts[entry.status]++
    if (inVideo) video.push(entry)
    else other.push(entry)
  }
  const alphabetic = (a: SavedWord, b: SavedWord) => a.word.localeCompare(b.word)
  video.sort((a, b) => (a.status === b.status ? alphabetic(a, b) : a.status === 'learn' ? -1 : 1))
  other.sort(alphabetic)
  return {
    byWord,
    sections: [
      { scope: 'video', entries: video },
      { scope: 'other', entries: other },
    ],
    counts,
  }
}

function Library({
  library,
  filter,
  all,
}: {
  library: ReturnType<typeof wordLibrary>
  filter?: Status
  all: boolean
}) {
  const p = usePanelText()
  const { savedWords, translating, session } = useContext(Panel)
  const { counts, sections } = library
  const missing = sections.some(({ entries }) =>
    entries.some((entry) => !entry.translation && (!filter || entry.status === filter)),
  )
  return (
    <>
      {missing && !translating && (
        <button
          data-retry-words=""
          onClick={(event) => {
            if (event.isTrusted) void retryWordTranslations().catch(session.saveFailed)
          }}
        >
          {p.retryWords}
        </button>
      )}
      {!(filter ? counts[filter] : counts.learn + counts.known) && (
        <p className="panel-empty">
          {filter ? p.noMatches : !all && savedWords.size ? p.noVideoWords : p.noWords}
        </p>
      )}
      {library.sections.map(({ scope, entries }) => {
        const shown = filter ? entries.filter((entry) => entry.status === filter) : entries
        if (!shown.length) return null
        const label = scope === 'video' ? p.video : p.otherWords
        return (
          <section key={scope} data-word-scope={scope} aria-label={label}>
            <h4>
              {label} <span>{shown.length}</span>
            </h4>
            {shown.map((entry) => (
              <SavedEntry key={entry.word} entry={entry} group={library.byWord.get(entry.word)} all={all} />
            ))}
          </section>
        )
      })}
    </>
  )
}

export function Words({ rewind }: { rewind: () => void }) {
  const p = usePanelText()
  const labels = useLabels()
  const { session, language, savedWords } = useContext(Panel)
  const rows = useStore(session.store, (state) => state.rows)
  const complete = useStore(session.store, (state) => state.complete)
  const canRank = direction(language)?.source === 'en'
  const [view, setView] = useState<View>(canRank ? 'rank' : 'video')
  const [all, setAll] = useState(false)
  const [filter, setFilter] = useState<Status>()
  const groups = useMemo(() => vocabulary(rows, 'video'), [rows])
  const { videoId } = session.target
  const library = useMemo(
    () => (view === 'library' ? wordLibrary(groups, savedWords, videoId, all) : null),
    [view, groups, savedWords, videoId, all],
  )

  const counts = useMemo(() => {
    if (library) return library.counts
    const totals = { learn: 0, known: 0, new: 0 }
    for (const { word } of groups) totals[savedWords.get(word)?.status ?? 'new']++
    return totals
  }, [library, groups, savedWords])
  const shown = useMemo(
    () =>
      filter && !library
        ? groups.filter(({ word }) => (savedWords.get(word)?.status ?? 'new') === filter)
        : groups,
    [groups, savedWords, filter, library],
  )
  const views = {
    rank: { label: p.rank, title: p.english, icon: 'rank' },
    video: { label: p.videoCount, title: p.countInVideo, icon: 'count' },
    library: { label: p.library, title: p.library, icon: 'library' },
  } as const
  return (
    <>
      <div className="word-tools">
        <div className="word-views" role="group" aria-label={p.words}>
          {(['rank', 'video', 'library'] as const).map(
            (value) =>
              (value !== 'rank' || canRank) && (
                <button
                  key={value}
                  data-word-view={value}
                  title={views[value].title}
                  aria-pressed={view === value}
                  onClick={() => {
                    if (value === 'library' && filter === 'new') setFilter(undefined)
                    setView(value)
                    rewind()
                  }}
                >
                  <Icon name={views[value].icon} />
                  {views[value].label}
                </button>
              ),
          )}
        </div>
        {library && (
          <div className="panel-section">
            <h3>
              {p.words} <span>{counts.learn + counts.known}</span>
            </h3>
            <label>
              {p.all}
              <input
                data-all-words=""
                type="checkbox"
                checked={all}
                onChange={(e) => {
                  setAll(e.target.checked)
                  rewind()
                }}
              />
            </label>
          </div>
        )}
        <div className="panel-filters" role="group" aria-label={p.studyStatus}>
          {(['known', 'learn', 'new'] as const).map(
            (value) =>
              counts[value] !== undefined && (
                <button
                  key={value}
                  data-status={value}
                  aria-pressed={filter === value}
                  onClick={() => {
                    setFilter(filter === value ? undefined : value)
                    rewind()
                  }}
                >
                  <Icon name={value === 'learn' ? 'book' : value} />
                  <b>{counts[value]}</b>
                  <span>{p[value]}</span>
                </button>
              ),
          )}
        </div>
        {!complete && rows.length > 0 && !(library && all) && (
          <small data-partial-transcript="" role="status">{labels.loadedPart}</small>
        )}
      </div>
      {library ? (
        <Library library={library} all={all} filter={filter} />
      ) : !shown.length ? (
        <p className="panel-empty">{!rows.length ? labels.choose : p.noMatches}</p>
      ) : view === 'rank' ? (
        <RankedWords groups={shown} />
      ) : (
        <VideoWords groups={shown} />
      )}
    </>
  )
}
