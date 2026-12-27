import { defaultShortcuts, type Settings } from '../library/settings'
import type { Session } from '../session/session'
import { changeSettings } from './sidebar/layout'

export type Shortcut = keyof typeof defaultShortcuts
export const shortcuts = Object.keys(defaultShortcuts) as Shortcut[]

// Physical key codes keep A/S/D in the same place across keyboard layouts.
export function hotkey(event: KeyboardEvent) {
  const { code } = event
  if (!/^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down))$/.test(code)) return
  return [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Meta',
    code.replace(/^(Key|Digit)/, ''),
  ]
    .filter(Boolean)
    .join('+')
}

export function assignedShortcut(settings: Settings, value: string) {
  return shortcuts.find((name) => settings[name] === value)
}

export function shortcutHint(label: string, value: string) {
  return {
    title: value ? label + ' (' + value + ')' : label,
    'aria-keyshortcuts': value ? value.replace('Ctrl+', 'Control+') : undefined,
  }
}

export function setupShortcuts(session: Session, signal: AbortSignal) {
  function handle(event: KeyboardEvent) {
    if (!event.isTrusted || event.repeat || event.defaultPrevented || event.isComposing) return
    const value = hotkey(event)
    if (!value) return
    const { settings, panelCue } = session.store.getState()
    const action = assignedShortcut(settings, value)
    if (!action) return

    // Inspect the original element inside Shadow DOM, including the shortcut recorder.
    const origin = event.composedPath()[0]
    if (
      origin instanceof HTMLElement &&
      (origin.isContentEditable ||
        origin.closest('input,textarea,select,[role="textbox"],[role="searchbox"],[role="combobox"]') ||
        (event.code.startsWith('Arrow') && origin.closest('[role="slider"],[role="separator"]')))
    )
      return

    switch (action) {
      case 'panelHotkey':
        if (!session.hasSidebar) return
        changeSettings({ panelOpen: !settings.panelOpen })
        break
      case 'repeatHotkey':
        if (!session.seekable || !panelCue) return
        session.replay(panelCue, 'overlay')
        break
      case 'previousHotkey':
      case 'nextHotkey':
        if (!session.stepPhrase(action === 'previousHotkey' ? 'previous' : 'next')) return
        break
    }
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('keydown', handle, { capture: true, signal })
}
