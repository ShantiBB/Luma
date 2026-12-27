import { useEffect, useRef, useState } from 'react'
import { useUiLanguage } from '../../locales'
import type { Categories, DataCommand, DataReply } from '../../library/management'
import type { DataStats } from '../../library/data'
import { MAX_BACKUP_BYTES, type ImportMode } from '../../library/backup'

const initial = { words: true, phrases: true, cache: true, queue: true, settings: false, keys: false }
const ru = {
  stats: 'Во всех видео', words: 'Слова и примеры', phrases: 'Фразы', queue: 'Очередь переводов',
  settings: 'Общие настройки и настройки обеих площадок', keys: 'API-ключи', cache: 'Кеш переводов',
  wordCount: 'Слов', phraseCount: 'Фраз', jobCount: 'В очереди', dictionary: 'Словарь', refresh: 'Обновить',
  estimate: 'Объём оценён по размеру записей в UTF-8.',
  backup: 'Резервная копия', export: 'Скачать JSON', import: 'Импортировать',
  description: 'Слова, примеры, фразы, переводы, очередь, общие настройки и настройки обеих площадок. Ключи и кеш в файл не попадают.',
  restore: 'Восстановление', select: 'Выбрать файл', importSettings: 'Импортировать настройки',
  merge: 'Объединить', replace: 'Заменить', mode: 'Режим импорта',
  mergeHelp: 'Сохраняются более свежие записи. Одинаковые примеры объединяются.',
  replaceHelp: 'Текущие слова, примеры, фразы и очередь будут заменены данными из файла.',
  approve: 'Заменить данные', cancel: 'Отмена', verify: 'Заменить текущую коллекцию? Отменить это действие нельзя.',
  importHelp: 'Выбирайте только свои копии до 24 МиБ. Незавершённые переводы могут использовать квоту выбранного сервиса.',
  cleanup: 'Очистка', clear: 'Удалить данные', erase: 'Удалить выбранное',
  cleanupHelp: 'Очистка кеша сохраняет словарь и переводы в избранном. Сбросить настройки одного сайта можно в разделе «Площадки».',
  warning: 'Выбранные данные будут удалены без возможности восстановления.',
  queueHelp: 'При очистке очереди сохранённые записи остаются. Переводы можно повторить вручную.',
  cleared: 'Выбранные данные удалены.', cacheOnly: 'Очистить кеш', imported: 'Данные восстановлены.',
  exported: 'Файл подготовлен для скачивания.', failed: 'Не удалось обратиться к хранилищу. Проверьте доступ к профилю и свободное место.',
  invalid: 'Файл повреждён или имеет неверный формат. Данные не изменены.',
  version: 'Эта версия файла пока не поддерживается.', large: 'Размер файла превышает 24 МиБ.',
}
const en: typeof ru = {
  stats: 'Across all videos', words: 'Words and examples', phrases: 'Phrases', queue: 'Translation queue',
  settings: 'General settings and both platform profiles', keys: 'API keys', cache: 'Translation cache',
  wordCount: 'Words', phraseCount: 'Phrases', jobCount: 'Queued', dictionary: 'Dictionary', refresh: 'Refresh',
  estimate: 'Sizes are estimated from UTF-8 records.',
  backup: 'Backup', export: 'Download JSON', import: 'Import',
  description: 'Words, examples, phrases, translations, queue, general settings and both platform profiles. Keys and cache stay out of the file.',
  restore: 'Restore', select: 'Choose file', importSettings: 'Import settings',
  merge: 'Merge', replace: 'Replace', mode: 'Import mode',
  mergeHelp: 'Keep newer records and combine duplicate examples.',
  replaceHelp: 'The file will replace the current words, examples, phrases and queue.',
  approve: 'Replace data', cancel: 'Cancel', verify: 'Replace your collection? This cannot be undone.',
  importHelp: 'Only use trusted backups up to 24 MiB. Pending translations may use your provider quota.',
  cleanup: 'Cleanup', clear: 'Delete data', erase: 'Delete selected',
  cleanupHelp: 'Clearing the cache keeps your dictionary and saved translations. To reset just one site, go to Platforms.',
  warning: 'Selected data will be permanently deleted.',
  queueHelp: 'Clearing the queue keeps saved entries. You can retry their translations manually.',
  cleared: 'Selected data deleted.', cacheOnly: 'Clear cache', imported: 'Data restored.',
  exported: 'Backup ready to download.', failed: 'Could not access storage. Check your Chrome profile and available space.',
  invalid: 'Invalid or damaged backup. Your data is unchanged.',
  version: 'This backup version is not supported.', large: 'The backup exceeds 24 MiB.',
}

function download(json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const link = document.createElement('a')
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
  link.download = `luma-${date}_${pad(now.getHours())}-${pad(now.getMinutes())}.json`
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function DataPanel() {
  const language = useUiLanguage()
  const t = language === 'ru' ? ru : en
  const [stats, setStats] = useState<DataStats>()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ key: keyof typeof ru; error?: boolean }>()
  const [selected, setSelected] = useState<Categories>(initial)
  const [confirm, setConfirm] = useState<'clear' | 'replace'>()
  const [mode, setMode] = useState<ImportMode>('merge')
  const [settings, setSettings] = useState(false)
  const [file, setFile] = useState<File>()
  const input = useRef<HTMLInputElement>(null)
  const format = (bytes: number) => new Intl.NumberFormat(language, {
    maximumFractionDigits: 1, style: 'unit', unit: bytes >= 1048576 ? 'megabyte' : 'kilobyte',
  }).format(bytes / (bytes >= 1048576 ? 1000000 : 1000))

  async function run(command: DataCommand | 'read') {
    if (busy) return
    setBusy(true)
    setFeedback(undefined)
    try {
      if (command === 'read') {
        if (!file) return
        if (file.size > MAX_BACKUP_BYTES) throw new Error('backup-too-large')
        command = { type: 'data:import', mode, confirmed: confirm === 'replace', settings, json: await file.text() }
      }
      const result = await chrome.runtime.sendMessage<DataCommand, DataReply>(command)
      if ('error' in result) throw new Error(result.error)
      setStats(result.stats)
      if (result.json) {
        download(result.json)
        setFeedback({ key: 'exported' })
      }
      if (command.type === 'data:clear') setFeedback({ key: 'cleared' })
      if (command.type === 'data:import') {
        setFeedback({ key: 'imported' })
        setFile(undefined)
        if (input.current) input.current.value = ''
        setMode('merge')
        setSettings(false)
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      const key = code === 'backup-too-large' ? 'large'
        : code === 'unsupported-backup-version' ? 'version'
        : code === 'invalid-backup' ? 'invalid' : 'failed'
      setFeedback({ key, error: true })
    } finally {
      setBusy(false)
      setConfirm(undefined)
    }
  }

  useEffect(() => { void run({ type: 'data:stats' }) }, [])

  return (
    <fieldset className="data-panel" disabled={busy} aria-busy={busy}>
      {feedback && <div className="feedback" role={feedback.error ? 'alert' : 'status'}>{t[feedback.key]}</div>}
      <section>
        <div className="section-title">
          <h2>{t.stats}</h2>
          <button onClick={() => run({ type: 'data:stats' })}>{t.refresh}</button>
        </div>
        <dl className="metrics">
          {(['words', 'phrases', 'queue'] as const).map((name, i) => (
            <div key={name}>
              <dt>{[t.wordCount, t.phraseCount, t.jobCount][i]}</dt>
              <dd data-testid={'stats-' + name}>{stats?.[name] ?? '—'}</dd>
            </div>
          ))}
        </dl>
        <div className="sizes">
          <span>{t.dictionary} <b>{stats ? format(stats.dictionaryBytes) : '—'}</b></span>
          <span>{t.cache} <b>{stats ? format(stats.cacheBytes) : '—'}</b></span>
        </div>
        <small>{t.estimate}</small>
      </section>
      <section>
        <h2>{t.backup}</h2>
        <p>{t.description}</p>
        <button className="primary" data-testid="export" onClick={() => run({ type: 'data:export' })}>{t.export}</button>
        <hr />
        <h2>{t.restore}</h2>
        <p>{t.importHelp}</p>
        <div className="backup-input actions">
          <button type="button" onClick={() => input.current?.click()}>{t.select}</button>
          <span>{file?.name}</span>
          <input ref={input} hidden data-testid="import-file" type="file" accept=".json,application/json"
            onChange={(e) => {
              setFile(e.target.files?.[0])
              setFeedback(undefined)
              setConfirm(undefined)
            }} />
        </div>
        {file && <>
          <label>{t.mode}
            <select data-testid="import-mode" value={mode} onChange={(e) => {
              setMode(e.target.value as ImportMode)
              setConfirm(undefined)
            }}>
              <option value="merge">{t.merge}</option>
              <option value="replace">{t.replace}</option>
            </select>
          </label>
          <small>{mode === 'merge' ? t.mergeHelp : t.replaceHelp}</small>
          <label>{t.importSettings}
            <input data-testid="import-settings" type="checkbox" checked={settings}
              onChange={(e) => setSettings(e.target.checked)} />
          </label>
          {confirm === 'replace' ? <>
            <p className="danger">{t.verify}</p>
            <div className="actions">
              <button onClick={() => setConfirm(undefined)}>{t.cancel}</button>
              <button className="danger" data-testid="confirm-replace" onClick={() => run('read')}>{t.approve}</button>
            </div>
          </> : <button data-testid="import" className="primary"
            onClick={() => mode === 'replace' ? setConfirm('replace') : run('read')}>{t.import}</button>}
        </>}
      </section>
      <section>
        <h2>{t.cleanup}</h2>
        <p>{t.cleanupHelp}</p>
        {confirm !== 'clear' ? <div className="actions">
          <button data-testid="clear-cache-only"
            onClick={() => run({ type: 'data:clear', selection: { cache: true }, confirmed: true })}>{t.cacheOnly}</button>
          <button data-testid="clear-data" className="danger" onClick={() => {
            setFeedback(undefined)
            setSelected(initial)
            setConfirm('clear')
          }}>{t.clear}</button>
        </div> : <>
          <p className="danger">{t.warning}</p>
          {(Object.keys(initial) as (keyof Categories)[]).map((name) => (
            <label key={name}>{t[name]}
              <input data-testid={'clear-' + name} type="checkbox" checked={selected[name]}
                onChange={(e) => setSelected({ ...selected, [name]: e.target.checked })} />
            </label>
          ))}
          <p>{t.queueHelp}</p>
          <div className="actions">
            <button data-testid="cancel-clear" onClick={() => setConfirm(undefined)}>{t.cancel}</button>
            <button data-testid="confirm-clear" className="danger"
              disabled={!Object.values(selected).some(Boolean)}
              onClick={() => run({ type: 'data:clear', selection: selected, confirmed: true })}>{t.erase}</button>
          </div>
        </>}
      </section>
    </fieldset>
  )
}
