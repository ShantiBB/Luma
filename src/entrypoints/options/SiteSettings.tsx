import { useEffect, useRef, useState } from 'react'
import { observeSettings, resetPlayerSettings, savePlayerSettings, type Settings } from '../../library/settings'
import { sites, type Site } from '../../library/sites'
import { useLabels, useUiLanguage } from '../../locales'
import { PlayerSettings } from '../../ui/PlayerSettings'

const names: Record<Site, string> = { 'kino.watch': 'kino.watch', 'youtube.com': 'YouTube' }

function SitePlayer({ site }: { site: Site }) {
  const [settings, setSettings] = useState<Settings>()
  const [error, setError] = useState(false)
  const labels = useLabels()
  useEffect(() => observeSettings(setSettings, site), [site])
  function save(patch: Partial<Settings>) {
    setError(false)
    void savePlayerSettings(site, patch).catch(() => setError(true))
  }
  if (!settings) return null
  return <>
    {error && <p role="alert">{labels.error}</p>}
    <PlayerSettings settings={settings} save={save} />
  </>
}

export function PlaybackPanel({ site, onSelect }: { site: Site; onSelect: (site: Site) => void }) {
  const ru = useUiLanguage() === 'ru'
  return <section className="panel-settings panel-options">
    <div className="playback-site">
      <div role="group" aria-label={ru ? 'Площадка' : 'Platform'}>
        {sites.map((key) => (
          <button key={key} data-testid={'player-site-' + key}
            autoFocus={site === key} aria-pressed={site === key} onClick={() => onSelect(key)}>
            {names[key]}
          </button>
        ))}
      </div>
      <p>{ru ? 'Изменения применяются только к выбранной площадке.'
        : 'Changes apply only to the selected platform.'}</p>
    </div>
    <SitePlayer key={site} site={site} />
  </section>
}

type SitesProps = {
  settings: Settings
  openPlayback: (site: Site) => void
}

export function SitesPanel({ settings, openPlayback }: SitesProps) {
  const ru = useUiLanguage() === 'ru'
  const labels = useLabels()
  const [target, setTarget] = useState<Site>()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ site: Site; result: 'reset' | 'resetFailed' | 'saveFailed' }>()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (target) dialog.current?.showModal()
  }, [target])

  function enable(site: Site, active: boolean) {
    setFeedback(undefined)
    void chrome.storage.local.set({ [site]: active }).catch(() => setFeedback({ site, result: 'saveFailed' }))
  }

  async function reset() {
    if (!target || busy) return
    setBusy(true)
    try {
      await resetPlayerSettings(target)
      setFeedback({ site: target, result: 'reset' })
    } catch {
      setFeedback({ site: target, result: 'resetFailed' })
    } finally {
      setBusy(false)
      dialog.current?.close()
    }
  }

  function message(site: Site) {
    if (feedback?.site !== site) return null
    if (feedback.result === 'saveFailed') return <p role="alert">{labels.error}</p>
    if (feedback.result === 'resetFailed') return <p role="alert">{ru
      ? 'Не удалось сбросить настройки просмотра.' : 'Could not reset playback settings.'}</p>
    return <p role="status">{ru ? `Настройки просмотра для ${names[site]} сброшены.`
      : `Playback settings for ${names[site]} have been reset.`}</p>
  }

  const edit = ru ? 'Настроить просмотр' : 'Playback settings'
  const restore = ru ? 'Сбросить настройки просмотра' : 'Reset playback settings'
  return <div className="sites-panel">
    <p>{ru ? 'Для работы в плеере включите Luma в основных настройках и на нужной площадке.'
      : 'Enable Luma in General and on the platform you want to use.'}</p>
    {sites.map((site) => (
      <section key={site} aria-label={names[site]}>
        <h2><label>{names[site]}
          <input type="checkbox" data-testid={'site-' + site} checked={settings[site]}
            onChange={(e) => enable(site, e.currentTarget.checked)} />
        </label></h2>
        <div className="actions">
          <button className="edit-site" data-testid={'open-site-' + site} aria-label={edit + ' · ' + names[site]}
            onClick={() => openPlayback(site)}>
            {edit}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
              strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 8h12m-5-5 5 5-5 5" />
            </svg>
          </button>
          <button className="danger" data-testid={'reset-site-' + site}
            aria-label={restore + ' · ' + names[site]} onClick={() => {
              setFeedback(undefined)
              setTarget(site)
            }}>
            {restore}
          </button>
        </div>
        {message(site)}
      </section>
    ))}
    <dialog ref={dialog} aria-labelledby="reset-title" aria-describedby="reset-description"
      onCancel={(event) => { if (busy) event.preventDefault() }} onClose={() => setTarget(undefined)}>
      {target && <>
        <h2 id="reset-title">{ru ? `Сбросить настройки просмотра для ${names[target]}?`
          : `Reset playback settings for ${names[target]}?`}</h2>
        <p id="reset-description">{ru
          ? 'Восстановятся стандартные настройки плеера, субтитров и клавиш. Переключатель площадки, общие настройки, переводы, API-ключи и коллекция останутся без изменений.'
          : 'This restores the default player, subtitle and shortcut settings. The platform switch, general settings, translations, API keys and your collection will stay the same.'}</p>
        <div className="actions">
          <button data-testid="cancel-reset-site" disabled={busy}
            onClick={() => dialog.current?.close()}>{ru ? 'Отмена' : 'Cancel'}</button>
          <button className="danger" data-testid="confirm-reset-site" disabled={busy}
            onClick={reset}>{ru ? 'Сбросить' : 'Reset'}</button>
        </div>
      </>}
    </dialog>
  </div>
}
