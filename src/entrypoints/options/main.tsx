import { useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { observeSettings, type Settings } from '../../library/settings'
import { sites } from '../../library/sites'
import { setUiLanguage, useUiLanguage } from '../../locales'
import { LumaLogo } from '../../ui/LumaLogo'
import { PlayerSettings } from '../../ui/PlayerSettings'
import { Preferences } from '../popup/Preferences'
import { DataPanel } from './DataPanel'
import '../popup/style.css'
import '../../ui/player-settings.css'
import '../../ui/appearance-settings.css'
import './style.css'

const tabs = ['general', 'player', 'translation', 'sites', 'data', 'about'] as const
const icons = [
  'M4 6h6m4 0h6M4 18h10m4 0h2M4 12h2m4 0h10M10 4v4M6 10v4M14 16v4',
  'M3 5h18v14H3zM10 9l5 3-5 3z',
  'M3 5h11M8 3v2M5 8c1 3 3 5 6 6M12 5c0 3-4 9-9 10M12 21l4.5-11L21 21M14 17h5',
  'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18',
  'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
  'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 11v5m0-9v.5',
]
const labels = {
  ru: ['Основные', 'Просмотр', 'Переводчики', 'Площадки', 'Данные и хранилище', 'О расширении'],
  en: ['General', 'Playback', 'Translators', 'Platforms', 'Data and storage', 'About'],
}

function Options() {
  const language = useUiLanguage()
  const ru = language === 'ru'
  const [settings, setSettings] = useState<Settings>()
  const [tab, select] = useState<typeof tabs[number]>('general')
  const [error, setError] = useState(false)
  useEffect(() => observeSettings(setSettings), [])
  useLayoutEffect(() => {
    if (!settings) return
    document.documentElement.dataset.theme = settings.uiTheme
    document.documentElement.lang = setUiLanguage(settings.uiLanguage)
  }, [settings?.uiLanguage, settings?.uiTheme])
  const title = labels[language][tabs.indexOf(tab)]
  useEffect(() => { document.title = title + ' · Luma' }, [title])
  if (!settings) return null
  const save = (patch: Partial<Settings>) => {
    setError(false)
    void chrome.storage.local.set(patch).catch(() => setError(true))
  }
  return <div className="settings-page">
    <aside>
      <h1><LumaLogo /> Luma</h1>
      <nav>
        {tabs.map((key, i) => <button key={key} data-testid={'nav-' + key}
          aria-current={tab === key ? 'page' : undefined}
          onClick={() => { select(key); window.scrollTo(0, 0) }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icons[i]} />
          </svg>
          {labels[language][i]}
        </button>)}
      </nav>
    </aside>
    <article>
      <h1>{title}</h1>
      {tab === 'data' && <DataPanel />}
      {(tab === 'general' || tab === 'translation') && <section className="preferences">
        <Preferences view={tab} />
      </section>}
      {tab === 'player' && <section className="panel-settings panel-options">
        <PlayerSettings settings={settings} save={save} />
      </section>}
      {tab === 'sites' && <section>
        <p>{ru ? 'Для работы в плеере включите Luma в основных настройках и на нужной площадке.'
          : 'Enable Luma in General and on the platform you want to use.'}</p>
        {sites.map((site) => <label key={site}>{site === 'youtube.com' ? 'YouTube' : site}
          <input type="checkbox" checked={settings[site]} onChange={(e) => save({ [site]: e.target.checked })} />
        </label>)}
      </section>}
      {tab === 'about' && <section>
        <h2>Luma {chrome.runtime.getManifest().version}</h2>
        <p>{ru ? 'Интерактивные субтитры для kino.watch и YouTube.' : 'Interactive subtitles for kino.watch and YouTube.'}</p>
        <hr />
        <h2>{ru ? 'Хранение и безопасность' : 'Storage and privacy'}</h2>
        <p>{ru
          ? 'Слова, фразы и ключи хранятся в этом профиле Chrome. Любой, кто пользуется профилем, может расходовать квоту переводчика.'
          : 'Words, phrases and keys stay in this Chrome profile. Anyone using this profile can use your translation quota.'}</p>
        <p>{ru
          ? 'Сетевые переводчики получают текст для перевода. OpenRussian, FreeDict и Chrome Translator работают локально.'
          : 'Online providers receive text for translation. OpenRussian, FreeDict and Chrome Translator work locally.'}</p>
      </section>}
      {error && <p role="alert">{ru ? 'Не удалось сохранить настройки.' : 'Could not save your settings.'}</p>}
    </article>
  </div>
}

createRoot(document.getElementById('root')!).render(<Options />)
