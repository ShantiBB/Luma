import { useEffect, useLayoutEffect, useState } from 'react'
import { fallbackFor, translationSettings, observeSettings, type Settings } from '../../library/settings'
import { setUiLanguage, useLabels, useProviderNames, useTranslationLabels, useUiLanguage } from '../../locales'
import {
  translators,
  wordSelection,
  needsKey,
  wordSources,
  type WordSource,
  type TranslationProvider,
} from '../../translation/model'
import type { Site } from '../../library/sites'
import { LumaLogo } from '../../ui/LumaLogo'
import { ClearCache, ProviderKey, useKeyStatus } from './ProviderKey'

function TranslatorSelect<T extends WordSource>({
  value,
  except,
  words,
  onChange,
}: {
  value: T
  words?: boolean
  except?: TranslationProvider
  onChange: (value: T) => void
}) {
  const tr = useTranslationLabels()
  const providerNames = useProviderNames()
  const tier = (provider: WordSource) => (provider === 'inherit' ? '' : needsKey(provider) ? 'api' : 'free')
  return (
    <>
      <label>
        {words ? tr.words : except ? tr.fallbackTranslator : tr.translator}
        <select
          className="provider"
          data-testid={words ? 'word-translator' : except ? 'fallback-translator' : 'translator'}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
        >
          <button type="button">
            <span>{providerNames[value]}</span>
            <span className="tier">{tier(value)}</span>
          </button>
          {(words ? wordSources : translators)
            .filter((p) => p !== except)
            .map((p) => (
              <option value={p} key={p} data-tier={tier(p)}>
                {providerNames[p]}
              </option>
            ))}
        </select>
      </label>
      {value === 'inherit' && <small>{tr.defaultWordsHint}</small>}
      {value === 'chrome' && <small>{tr.chromeHint}</small>}
      {value === 'mymemory' && <small>{tr.myMemoryHint}</small>}
      {value === 'freeDictionary' && <small>{tr.freeHint}</small>}
      {(value === 'freedict' || value === 'openRussian') && <small>{tr.offlineHint}</small>}
      {value === 'microsoft' && <small>{tr.azureHint}</small>}
      {words && value !== 'inherit' && !translators.some((t) => t === value) && (
        <small>{tr.missHint}</small>
      )}
    </>
  )
}

export function Preferences({ view }: { view?: 'general' | 'translation' }) {
  const ru = useUiLanguage() === 'ru'
  const t = useLabels()
  const tr = useTranslationLabels()
  const [choosing, setChoosing] = useState(false)
  const [site, setSite] = useState<Site>()
  useEffect(() => {
    if (view) return
    void chrome.tabs
      .query({ currentWindow: true, active: true })
      .then(async ([tab]) => {
        if (tab?.id === undefined) return
        const current = await chrome.tabs.sendMessage(tab.id, { type: 'luma:site' })
        if (current === 'kino.watch' || current === 'youtube.com') setSite(current)
      })
      .catch(() => {}) // The active tab may not have a Luma content script.
  }, [])
  const [settings, setSettings] = useState<Settings>()
  const { status, setStatus } = useKeyStatus(settings?.translationRevision)
  const [error, setError] = useState(false)
  useEffect(() => observeSettings(setSettings), [])
  const uiLanguage = settings?.uiLanguage
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = settings?.uiTheme ?? 'dark'
  }, [settings?.uiTheme])
  useLayoutEffect(() => {
    if (uiLanguage) document.documentElement.lang = setUiLanguage(uiLanguage)
  }, [uiLanguage])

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
  const word = wordSelection(settings.wordTranslator)
  function changeSelection(patch: Partial<Settings>) {
    setChoosing(true)
    save({ translator, autoFallback, fallbackTranslator: fallback, myMemoryFallback: false, ...patch })
  }
  return (
    <>
      {view !== 'translation' && <header>
        {!view && <h1>
          <LumaLogo />
          Luma
        </h1>}
        <label>
          {t.extension}
          <input
            data-testid="global"
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => save({ enabled: e.target.checked })}
          />
        </label>
      </header>}
      <main>
        {view !== 'translation' && <>
          <label className="ui-language">
            {t.interfaceLanguage}
            <select
              data-testid="ui-language"
              value={settings.uiLanguage}
              onChange={(e) => save({ uiLanguage: e.target.value as Settings['uiLanguage'] })}
            >
              <option value="auto">{t.browserLanguage}</option>
              <option value="ru" lang="ru">
                Русский
              </option>
              <option value="en" lang="en">
                English
              </option>
            </select>
          </label>
          <label>
            {ru ? 'Тема' : 'Theme'}
            <select
              data-testid="ui-theme"
              value={settings.uiTheme}
              onChange={(e) => save({ uiTheme: e.target.value as Settings['uiTheme'] })}
            >
              <option value="dark">{ru ? 'Тёмная' : 'Dark'}</option>
              <option value="light">{ru ? 'Светлая' : 'Light'}</option>
              <option value="system">{ru ? 'Системная' : 'System'}</option>
            </select>
          </label>
          <label>
            {ru ? 'Информационные уведомления' : 'Informational notices'}
            <input type="checkbox" data-testid="info-notifications" checked={settings.infoNotifications}
              onChange={(e) => save({ infoNotifications: e.target.checked })} />
          </label>
        </>}
        {view !== 'general' && <>
          {!view && <h2>{tr.title}</h2>}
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
          <TranslatorSelect
            words
            value={word}
            onChange={(wordTranslator) =>
              save({
                wordTranslator,
                ...(selection !== settings && {
                  translator,
                  autoFallback,
                  fallbackTranslator: fallback,
                  myMemoryFallback: false,
                }),
              })
            }
          />
          {status && needsKey(word) && word !== translator && (!autoFallback || word !== fallback) && (
            <ProviderKey key={'word-' + word} provider={word} saved={status[word]} onChange={setStatus} />
          )}
          {word === 'microsoft' && (
            <label>
              {tr.region}
              <input
                className="azure-region"
                data-testid="azure-region"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="global"
                maxLength={50}
                defaultValue={settings.microsoftRegion}
                onChange={(event) =>
                  save({ microsoftRegion: event.currentTarget.value.trim().toLowerCase() })
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            </label>
          )}
          {!view && <ClearCache />}
        </>}
        {!view && (
          <button type="button" className="open-options" data-testid="open-options"
            onClick={() => chrome.runtime.openOptionsPage()}>
            {ru ? 'Все настройки и данные' : 'Settings and data'} <span aria-hidden="true">↗</span>
          </button>
        )}
        {error && <p role="alert">{t.error}</p>}
      </main>
      {!view && (!settings.enabled || (site && !settings[site])) && (
        <footer>
          {!settings.enabled ? t.enable : site === 'youtube.com' ? t.enableYouTube : t.enableInPlayer}
        </footer>
      )}
    </>
  )
}
