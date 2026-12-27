import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { fallbackFor, translationSettings, observeSettings, type Settings } from '../../library/settings'
import { labels as t, language, providerNames, translationLabels as tr } from '../../locales'
import { translators, needsKey, type TranslationProvider } from '../../translation/model'
import { LumaLogo } from '../../ui/LumaLogo'
import { ClearCache, ProviderKey, useKeyStatus } from './ProviderKey'
import './style.css'

type Phrase = { startMs: number; endMs: number; text: string; translation: string | null }
type Status = { language: string; count: number; phrases: Phrase[] }

async function readStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined) return null
  const status: Status | null = await chrome.tabs.sendMessage(tab.id, { type: 'luma:status' })
  return status?.language ? { ...status, tabId: tab.id } : null
}

function Video() {
  const [video, setVideo] = useState<Awaited<ReturnType<typeof readStatus>>>(null)
  useEffect(() => {
    let active = true
    // Other sites and tabs opened before the extension was installed have no listener.
    const refresh = () =>
      void readStatus()
        .catch(() => null)
        .then((result) => {
          if (active) setVideo(result)
        })
    refresh()
    const changed = (keys: Record<string, chrome.storage.StorageChange>) => {
      if (keys.phrasesRevision) refresh()
    }
    chrome.storage.local.onChanged.addListener(changed)
    return () => {
      active = false
      chrome.storage.local.onChanged.removeListener(changed)
    }
  }, [])

  if (!video) return <footer>{t.choose}</footer>

  const replay = async ({ startMs, endMs }: Phrase) => {
    try {
      const played = await chrome.tabs.sendMessage(video.tabId, { type: 'luma:replay', startMs, endMs })
      if (played === false) setVideo(null)
      else window.close()
    } catch {
      setVideo(null)
    }
  }

  return (
    <section>
      <div className="summary">
        <div>
          <strong>
            {t.cues} · {video.count.toLocaleString(language)}
          </strong>
          <small>{t.loaded}</small>
        </div>
        <span className="badge">{video.language}</span>
      </div>
      <h2>
        {t.favorites} <span>{video.phrases.length}</span>
      </h2>
      {video.phrases.length ? (
        <ul>
          {video.phrases.map((phrase) => (
            <li key={phrase.startMs + '-' + phrase.endMs}>
              <button data-testid="replay" onClick={() => replay(phrase)}>
                <span role="img" aria-label={t.replay}>
                  ▶
                </span>
                <div>
                  {phrase.text}
                  {phrase.translation && <small>{phrase.translation}</small>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t.empty}</p>
      )}
    </section>
  )
}

type DelayProps = {
  id: string
  label: string
  value: number
  save: (value: number) => void
}

function Delay({ id, label, value, save }: DelayProps) {
  const [draft, setDraft] = useState<string>()
  return (
    <label>
      {label}
      <span className="delay">
        <input
          data-testid={id}
          type="number"
          min="0"
          max="5000"
          value={draft ?? value}
          onChange={(e) => {
            setDraft(e.target.value)
            if (e.target.value) save(Math.max(0, Math.min(5000, Math.round(e.target.valueAsNumber))))
          }}
          onBlur={() => setDraft(undefined)}
        />
        {t.ms}
      </span>
    </label>
  )
}

function TranslatorSelect({
  value,
  except,
  onChange,
}: {
  value: TranslationProvider
  except?: TranslationProvider
  onChange: (value: TranslationProvider) => void
}) {
  const tier = (provider: TranslationProvider) => (needsKey(provider) ? 'api' : 'free')
  return (
    <>
      <label>
        {except ? tr.fallbackTranslator : tr.translator}
        <select
          className="provider"
          data-testid={except ? 'fallback-translator' : 'translator'}
          value={value}
          onChange={(e) => onChange(e.target.value as TranslationProvider)}
        >
          <button type="button">
            <span>{providerNames[value]}</span>
            <span className="tier">{tier(value)}</span>
          </button>
          {translators
            .filter((p) => p !== except)
            .map((p) => (
              <option value={p} key={p} data-tier={tier(p)}>
                {providerNames[p]}
              </option>
            ))}
        </select>
      </label>
      {value === 'chrome' && <small>{tr.chromeHint}</small>}
      {value === 'mymemory' && <small>{tr.myMemoryHint}</small>}
    </>
  )
}

function Popup() {
  const [choosing, setChoosing] = useState(false)
  const [settings, setSettings] = useState<Settings>()
  const { status, setStatus } = useKeyStatus(settings?.translationRevision)
  const [error, setError] = useState(false)
  useEffect(() => observeSettings(setSettings), [])

  function save(patch: Partial<Settings>) {
    setError(false)
    setSettings((current) => current && { ...current, ...patch })
    void chrome.storage.local.set(patch).catch(() => {
      setSettings(settings)
      setError(true)
    })
  }

  if (!settings) return null
  const selection = translationSettings(settings, choosing || status?.configured !== false)
  const { translator, autoFallback } = selection
  const fallback = fallbackFor(selection)
  function changeSelection(patch: Partial<Settings>) {
    setChoosing(true)
    save({ translator, autoFallback, fallbackTranslator: fallback, myMemoryFallback: false, ...patch })
  }
  return (
    <>
      <header>
        <h1>
          <LumaLogo />
          Luma
        </h1>
        <label>
          {t.extension}
          <input
            data-testid="global"
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => save({ enabled: e.target.checked })}
          />
        </label>
      </header>
      <main>
        <h2>{t.playback}</h2>
        <label>
          {t.pause}
          <select
            data-testid="pause"
            value={settings.pause}
            onChange={(e) => save({ pause: e.target.value as Settings['pause'] })}
          >
            <option value="off">{t.off}</option>
            <option value="now">{t.now}</option>
            <option value="end">{t.end}</option>
          </select>
        </label>
        <Delay
          id="resume"
          label={t.resume}
          value={settings.resumeMs}
          save={(resumeMs) => save({ resumeMs })}
        />
        <label>
          {t.afterReplay}
          <input
            data-testid="after-replay"
            type="checkbox"
            checked={settings.pauseAfterReplay}
            onChange={(e) => save({ pauseAfterReplay: e.target.checked })}
          />
        </label>
        <h2>{tr.title}</h2>
        <TranslatorSelect
          value={translator}
          onChange={(next) =>
            changeSelection({
              translator: next,
              fallbackTranslator: next === fallback ? translator : fallback,
            })
          }
        />
        {status === null && <small role="alert">{tr.storage}</small>}
        {status && needsKey(translator) && (
          <ProviderKey
            key={'primary-' + translator}
            provider={translator}
            saved={status[translator]}
            onChange={(next) => {
              setStatus(next)
              setChoosing(false)
            }}
          />
        )}
        {status?.configured && needsKey(translator) && !status[translator] && (
          <small className="warning">{tr.noPrimary}</small>
        )}
        <label>
          {tr.fallback}
          <input
            type="checkbox"
            data-testid="fallback"
            checked={autoFallback}
            onChange={(e) => changeSelection({ autoFallback: e.target.checked })}
          />
        </label>
        {autoFallback && (
          <TranslatorSelect
            value={fallback}
            except={translator}
            onChange={(next) => changeSelection({ fallbackTranslator: next })}
          />
        )}
        {autoFallback && status && needsKey(fallback) && (
          <ProviderKey
            key={'fallback-' + fallback}
            provider={fallback}
            saved={status[fallback]}
            onChange={setStatus}
          />
        )}
        <hr />
        <label>
          {tr.dual}
          <input
            type="checkbox"
            data-testid="dual"
            checked={settings.dualSubtitles}
            onChange={(e) => save({ dualSubtitles: e.target.checked })}
          />
        </label>
        <label>
          {tr.quick}
          <input
            type="checkbox"
            data-testid="quick"
            checked={settings.quickTranslate}
            onChange={(e) => save({ quickTranslate: e.target.checked })}
          />
        </label>
        {settings.quickTranslate && (
          <Delay
            id="hover-delay"
            label={tr.delay}
            value={settings.hoverDelayMs}
            save={(hoverDelayMs) => save({ hoverDelayMs })}
          />
        )}
        {error && <p role="alert">{t.error}</p>}
        <ClearCache />
      </main>
      {settings.enabled && settings['kino.watch'] ? (
        <Video />
      ) : (
        <footer>{settings.enabled ? t.enableInPlayer : t.enable}</footer>
      )}
    </>
  )
}

document.documentElement.lang = language
createRoot(document.getElementById('root')!).render(<Popup />)
