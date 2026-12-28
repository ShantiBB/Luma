import { useLabels, useProviderNames, useUiLanguage } from '../locales'
import type { Notice } from '../session/notifications'
import { usePanelText } from './sidebar/labels'

const ru = {
  backup: 'Включён резервный переводчик {provider}.',
  quotaBackup: 'Квота основного переводчика исчерпана. Переводит {provider}.',
  restored: 'Основной переводчик {provider} снова доступен.',
  invalidKey: 'Сервис отклонил запрос. Проверьте ключ и доступ к API в настройках Luma.',
  translationFailed: 'Перевод недоступен. Попробуйте позже или выберите другой сервис.',
  offline: 'Нет связи с переводчиком. Доступны только сохранённые переводы.',
  subtitlesFailed: 'Не удалось загрузить часть субтитров.',
  noRussianVoice: 'Установите русский голос в настройках синтеза речи вашей системы.',
  noEnglishVoice: 'Установите английский голос в настройках синтеза речи вашей системы.',
  speechFailed: 'Не удалось воспроизвести речь. Проверьте голос в настройках системы.',
  saveFailed: 'Не удалось сохранить изменения в избранном.',
  space: 'В локальном хранилище не хватает места. Освободите место в настройках Luma.',
}
const en: typeof ru = {
  backup: 'Switched to the backup translator, {provider}.',
  quotaBackup: 'Primary quota reached. Using {provider} for translations.',
  restored: 'Your primary translator, {provider}, is available again.',
  invalidKey: 'Request denied. Check your API key and permissions in Luma settings.',
  translationFailed: 'Translation unavailable. Try again later or choose another service.',
  offline: 'No connection to the translator. Only cached translations are available.',
  subtitlesFailed: 'Some subtitles could not be loaded.',
  noRussianVoice: 'Install a Russian voice in your system’s speech settings.',
  noEnglishVoice: 'Install an English voice in your system’s speech settings.',
  speechFailed: 'Could not play speech. Check your system’s voice settings.',
  saveFailed: 'Could not save your changes to favorites.',
  space: 'Local storage is full. Free up space in Luma settings.',
}

export function Notifications({ items }: { items: Notice[] }) {
  const names = useProviderNames()
  const labels = useLabels()
  const panel = usePanelText()
  const messages = {
    ...(useUiLanguage() === 'ru' ? ru : en),
    unavailable: labels.unavailable,
    playbackFailed: labels.playbackFailed,
    copied: panel.copied,
    failed: panel.failed,
  }
  if (!items.length) return null
  return (
    <div className="luma-notifications">
      {items.map(({ code, provider, critical }) => (
        <div key={code} role={critical ? 'alert' : 'status'} data-notice={code}>
          {messages[code].replace('{provider}', provider ? names[provider] : '')}
        </div>
      ))}
    </div>
  )
}
