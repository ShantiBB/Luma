import type { createLibrary } from './phrases'
import { defaults, type Settings } from './settings'
import type { DataSelection, DataStats } from './data'
import type { ImportMode } from './backup'
import type { createVault } from '../translation/vault'

export type Categories = DataSelection & { settings?: boolean; keys?: boolean }
export type DataCommand =
  | { type: 'data:stats' | 'data:export' }
  | { type: 'data:import'; json: string; mode: ImportMode; settings: boolean; confirmed: boolean }
  | { type: 'data:clear'; selection: Categories; confirmed: boolean }
export type DataReply = { stats: DataStats; json?: string } | { error: string }

type Dependencies = {
  library: ReturnType<typeof createLibrary>
  vault: Pick<ReturnType<typeof createVault>, 'clear'>
  getSettings: () => Promise<Settings>
  invalidate: (keys: boolean) => Promise<void>
  resume: () => void
}

const allowed = ['words', 'phrases', 'queue', 'cache', 'settings', 'keys']
const issues = ['invalid-backup', 'unsupported-backup-version', 'backup-too-large']

// Only the options page may access these operations. Serialize destructive
// updates even when a second extension window opens during a large import.
export function dataHandler({ library, vault, getSettings, invalidate, resume }: Dependencies) {
  async function handle(command: DataCommand): Promise<DataReply> {
    let json: string | undefined
    let changed: Categories | undefined
    switch (command.type) {
      case 'data:stats':
        break
      case 'data:export':
        json = await library.exportBackup(await getSettings())
        break
      case 'data:import':
        if (typeof command.json !== 'string' || typeof command.settings !== 'boolean' ||
            (command.mode !== 'merge' && !(command.mode === 'replace' && command.confirmed === true)))
          return { error: 'invalid-backup' }
        await library.importBackup(command.json, command.mode, command.settings
          ? (value) => chrome.storage.local.set(value)
          : undefined)
        if (command.settings) await invalidate(false)
        changed = { words: true, phrases: true, settings: command.settings }
        break
      case 'data:clear': {
        const { selection } = command
        if (command.confirmed !== true || !selection || typeof selection !== 'object' ||
          Object.keys(selection).some((key) => !allowed.includes(key)) ||
          Object.values(selection).some((value) => typeof value !== 'boolean') ||
          !Object.values(selection).some(Boolean))
          return { error: 'invalid-selection' }
        // Jobs have their own IDs checked before dispatch and persistence.
        // Removing a row or a queue must not abort in-player lookups.
        if (selection.keys || selection.settings || selection.cache)
          await invalidate(!!selection.keys)
        await library.clearData(selection)
        if (selection.keys) await vault.clear()
        if (selection.settings) await chrome.storage.local.set(defaults)
        changed = selection
        break
      }
      default:
        return { error: 'invalid-command' }
    }
    if (changed) {
      const revisions: Record<string, string> = {}
      if (changed.phrases || changed.queue) revisions.phrasesRevision = crypto.randomUUID()
      if (changed.words || changed.queue) revisions.wordMarksRevision = crypto.randomUUID()
      if (changed.cache || changed.settings || changed.keys) revisions.translationRevision = crypto.randomUUID()
      await chrome.storage.local.set(revisions)
      // Local cleanup must not start paid translations for unrelated entries.
      if (command.type === 'data:import' || changed.keys || changed.settings) resume()
    }
    return { stats: await library.stats(), json }
  }

  let pending = Promise.resolve()
  return (command: DataCommand): Promise<DataReply> => {
    const next = pending.then(() => handle(command)).catch((error: unknown) => ({
      error: error instanceof Error && issues.includes(error.message) ? error.message : 'storage',
    }))
    pending = next.then(() => {})
    return next
  }
}
