import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { useUiLanguage, useProviderNames, useTranslationLabels } from '../locales'
import { direction, type Input, type Result } from '../translation/model'
import { lookupId, requestLookup } from '../translation/lookup'
import type { Settings } from '../library/settings'
import type { Session } from '../session/session'
import type { WordStatus } from '../library/marks'
import type { Cue } from '../subtitles/timeline'
import { useMarkedWords, WordMarks } from './WordMarks'
import { Speak } from './Speak'

const ru = {
  close: 'Закрыть',
  'no-entry': 'В словаре нет подходящих значений.',
  more: 'Ещё значения',
  examples: 'Все фразы с этим словом',
  manual: 'Открыть перевод',
  hide: 'Скрыть',
  loading: 'Перевод…',
  'missing-key': 'Нет ключа API. Открыть перевод на сайте',
  denied: 'Сервис отклонил запрос. Проверьте ключ и доступ к API.',
  quota: 'Лимит перевода исчерпан.',
  rate: 'Слишком много запросов. Повторите позже.',
  offline: 'Нет связи с переводчиком.',
  temporary: 'Переводчик временно недоступен.',
  'chrome-unavailable': 'Локальный перевод Chrome недоступен. Выберите другой переводчик в Luma.',
  activation: 'Нажмите на слово, чтобы запустить перевод Chrome.',
  preparing: 'Chrome готовит языковой пакет…',
  'no-page': 'Откройте плеер заново для локального перевода.',
  'too-long': 'Фраза длиннее лимита MyMemory в 500 байт.',
  disabled: 'Перевод приостановлен.',
  storage: 'Не удалось загрузить перевод.',
  unsupported: 'Поддерживаются английский и русский.',
}
const en: typeof ru = {
  close: 'Close',
  'no-entry': 'No matching meanings in this dictionary.',
  more: 'More meanings',
  examples: 'All lines with this word',
  manual: 'Open translation',
  hide: 'Hide',
  loading: 'Translating…',
  'missing-key': 'No API key. Open translation on the web',
  denied: 'Request denied. Check your API key and API access.',
  quota: 'Translation limit reached.',
  rate: 'Too many requests. Try again later.',
  offline: 'Could not connect to translator.',
  temporary: 'Translation temporarily unavailable.',
  'chrome-unavailable': 'Local translation is unavailable. Choose another translator in Luma.',
  activation: 'Click a word to start Chrome Translator.',
  preparing: 'Chrome is preparing the language pack…',
  'no-page': 'Reopen the player to translate locally.',
  'too-long': 'This line exceeds the 500-byte MyMemory limit.',
  disabled: 'Translation paused.',
  storage: 'Could not load translation.',
  unsupported: 'Only English and Russian are supported.',
}
const useCopy = () => (useUiLanguage() === 'ru' ? ru : en)

export type PanelLookup = 'hidden' | 'scrolling' | 'ready'

export function useLookup(
  kind: Input['kind'],
  text: string | undefined,
  language: string,
  settings: Settings,
  {
    more = false,
    panel,
    lines,
    requestWord = requestLookup,
  }: { more?: boolean; panel?: PanelLookup; lines?: Session['lines']; requestWord?: Session['lookup'] } = {},
) {
  const [last, setLast] = useState<{ id: string; result: Result }>()
  const id = text && lookupId({ kind, text, language }, settings, more)
  const ready = id ? lines?.peek(id) : undefined
  useEffect(() => {
    if (panel === 'hidden') return
    if (!text || !id) {
      setLast(undefined)
      return
    }
    const request = new AbortController()
    const input: Input = { kind, text, language }
    function lookup() {
      if (!lines) return requestWord(input, more)
      if (panel === 'scrolling') return lines.read(input, id!)
      if (panel === 'ready') return lines.loadPanel(input, id!, request.signal)
      return lines.load(input, id!)
    }
    void lookup().then((result) => {
      if (result && !request.signal.aborted) setLast({ id, result })
    })
    return () => request.abort()
  }, [id, kind, text, language, more, panel, lines, requestWord])
  return ready ?? (last && last.id === id ? last.result : undefined)
}

function WebLinks({ text, language }: { text: string; language: string }) {
  const copy = useCopy()
  const providerNames = useProviderNames()
  const pair = direction(language)
  if (!pair) return null
  const { source, target } = pair
  const google = new URLSearchParams({ sl: source, tl: target, text, op: 'translate' })
  const yandex = new URLSearchParams({ source_lang: source, target_lang: target, text })
  const deep = encodeURIComponent(text.replaceAll('\\', '\\\\').replaceAll('/', '\\/'))
  return (
    <div className="luma-links" aria-label={copy.manual}>
      <a
        target="_blank"
        rel="noopener noreferrer"
        href={`https://www.deepl.com/translator#${source}/${target}/${deep}`}
      >
        DeepL ↗
      </a>
      <a target="_blank" rel="noopener noreferrer" href={`https://translate.google.com/?${google}`}>
        Google Translate ↗
      </a>
      <a target="_blank" rel="noopener noreferrer" href={`https://translate.yandex.ru/?${yandex}`}>
        {providerNames.yandex} ↗
      </a>
    </div>
  )
}

function Meanings({
  result,
  compact = false,
  session,
  language,
  exclude,
}: {
  result: Extract<Result, { text: string }>
  compact?: boolean
  session: Session
  language: string
  exclude?: string
}) {
  const copy = useCopy()
  const providerNames = useProviderNames()
  const { entry, provider } = result
  const clean = (text: string) => text.replace(/\u0301/gu, '')
  function meaning(value: string) {
    return (
      <>
        {value}
        <Speak session={session} language={language} text={value} />
      </>
    )
  }
  if (!entry && !compact) return meaning(clean(result.text))
  const values = [...new Set((entry?.meanings ?? [result.text]).map(clean))].filter(
    (value) => value.toLowerCase() !== clean(exclude ?? '').toLowerCase(),
  )
  if (!values.length) return <small>{copy['no-entry']}</small>
  if (compact)
    return (
      <div className="luma-short">
        {values.slice(0, 3).map((value) => (
          <div key={value}>{value}</div>
        ))}
      </div>
    )
  if (!entry) return null
  return (
    <>
      <ol className="luma-senses">
        {values.map((value) => (
          <li key={value}>{meaning(value)}</li>
        ))}
      </ol>
      <small className="luma-credit">
        {provider === 'freeDictionary' && (
          <a href="https://freedictionaryapi.com/" target="_blank" rel="noopener noreferrer">
            FreeDictionaryAPI.com
          </a>
        )}
        <a href={entry.source} target="_blank" rel="noopener noreferrer">
          {provider === 'freeDictionary' ? 'Wiktionary' : providerNames[provider]}
        </a>
        {provider !== 'microsoft' && (
          <a
            href="https://creativecommons.org/licenses/by-sa/4.0/"
            target="_blank"
            rel="noopener noreferrer"
          >
            CC BY-SA 4.0
          </a>
        )}
      </small>
    </>
  )
}

function MoreMeanings({
  session,
  word,
  language,
  settings,
  exclude,
}: {
  session: Session
  word: string
  language: string
  settings: Settings
  exclude?: string
}) {
  const copy = useCopy()
  const [open, setOpen] = useState(false)
  const result = useLookup('word', open ? word : undefined, language, settings, { more: true })
  if (!open)
    return (
      <button
        className="luma-more"
        title="FreeDictionaryAPI.com"
        onClick={(event) => {
          if (event.isTrusted) setOpen(true)
        }}
      >
        {copy.more} ↗
      </button>
    )
  if (!result) return <small>{copy.loading}</small>
  return 'error' in result ? (
    <small>{copy[result.error]}</small>
  ) : (
    <Meanings session={session} language={language} result={result} exclude={exclude} />
  )
}

function Reply({
  session,
  result,
  text,
  language,
  word,
}: {
  session: Session
  word?: boolean
  result?: Result
  text: string
  language: string
}) {
  const copy = useCopy()
  if (!result) return <small className="luma-loading">{copy.loading}</small>
  if ('text' in result) {
    if (word) return <Meanings session={session} language={language} result={result} />
    return (
      <span>
        {result.text}
        <Speak session={session} language={language} text={result.text} />
      </span>
    )
  }
  if (result.error === 'preparing' || result.error === 'activation')
    return <small className="luma-loading">{copy[result.error]}</small>
  return (
    <div className="luma-failure">
      <small>{copy[result.error]}</small>
      <WebLinks text={text} language={language} />
    </div>
  )
}

export type Selection = {
  word: string
  anchor: HTMLElement
  expanded: boolean
  showExamples?: () => void
}

function Bubble({ item, children, close }: { item: Selection; children: ReactNode; close: () => void }) {
  const copy = useCopy()
  const ref = useRef<HTMLDivElement>(null)
  const { anchor, expanded } = item
  const host = (anchor.getRootNode() as ShadowRoot).host as HTMLElement
  const surface = anchor.closest('.luma-row, .luma-panel')
  const parent = anchor.closest('.luma-caption-frame, .luma-panel')?.parentElement
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !surface) return
    const place = () => {
      const frame = host.getBoundingClientRect(),
        r = anchor.getBoundingClientRect()
      const desiredLeft = r.left - frame.left + (r.width - el.offsetWidth) / 2
      const left = Math.max(6, Math.min(frame.width - el.offsetWidth - 6, desiredLeft))
      const top = r.top - frame.top - el.offsetHeight - 10
      el.style.left = left + 'px'
      el.style.top =
        Math.max(
          4,
          top > 0 ? top : Math.min(frame.height - el.offsetHeight - 4, r.bottom - frame.top + 12),
        ) + 'px'
    }
    const observer = new ResizeObserver(place)
    observer.observe(el)
    observer.observe(host)
    observer.observe(surface)
    place()
    return () => observer.disconnect()
  }, [anchor, host, surface])
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!e.composedPath().includes(ref.current!) && !e.composedPath().includes(anchor)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [anchor, close])
  if (!parent) return null
  return createPortal(
    <div
      ref={ref}
      className="luma-bubble"
      role={expanded ? 'dialog' : 'tooltip'}
      data-tooltip={!expanded ? '' : undefined}
      data-dictionary={expanded ? '' : undefined}
    >
      {expanded && (
        <button className="luma-close" onClick={close} aria-label={copy.close}>
          ×
        </button>
      )}
      {children}
    </div>,
    parent,
  )
}

export function Translation({
  session,
  cue,
  text,
  language,
}: {
  session: Session
  cue: Cue
  text: string
  language: string
}) {
  const settings = useStore(session.store, (state) => state.settings)
  const copy = useCopy()
  const translationLabels = useTranslationLabels()
  const wordMarksRevision = useStore(session.store, (state) => state.wordMarksRevision)
  const { tokens, statusFor } = useMarkedWords(text, language, wordMarksRevision)
  const [item, select] = useState<Selection>()
  const [show, setShow] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const visible = show || settings.dualSubtitles
  const translationLabel = show ? copy.hide : translationLabels.title
  const line = useLookup('line', visible ? text : undefined, language, settings, { lines: session.lines })
  const close = () => {
    clearTimeout(timer.current)
    select(undefined)
  }
  useLayoutEffect(() => {
    if (!item?.expanded) return
    session.dictionary(true)
    return () => session.dictionary(false)
  }, [session, item?.expanded])
  useEffect(() => {
    clearTimeout(timer.current)
    if (!settings.quickTranslate) select((current) => (current?.expanded ? current : undefined))
    return () => clearTimeout(timer.current)
  }, [settings.quickTranslate, settings.hoverDelayMs])

  function highlight(word: string, anchor: HTMLElement) {
    if (item?.expanded || !settings.quickTranslate) return
    clearTimeout(timer.current)
    timer.current = window.setTimeout(
      () => select({ word, anchor, expanded: false }),
      settings.hoverDelayMs,
    )
  }

  return (
    <div className="luma-lines">
      <div data-current="">
        <span>
          {tokens.map((token, i) =>
            i % 2 === 0 ? (
              token
            ) : (
              <button
                key={i}
                data-word=""
                data-status={statusFor(token)}
                className="luma-word"
                aria-pressed={(item?.expanded && item.anchor.dataset.index === String(i)) || false}
                data-index={i}
                onPointerEnter={(e) => {
                  if (e.isTrusted) highlight(token, e.currentTarget)
                }}
                onPointerLeave={() => {
                  clearTimeout(timer.current)
                  select((current) => (current?.expanded ? current : undefined))
                }}
                onClick={(e) => {
                  if (!e.isTrusted) return
                  clearTimeout(timer.current)
                  if (item?.expanded && item.anchor === e.currentTarget) close()
                  else select({ word: token, anchor: e.currentTarget, expanded: true })
                }}
              >
                {token}
              </button>
            ),
          )}
        </span>
      </div>
      {!settings.dualSubtitles && (
        <button
          data-translate=""
          aria-label={translationLabel}
          title={translationLabel}
          aria-expanded={visible}
          onClick={(e) => {
            if (e.isTrusted) setShow(!show)
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 5h12M7 2v3M4 9l8 7M12 5Q10 13 3 17M12 22l5-12 5 12M14 18h6" />
          </svg>
        </button>
      )}
      {visible && (
        <div data-translation="" aria-live="polite">
          <Reply session={session} result={line} text={text} language={language} />
        </div>
      )}
      {item && (
        <WordBubble
          session={session}
          item={item}
          language={language}
          close={close}
          status={statusFor(item.word)}
          cue={cue}
          text={text}
          exampleTranslation={line && 'text' in line ? line.text : undefined}
        />
      )}
    </div>
  )
}

export function WordBubble({
  session,
  item,
  language,
  close,
  status,
  cue,
  text = cue.text,
  wordInfo,
  exampleTranslation,
}: {
  session: Session
  item: Selection
  language: string
  close: () => void
  status?: WordStatus
  cue: Cue
  text?: string
  wordInfo?: string
  exampleTranslation?: string
}) {
  const settings = useStore(session.store, (state) => state.settings)
  const copy = useCopy()
  const providerNames = useProviderNames()
  const revision = useStore(session.store, (state) => state.wordMarksRevision)
  const result = useLookup('word', item.word, language, settings, { requestWord: session.lookup })
  if (
    !item.expanded &&
    result &&
    'error' in result &&
    result.error !== 'activation' &&
    result.error !== 'preparing'
  )
    return null
  return (
    <Bubble item={item} close={close}>
      {item.expanded ? (
        <>
          <strong>
            {item.word}
            <Speak session={session} language={language} text={item.word} word />
          </strong>
          {wordInfo && <small data-word-info="">{wordInfo}</small>}
          <div className="luma-meaning">
            <Reply word session={session} result={result} text={item.word} language={language} />
            {result && 'text' in result && !result.entry && (
              <MoreMeanings
                session={session}
                key={item.word}
                word={item.word}
                language={language}
                settings={settings}
                exclude={result.text}
              />
            )}
          </div>
          <WordMarks
            key={item.word}
            saveFailed={session.saveFailed}
            word={item.word}
            language={language}
            status={status}
            wordMarksRevision={revision}
            videoId={session.target.videoId}
            cue={cue}
            translation={result && 'text' in result ? result.text : undefined}
            exampleTranslation={exampleTranslation}
          />
          <div className="luma-context">{text}</div>
          {item.showExamples && (
            <button
              className="luma-more"
              data-show-examples=""
              onClick={(event) => {
                if (!event.isTrusted) return
                close()
                item.showExamples?.()
              }}
            >
              {copy.examples}
            </button>
          )}
          {result && 'text' in result && !result.entry && <small>{providerNames[result.provider]}</small>}
        </>
      ) : result && 'text' in result ? (
        <Meanings session={session} language={language} result={result} compact />
      ) : (
        <span className="luma-loading">{result ? copy[result.error] : copy.loading}</span>
      )}
    </Bubble>
  )
}
