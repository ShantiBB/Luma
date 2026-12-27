import { useState } from 'react'
import { defaultShortcuts, type Settings } from '../library/settings'
import { useLabels, useTranslationLabels } from '../locales'
import { usePanelText } from './sidebar/labels'
import { assignedShortcut, hotkey, shortcuts, type Shortcut } from './shortcuts'
import { AppearanceSettings } from './AppearanceSettings'
import { CaptionLayout, CaptionSample } from './CaptionLayout'
import { NumberSetting } from './NumberSetting'

type Props = {
  settings: Settings
  save: (patch: Partial<Settings>) => void
  onPreview?: (open: boolean) => void
}

// Align within the settings area so inline hints can expand without moving the page.
function revealSection(section: HTMLDetailsElement) {
  const panel = section.parentElement
  if (!section.open || !panel) return
  panel.scrollTop += section.getBoundingClientRect().top - panel.getBoundingClientRect().top
}

export function PlayerSettings({ settings, save, onPreview }: Props) {
  const labels = useLabels()
  const p = usePanelText()
  const tr = useTranslationLabels()
  function toggle(
    name: 'dualSubtitles' | 'quickTranslate' | 'pauseAfterReplay',
    title: string,
    id: string,
  ) {
    return (
      <label>
        {title}
        <input
          type="checkbox"
          data-testid={id}
          checked={settings[name]}
          onChange={(e) => {
            if (e.isTrusted) save({ [name]: e.currentTarget.checked })
          }}
        />
      </label>
    )
  }
  const delay = { settings, save, min: 0, max: 5000, unit: labels.ms }
  const actions = {
    previousHotkey: labels.previousPhrase,
    repeatHotkey: labels.repeatPhrase,
    nextHotkey: labels.nextPhrase,
    panelHotkey: p.shortcut,
  }
  const [recording, setRecording] = useState<Shortcut>()
  const [conflict, setConflict] = useState<Shortcut>()
  return (
    <>
      <div className="luma-settings-group">
        <h3>{p.subtitles}</h3>
        {toggle('dualSubtitles', tr.dual, 'dual')}
        {toggle('quickTranslate', tr.quick, 'quick')}
        {settings.quickTranslate && (
          <NumberSetting {...delay} name="hoverDelayMs" label={tr.delay} testId="hover-delay" />
        )}
      </div>
      <div className="luma-settings-group">
        <h3>{labels.playback}</h3>
        <label>
          {labels.pause}
          <select
            data-testid="pause"
            value={settings.pause}
            onChange={(e) => {
              if (e.isTrusted) save({ pause: e.currentTarget.value as Settings['pause'] })
            }}
          >
            {(['off', 'now', 'end'] as const).map((value) => (
              <option key={value} value={value}>
                {labels[value]}
              </option>
            ))}
          </select>
        </label>
        <NumberSetting {...delay} name="resumeMs" label={labels.resume} testId="resume" />
        {toggle('pauseAfterReplay', labels.afterReplay, 'after-replay')}
      </div>
      <details
        className="luma-prefs"
        name="luma-prefs"
        data-appearance=""
        onToggle={(e) => {
          onPreview?.(e.currentTarget.open)
          revealSection(e.currentTarget)
        }}
      >
        <summary>{p.appearance}</summary>
        {!onPreview && (
          <div className="appearance-preview">
            <CaptionLayout settings={settings}>
              <div className="luma-row">
                <CaptionSample translation />
              </div>
            </CaptionLayout>
          </div>
        )}
        <AppearanceSettings settings={settings} save={save} />
      </details>
      <details
        className="luma-prefs"
        name="luma-prefs"
        data-shortcuts=""
        onToggle={(e) => revealSection(e.currentTarget)}
      >
        <summary>{p.shortcuts}</summary>
        <div className="luma-shortcuts">
          {shortcuts.map((key) => (
            <label key={key}>
              {actions[key]}
              <input
                type="text"
                readOnly
                data-hotkey={key}
                value={recording === key ? '…' : settings[key] || labels.off}
                onFocus={() => setRecording(key)}
                onBlur={() => {
                  setRecording(undefined)
                  setConflict(undefined)
                }}
                onKeyDown={(e) => {
                  if (!e.isTrusted || e.key === 'Tab' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  if (e.repeat) return
                  if (e.key === 'Escape') return e.currentTarget.blur()
                  const value = e.key === 'Delete' || e.key === 'Backspace' ? '' : hotkey(e.nativeEvent)
                  if (value === undefined) return
                  const other = value && assignedShortcut(settings, value)
                  if (other && other !== key) return setConflict(other)
                  save({ [key]: value })
                  e.currentTarget.blur()
                }}
              />
            </label>
          ))}
          {recording &&
            (conflict ? (
              <small role="alert">{p.shortcutTaken.replace('{action}', actions[conflict])}</small>
            ) : (
              <small>{p.shortcutHint}</small>
            ))}
          <button type="button" data-reset-shortcuts="" onClick={() => save(defaultShortcuts)}>
            {p.resetKeys}
          </button>
        </div>
      </details>
      <label className="luma-phrase-buttons">
        {p.phraseButtons}
        <input
          type="checkbox"
          data-setting="showPhraseButtons"
          checked={settings.showPhraseButtons}
          onChange={(e) => {
            if (e.isTrusted) save({ showPhraseButtons: e.currentTarget.checked })
          }}
        />
      </label>
    </>
  )
}
