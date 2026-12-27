import { create } from 'zustand'
import type { Settings } from '../library/settings'
import type { WordSource } from '../translation/model'

const ru = {
  extension: 'Расширение',
  interfaceLanguage: 'Язык интерфейса',
  browserLanguage: 'Как в браузере',
  enableSite: 'Включить Luma на kino.watch',
  disableSite: 'Выключить Luma на kino.watch',
  previousPhrase: 'Предыдущая фраза',
  nextPhrase: 'Следующая фраза',
  playback: 'Воспроизведение',
  pause: 'Умная пауза',
  off: 'Без паузы',
  now: 'При наведении',
  end: 'В конце строки',
  afterReplay: 'Пауза после повтора',
  resume: 'Задержка возобновления',
  ms: 'мс',
  choose: 'Выберите дорожку субтитров в плеере kino.watch.',
  enable: 'Включите «Расширение» вверху этого окна.',
  enableYouTube: 'Чтобы включить Luma, нажмите её значок слева от автовоспроизведения в плеере YouTube.',
  enableInPlayer:
    'Чтобы включить Luma, нажмите её значок в правой части панели плеера kino.watch, перед списком эпизодов или настройками.',
  empty: 'Нажмите звезду рядом с репликой, чтобы сохранить её здесь.',
  replay: 'Воспроизвести',
  error: 'Не удалось сохранить настройку.',
  savePhrase: 'Сохранить фразу',
  removePhrase: 'Убрать фразу из избранного',
  repeatPhrase: 'Повторить фразу',
  unavailable: 'Избранное недоступно',
  playbackFailed: 'Не удалось продолжить воспроизведение',
  loadedPart: 'По загруженной части',
}

const en: typeof ru = {
  extension: 'Extension',
  interfaceLanguage: 'Interface language',
  browserLanguage: 'Browser default',
  enableSite: 'Enable Luma on kino.watch',
  disableSite: 'Disable Luma on kino.watch',
  previousPhrase: 'Previous phrase',
  nextPhrase: 'Next phrase',
  playback: 'Playback',
  pause: 'Smart pause',
  off: 'Off',
  now: 'On hover',
  end: 'At end of line',
  afterReplay: 'Pause after replay',
  resume: 'Resume delay',
  ms: 'ms',
  choose: 'Select a subtitle track in the kino.watch player.',
  enable: 'Turn on the Extension switch at the top of this window.',
  enableYouTube: 'To enable Luma, click its icon to the left of Autoplay in the YouTube player.',
  enableInPlayer:
    'To enable Luma, click its icon on the right of the kino.watch toolbar, just before the episode list or settings.',
  empty: 'Click the star next to a subtitle line to save it here.',
  replay: 'Play',
  error: 'Could not save your setting.',
  savePhrase: 'Save phrase',
  removePhrase: 'Remove phrase from favorites',
  repeatPhrase: 'Replay phrase',
  unavailable: 'Favorites unavailable',
  playbackFailed: 'Could not resume playback',
  loadedPart: 'Based on loaded subtitles only',
}

// The popup and each content script have their own store. All React roots on
// the same page (including the native player's buttons) share one UI locale.
const browserLanguage = () => (chrome.i18n.getUILanguage().toLowerCase().startsWith('ru') ? 'ru' : 'en')
export const useUiLanguage = create<'ru' | 'en'>(browserLanguage)

export function setUiLanguage(value: Settings['uiLanguage']) {
  const resolved = value === 'ru' || value === 'en' ? value : browserLanguage()
  useUiLanguage.setState(resolved, true)
  return resolved
}

const youtubeLabels = {
  ru: {
    ...ru,
    enableSite: 'Включить Luma на YouTube',
    disableSite: 'Выключить Luma на YouTube',
    choose: 'Включите субтитры (CC) в плеере YouTube. Если фразы не появились, выберите другую дорожку.',
  },
  en: {
    ...en,
    enableSite: 'Enable Luma on YouTube',
    disableSite: 'Disable Luma on YouTube',
    choose: 'Turn on captions (CC) in the YouTube player. If the list stays empty, try another track.',
  },
}
const labels = globalThis.location?.hostname === 'www.youtube.com' ? youtubeLabels : { ru, en }
export const getLabels = () => labels[useUiLanguage.getState()]
export const useLabels = () => labels[useUiLanguage()]

const providersEn: Record<WordSource, string> = {
  inherit: 'Default',
  freedict: 'FreeDict',
  openRussian: 'OpenRussian',
  microsoft: 'Microsoft Dictionary',
  freeDictionary: 'FreeDictionaryAPI',
  chrome: 'Chrome Translator',
  mymemory: 'MyMemory',
  deepl: 'DeepL',
  google: 'Google Translate',
  yandex: 'Yandex Translate',
}
const providersRu = { ...providersEn, inherit: 'По умолчанию', yandex: 'Яндекс Переводчик' }
export const useProviderNames = () => (useUiLanguage() === 'ru' ? providersRu : providersEn)

const translationRu = {
  title: 'Перевод',
  chromeHint: 'Chrome переводит на устройстве. При первом переводе он может загрузить языковой пакет.',
  myMemoryHint:
    'MyMemory переводит только фразы, до 5 000 символов в сутки. Для слов вместо него используется Chrome Translator.',
  translator: 'Переводчик',
  words: 'Для слов',
  region: 'Регион Azure',
  azureHint:
    'Нужен ключ Azure Translator. Для глобального ресурса оставьте регион пустым. Возможна оплата.',
  offlineHint: 'Офлайн-словарь в составе Luma.',
  defaultWordsHint: 'OpenRussian → FreeDict → основной переводчик → Chrome Translator.',
  missHint: 'Если слова нет, Luma попробует основной переводчик, затем Chrome Translator.',
  freeHint:
    'Словарь получает только слово. Показывает переводы на русский или английские толкования для русских слов.',
  fallback: 'При ошибке перейти на резервный',
  fallbackTranslator: 'Резервный',
  dual: 'Двойные субтитры',
  quick: 'Перевод при наведении',
  delay: 'Задержка подсказки',
  apiKey: 'API-ключ',
  enterKey: 'Введите ключ',
  replaceKey: 'Новый ключ',
  noPrimary: 'Для выбранного переводчика нет ключа. Добавьте ключ или выберите другой сервис.',
  saved: 'Ключ сохранён',
  edit: 'Изменить ключ',
  cancel: 'Отменить',
  remove: 'Удалить ключ',
  confirmRemove: 'Удалить из Luma ключ для {provider}? Остальные ключи и избранное сохранятся.',
  billing: 'Google Cloud требует биллинг. Сверх общей бесплатной квоты возможны списания.',
  yandexBilling: 'Yandex Cloud может взимать плату за перевод.',
  yandexKey: 'Вставьте секрет API-ключа целиком. Сервисному аккаунту нужна роль ai.translate.user.',
  testYandex: 'Проверить Яндекс',
  testHint: 'Проверка сохранённого ключа отправит слово hello в Яндекс. Возможна оплата.',
  testSuccess: 'Яндекс принял сохранённый ключ.',
  denied: 'Яндекс отклонил запрос. Проверьте полный секрет API-ключа и роль ai.translate.user.',
  rate: 'Слишком много запросов. Повторите проверку позже.',
  quota: 'Квота Яндекс Переводчика исчерпана.',
  offline: 'Не удалось связаться с Яндексом. Проверьте подключение к сети.',
  testFailed: 'Не удалось проверить сохранённый ключ. Повторите попытку позже.',
  save: 'Сохранить ключ',
  clear: 'Очистить кеш переводов',
  cleared: 'Кеш переводов очищен.',
  missing: 'Введите API-ключ.',
  storage: 'Не удалось получить доступ к хранилищу. Попробуйте ещё раз.',
}

const translationEn: typeof translationRu = {
  title: 'Translation',
  chromeHint: 'Chrome translates on your device and may download a language pack on first use.',
  myMemoryHint:
    'MyMemory translates up to 5,000 characters of subtitle lines per day. Chrome Translator takes its place for words.',
  translator: 'Translator',
  words: 'Words',
  region: 'Azure region',
  azureHint:
    'Requires an Azure Translator key. Leave the region blank for global resources. Charges may apply.',
  offlineHint: 'Offline dictionary included in Luma.',
  defaultWordsHint: 'OpenRussian → FreeDict → primary translator → Chrome Translator.',
  missHint: 'If no entry is found, Luma tries the primary translator, then Chrome Translator.',
  freeHint: 'Only the word is sent. Shows Russian translations or English meanings for Russian words.',
  fallback: 'Use fallback on error',
  fallbackTranslator: 'Fallback',
  dual: 'Dual subtitles',
  quick: 'Translate on hover',
  delay: 'Tooltip delay',
  apiKey: 'API key',
  enterKey: 'Enter key',
  replaceKey: 'New key',
  noPrimary: 'No key for the selected translator. Add its key or choose another service.',
  saved: 'Key saved',
  edit: 'Edit key',
  cancel: 'Cancel',
  remove: 'Delete key',
  confirmRemove: 'Delete the {provider} key from Luma? Your other keys and favorites will be kept.',
  billing: 'Google Cloud requires billing. Usage beyond the shared free quota may incur charges.',
  yandexBilling: 'Yandex Cloud may charge for translation.',
  yandexKey: 'Paste the full API key secret. The service account needs the ai.translate.user role.',
  testYandex: 'Test Yandex',
  testHint: 'Testing the saved key sends the word hello to Yandex. Charges may apply.',
  testSuccess: 'Yandex accepted the saved key.',
  denied: 'Yandex denied access. Check the full API key secret and the ai.translate.user role.',
  rate: 'Too many requests. Try again later.',
  quota: 'The Yandex Translate quota is exhausted.',
  offline: 'Could not reach Yandex. Check your internet connection.',
  testFailed: 'Could not test the saved key. Try again later.',
  save: 'Save key',
  clear: 'Clear translation cache',
  cleared: 'Translation cache cleared.',
  missing: 'Enter an API key.',
  storage: 'Could not access storage. Please try again.',
}

export const useTranslationLabels = () => (useUiLanguage() === 'ru' ? translationRu : translationEn)
