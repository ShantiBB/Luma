import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { type SavedWord, readSavedWords } from '../../library/marks'
import { useLabels } from '../../locales'
import type { Session } from '../../session/session'
import { lemma } from '../../vocabulary/words'
import { WordBubble } from '../Translation'
import { Icon } from './Icon'
import { usePanelText } from './labels'
import { changeSettings, limits, sizePanel } from './layout'
import { PlayerSettings } from '../PlayerSettings'
import { shortcutHint } from '../shortcuts'
import { Panel, Visibility, interval, observeVisible, type PanelNotice, type PanelSelection } from './Line'
import { Saved, Transcript } from './Lists'
import { Words } from './Words'

const tabs = ['subtitles', 'words', 'saved'] as const
const noWords = new Map<string, SavedWord>()
type Tab = (typeof tabs)[number]

function ResizeHandle() {
  const p = usePanelText()
  const { session } = useContext(Panel)
  const player = session.layoutRoot
  const width = useStore(session.store, (state) => state.settings.panelWidth)
  const drag = useRef<{ x: number; width: number } | undefined>(undefined)
  const [size, setSize] = useState(player.clientWidth)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setSize(player.clientWidth))
    observer.observe(player)
    return () => observer.disconnect()
  }, [player])
  const { min, max } = limits(size)
  const current = Math.min(max, Math.max(min, width))
  return (
    <div
      className="panel-resize"
      role="separator"
      aria-label={p.resize}
      tabIndex={0}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={current}
      onKeyDown={(e) => {
        if (!e.isTrusted || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
        e.preventDefault()
        changeSettings({ panelWidth: sizePanel(player, current + (e.key === 'ArrowLeft' ? 16 : -16)) })
      }}
      onPointerDown={(e) => {
        if (!e.isTrusted || e.button !== 0) return
        e.preventDefault()
        drag.current = { x: e.clientX, width: current }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
          sizePanel(player, drag.current.width + drag.current.x - e.clientX)
      }}
      onPointerUp={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        const panelWidth = sizePanel(player, drag.current.width + drag.current.x - e.clientX)
        drag.current = undefined
        changeSettings({ panelWidth })
      }}
      onLostPointerCapture={() => {
        if (drag.current) sizePanel(player, width)
        drag.current = undefined
      }}
    />
  )
}

function QuickSettings() {
  const { session } = useContext(Panel)
  const settings = useStore(session.store, (state) => state.settings)
  useEffect(() => () => session.store.setState({ preview: false }), [session])
  return (
    <div className="panel-options panel-settings">
      <PlayerSettings
        settings={settings}
        save={changeSettings}
        onPreview={(preview) => session.store.setState({ preview })}
      />
    </div>
  )
}

const ScrollArea = memo(function ScrollArea({
  tab,
  close,
  transcript,
}: {
  tab: Tab
  close: () => void
  transcript: { current: number | null }
}) {
  const p = usePanelText()
  const { session } = useContext(Panel)
  const panelCue = useStore(session.store, (state) => (tab === 'subtitles' ? state.panelCue : undefined))
  const rows = useStore(session.store, (state) => state.rows)
  const [follow, setFollow] = useState(tab === 'subtitles' && transcript.current === null)
  const container = useRef<HTMLDivElement>(null)
  const lastAutoPosition = useRef(0)
  const scrollAtClick = useRef<number | null>(null)
  const [visibility, setVisibility] = useState<ReturnType<typeof observeVisible> | null>(null)
  useLayoutEffect(() => {
    const root = container.current!
    if (tab === 'subtitles' && transcript.current !== null) root.scrollTop = transcript.current
    const next = observeVisible(root)
    setVisibility(next)
    return () => next.dispose()
  }, [tab, transcript])
  useLayoutEffect(() => {
    const root = container.current!
    if (tab !== 'subtitles' || !follow) return
    const list = root.firstElementChild!
    function position() {
      const row = list.querySelector<HTMLElement>('[data-current-line]')
      if (!row) {
        root.scrollTop = lastAutoPosition.current = 0
        return
      }
      // Keep the first visible line whole, including when a translation wraps.
      let first: Element = row
      let above = 0
      while (first.previousElementSibling) {
        const height = first.previousElementSibling.getBoundingClientRect().height
        if (above + height / 2 > root.clientHeight / 3) break
        above += height
        first = first.previousElementSibling
      }
      root.scrollTop += first.getBoundingClientRect().top - root.getBoundingClientRect().top - 4
      lastAutoPosition.current = root.scrollTop
    }
    const observer = new ResizeObserver(position)
    observer.observe(root)
    observer.observe(list)
    position()
    return () => observer.disconnect()
  }, [tab, follow, panelCue, rows])
  function manual(scrolledTo?: number) {
    if (tab === 'subtitles') {
      transcript.current = container.current!.scrollTop
      setFollow(false)
    }
    // The browser can deliver a scroll event after a click that already used
    // the new position. In that case the dictionary anchor hasn't moved.
    if (scrolledTo !== scrollAtClick.current) close()
    scrollAtClick.current = null
  }
  return (
    <>
      <div
        className="panel-scroll"
        ref={container}
        role="tabpanel"
        aria-label={p[tab]}
        tabIndex={0}
        onClickCapture={(e) => {
          scrollAtClick.current = e.currentTarget.scrollTop
        }}
        onWheel={(e) => {
          e.stopPropagation()
          if (e.deltaY) manual()
        }}
        onScroll={(e) => {
          const position = e.currentTarget.scrollTop
          if (!follow || Math.abs(position - lastAutoPosition.current) > 1) manual(position)
        }}
      >
        <div>
          <Visibility.Provider value={visibility}>
            {tab === 'subtitles' && <Transcript />}
            {tab === 'words' && <Words rewind={() => container.current?.scrollTo(0, 0)} />}
            {tab === 'saved' && <Saved />}
          </Visibility.Provider>
        </div>
      </div>
      {!follow && tab === 'subtitles' && (
        <button
          className="panel-follow"
          data-follow=""
          onClick={() => {
            transcript.current = null
            setFollow(true)
          }}
        >
          <Icon name="follow" />
          {p.current}
        </button>
      )}
    </>
  )
})

function OpenPanel({ session, language }: { session: Session; language: string }) {
  const p = usePanelText()
  const labels = useLabels()
  const transcript = useRef<number | null>(null)
  const [tab, setTab] = useState<Tab>('subtitles')
  const [settings, setSettings] = useState(false)
  const [notice, setNotice] = useState<PanelNotice>()
  const [wordsByLanguage, setWords] = useState(() => new Map<string, Map<string, SavedWord>>())
  const savedWords = wordsByLanguage.get(language) ?? noWords
  const [translating, setTranslating] = useState(false)
  const revision = useStore(session.store, (state) => state.wordMarksRevision)
  const phrases = useStore(session.store, (state) => state.phrases)
  const savedPhrases = tab === 'saved' ? phrases : undefined
  const languages = useMemo(() => {
    const sources = new Set([language])
    for (const phrase of savedPhrases ?? []) sources.add(phrase.language)
    return [...sources]
  }, [language, savedPhrases])
  const savedLines = useMemo(() => new Set(phrases.map(interval)), [phrases])
  const [item, select] = useState<PanelSelection>()
  const hover = useRef<number | undefined>(undefined)
  const timeout = useRef<number | undefined>(undefined)
  const notify = useCallback((message: PanelNotice) => {
    setNotice(message)
    clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => setNotice(undefined), 2000)
  }, [])
  const close = useCallback(() => {
    clearTimeout(hover.current)
    select(undefined)
  }, [])
  // A new mark can remove the dictionary anchor from a filtered word list.
  useLayoutEffect(() => {
    if (item && !item.anchor.isConnected) close()
  }, [item, savedWords, close])
  useEffect(() => {
    let current = true
    Promise.all(languages.map(readSavedWords))
      .then((results) => {
        if (!current) return
        const byLanguage = new Map<string, Map<string, SavedWord>>()
        results.forEach(({ words }, i) => {
          byLanguage.set(languages[i]!, new Map(words.map((entry) => [entry.word, entry])))
        })
        setWords(byLanguage)
        setTranslating(results[0]!.translating)
      })
      .catch(() => {
        if (current) notify('unavailable')
      })
    return () => {
      current = false
    }
  }, [languages, revision, notify])
  useEffect(
    () => () => {
      clearTimeout(hover.current)
      clearTimeout(timeout.current)
    },
    [],
  )
  const inspect = useCallback(
    (next?: PanelSelection) => {
      clearTimeout(hover.current)
      if (next?.expanded) {
        select((previous) => (previous?.expanded && previous.anchor === next.anchor ? undefined : next))
        return
      }
      select((previous) => (previous?.expanded ? previous : undefined))
      const { quickTranslate, hoverDelayMs } = session.store.getState().settings
      if (!next || !quickTranslate) return
      hover.current = window.setTimeout(() => {
        if (next.anchor.isConnected) select((previous) => (previous?.expanded ? previous : next))
      }, hoverDelayMs)
    },
    [session],
  )
  const copy = useCallback(
    (text: string) => {
      close()
      void navigator.clipboard.writeText(text).then(
        () => notify('copied'),
        () => notify('failed'),
      )
    },
    [close, notify],
  )
  const context = useMemo(
    () => ({ session, language, savedWords, wordsByLanguage, savedLines, inspect, copy, notify, translating }),
    [session, language, savedWords, wordsByLanguage, savedLines, inspect, copy, notify, translating],
  )
  return (
    <Panel.Provider value={context}>
      <aside className="luma-panel" aria-label="Luma">
        <ResizeHandle />
        <header>
          <div role="tablist">
            {tabs.map((key) => (
              <button
                key={key}
                role="tab"
                data-tab={key}
                aria-selected={tab === key}
                onClick={() => {
                  close()
                  setSettings(false)
                  setTab(key)
                }}
              >
                {p[key]}
              </button>
            ))}
          </div>
          <button
            className="panel-icon"
            title={p.settings}
            aria-label={p.settings}
            aria-pressed={settings}
            onClick={() => {
              close()
              setSettings(!settings)
            }}
          >
            <Icon name="settings" />
          </button>
          <button
            className="panel-icon"
            data-panel-close=""
            aria-label={p.close}
            title={p.close}
            onClick={(e) => {
              if (e.isTrusted) changeSettings({ panelOpen: false })
            }}
          >
            <Icon name="close" />
          </button>
        </header>
        {settings && <QuickSettings />}
        <ScrollArea key={tab} tab={tab} close={close} transcript={transcript} />
        {notice && (
          <span className="panel-notice" role="status">
            {notice === 'unavailable' ? labels.unavailable : p[notice]}
          </span>
        )}
        {item && (
          <WordBubble
            session={session}
            language={item.language ?? language}
            item={item}
            close={close}
            cue={item.cue}
            wordInfo={
              item.frequency &&
              [
                item.frequency.rank === null
                  ? p.unranked
                  : item.frequency.rank && p.rank + ' ' + item.frequency.rank,
                p.video + ' ' + item.frequency.count + '×',
              ]
                .filter(Boolean)
                .join(' · ')
            }
            exampleTranslation={item.line}
            status={wordsByLanguage.get(item.language ?? language)?.get(lemma(item.word))?.status}
          />
        )}
      </aside>
    </Panel.Provider>
  )
}

export const Sidebar = memo(function Sidebar({ session }: { session: Session }) {
  const p = usePanelText()
  const { panelOpen, panelHotkey } = useStore(session.store, (state) => state.settings)
  const language = useStore(session.store, (state) => state.language)
  if (!session.hasSidebar) return null
  if (panelOpen) return <OpenPanel key={language} session={session} language={language} />
  return (
    <button
      type="button"
      part="panel-open"
      data-panel-open=""
      aria-label={p.open}
      {...shortcutHint(p.open, panelHotkey)}
      onClick={(event) => {
        if (event.isTrusted) changeSettings({ panelOpen: true })
      }}
    >
      <Icon name="panel" />
    </button>
  )
})
