import { useEffect, useState } from 'react'
import { observeSettings, savePlayerSettings, type Settings } from '../../library/settings'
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
