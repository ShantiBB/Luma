import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { observeSettings, type Settings } from '../../library/settings'
import { labels as t, language, translationLabels as tr } from '../../locales'
import { Vault } from './Vault'
import './style.css'

type Phrase = { startMs: number; endMs: number; text: string; translation: string | null }
type Status = { language: string; count: number; phrases: Phrase[] }

async function readStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined) return null
  const status: Status | null = await chrome.tabs.sendMessage(tab.id, { type: 'luma:status' })
  return status?.language ? { ...status, tabId: tab.id } : null
}

function Video({ enabled }: { enabled: boolean }) {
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
  }, [enabled])

  if (!enabled || !video) return <footer>{enabled ? t.choose : t.enable}</footer>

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

function Popup() {
  const [settings, setSettings] = useState<Settings>()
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
  return (
    <>
      <header>
        <h1>
          <svg viewBox="0 0 36 36" width="31" height="31" aria-hidden="true">
            <defs>
              <linearGradient id="lumaPurple" x1="0" x2="1" y1="0" y2="1">
                <stop stopColor="#C9ABFF" />
                <stop offset="1" stopColor="#7C3AED" />
              </linearGradient>
            </defs>
            <path d="M4 8Q4 2 9.5 5L29.5 15.1Q35 18 29.5 21L9.5 31.3Q4 34 4 28Z" fill="#6d37db" />
            <path d="M4 8Q4 2 9.5 5L29.5 15.1Q35 18 29.5 21L21.5 25.2L4 15.8Z" fill="url(#lumaPurple)" />
            <path d="M4 21.3L16.3 14.8Q18 14 19.8 15L25 17.9L4 28.7Z" fill="#E0CBFF" />
          </svg>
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
        <label>
          {t.site}
          <input
            data-testid="site"
            type="checkbox"
            checked={settings['kino.watch']}
            onChange={(e) => save({ 'kino.watch': e.target.checked })}
          />
        </label>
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
        <label>
          {tr.translator}
          <select
            data-testid="translator"
            value={settings.translator}
            onChange={(e) => save({ translator: e.target.value as Settings['translator'] })}
          >
            <option value="deepl">DeepL</option>
            <option value="google">Google Translate</option>
          </select>
        </label>
        <label>
          {tr.fallback} {settings.translator === 'deepl' ? 'Google' : 'DeepL'}
          <input
            type="checkbox"
            data-testid="fallback"
            checked={settings.autoFallback}
            onChange={(e) => save({ autoFallback: e.target.checked })}
          />
        </label>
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
        <Vault translator={settings.translator} fallback={settings.autoFallback} />
      </main>
      <Video enabled={settings.enabled && settings['kino.watch']} />
    </>
  )
}

document.documentElement.lang = language
createRoot(document.getElementById('root')!).render(<Popup />)
