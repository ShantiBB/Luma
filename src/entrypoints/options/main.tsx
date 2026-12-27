import { useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { observeSettings, type Settings } from '../../library/settings'
import { sites, type Site } from '../../library/sites'
import { setUiLanguage, useUiLanguage } from '../../locales'
import { LumaLogo } from '../../ui/LumaLogo'
import { Preferences } from '../popup/Preferences'
import { DataPanel } from './DataPanel'
import { PlaybackPanel, SitesPanel } from './SiteSettings'
import '../popup/style.css'
import '../../ui/player-settings.css'
import '../../ui/appearance-settings.css'
import './style.css'

const tabs = ['general', 'player', 'translation', 'sites', 'data', 'about'] as const
type Tab = (typeof tabs)[number]

function readRoute(lastSite: Site = sites[0]) {
  const [section, platform] = location.hash.slice(1).split('/')
  const tab = tabs.find((item) => item === section) ?? 'general'
  const site = tab === 'player' ? sites.find((item) => item === platform) ?? lastSite : lastSite
  return { tab, site }
}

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
  const [{ tab, site }, setRoute] = useState(() => readRoute())
  useEffect(() => observeSettings(setSettings), [])
  useEffect(() => {
    const restore = () => setRoute((current) => readRoute(current.site))
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  useLayoutEffect(() => {
    if (!settings) return
    document.documentElement.dataset.theme = settings.uiTheme
    document.documentElement.lang = setUiLanguage(settings.uiLanguage)
  }, [settings?.uiLanguage, settings?.uiTheme])
  const title = labels[language][tabs.indexOf(tab)]
  useEffect(() => { document.title = title + ' · Luma' }, [title])
  if (!settings) return null
  function navigate(next: Tab, platform = site) {
    const hash = next === 'player' ? '#player/' + platform : '#' + next
    // Back leaves Playback in a single step, even after switching profiles.
    if (next !== tab) history.pushState(null, '', hash)
    else if (platform !== site) history.replaceState(null, '', hash)
    setRoute({ tab: next, site: platform })
    if (next !== tab) window.scrollTo(0, 0)
  }
  return <div className="settings-page">
    <aside>
      <h1><LumaLogo /> Luma</h1>
      <nav>
        {tabs.map((key, i) => <button key={key} data-testid={'nav-' + key}
          aria-current={tab === key ? 'page' : undefined}
          onClick={() => navigate(key)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icons[i]} />
          </svg>
          {labels[language][i]}
        </button>)}
      </nav>
    </aside>
    <article>
      <div className="settings-heading">
        <h1>{title}</h1>
        {tab === 'player' && <button data-testid="back-to-sites" onClick={() => navigate('sites')}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 8H2m5-5L2 8l5 5" />
          </svg>
          {ru ? 'К площадкам' : 'Back to platforms'}
        </button>}
      </div>
      {tab === 'data' && <DataPanel />}
      {(tab === 'general' || tab === 'translation') && <section className="preferences">
        <Preferences view={tab} />
      </section>}
      {tab === 'player' && <PlaybackPanel site={site} onSelect={(next) => navigate('player', next)} />}
      {tab === 'sites' && <SitesPanel settings={settings} openPlayback={(next) => navigate('player', next)} />}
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
    </article>
  </div>
}

createRoot(document.getElementById('root')!).render(<Options />)
