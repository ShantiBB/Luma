const root = document.getElementById('luma')
const $ = (q) => root.querySelector(q),
  all = (q) => [...root.querySelectorAll(q)],
  act = (id) => $(`[data-act="${id}"]`)
const card = $('.dictionary'),
  stage = $('.stage'),
  side = $('.side'),
  list = $('.scroller'),
  nav = $('.tabs'),
  sub = $('.subnav'),
  cap = $('.caption'),
  tip = $('.tooltip'),
  menu = $('.menu'),
  line = $('.timeline')
const icon = (name, size = 18, fill = false) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
const btn = (a, html, title, cl = 'icon', attrs = '') =>
  `<button data-act="${a}" class="${cl}" title="${title}" aria-label="${title}" ${attrs}>${html}</button>`
const defaults = {
  theme: 'dark',
  langs: 'both',
  font: 'LumaInter',
  size: 32,
  second: 24,
  heavy: 600,
  main: '#ffffff',
  translation: '#e0e0e4',
  learn: '#ffa726',
  known: '#66d98b',
  bg: '#000000',
  opacity: 60,
  radius: 6,
  gap: 6,
  offset: 10,
  lock: true,
  shadow: true,
  shape: 'lines',
  auto: true,
  quick: true,
  delay: 300,
  pause: 'end',
  resume: 300,
  repeat: true,
}
let prefs = { ...defaults },
  tab = 'lines',
  prevTab = 'lines',
  group = 'words',
  filter = '',
  sort = 'freq',
  follow = true,
  shown = true,
  withTranslation = false
let every = false,
  protectedCue = -1
const openRows = new Set(),
  fav = new Map(),
  stars = new Set([3, 10, 19]),
  groups = new Map()
const tokens = /[a-z]+(?:['’][a-z]+)*/gi
const lemma = (w) => lex[w]?.[3] || w
const tone = (w) => fav.get(lemma(w))?.status || ''
const normalize = (i) =>
  cues[i][0]
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\p{P}+$/u, '')
const hasExample = (entry, i) => [...entry.ids].some((n) => normalize(n) === normalize(i))
for (const [i, [en]] of cues.entries()) {
  for (const w of en.toLowerCase().match(tokens)) {
    const k = lemma(w)
    if (!groups.has(k)) groups.set(k, { key: k, word: w, forms: {}, ids: new Set(), count: 0 })
    const g = groups.get(k)
    g.forms[w] = (g.forms[w] || 0) + 1
    g.ids.add(i)
    g.count++
  }
}
for (const [status, words] of [
  ['learn', ['wonder', 'lighthouse', 'hate', 'island', 'miss', 'path']],
  ['known', ['horizon', 'sea', 'view', 'picture', 'time', 'winter', 'say']],
]) {
  for (const word of words)
    fav.set(word, { status, ids: new Set([groups.get(word).ids.values().next().value]) })
}
// These words illustrate entries from a different video.
for (const [k, ru, status] of [
  ['harbour', 'гавань', 'known'],
  ['sail', 'плыть под парусом', 'learn'],
]) {
  lex[k] = [ru]
  fav.set(k, { status, ids: new Set() })
}
let at = 7,
  sec = 37,
  playing = false,
  rate = 1,
  once = false,
  hover = false,
  held = false,
  ignore = false,
  sel,
  anchor,
  last,
  tipTimer,
  toastTimer,
  releaseTimer,
  clickTimer
const d = 5,
  end = cues.length * d
const enText = (i, k = '') =>
  cues[i][0].replace(tokens, (s) => {
    const w = s.toLowerCase()
    return `<button type="button" class="word ${tone(w)} ${k === lemma(w) ? 'bright' : ''}" data-i="${i}" data-w="${w}">${s}</button>`
  })
const sample = (i, k) =>
  `<div class="example">${cues[i][0].replace(tokens, (s) => (lemma(s.toLowerCase()) === k ? `<em>${s}</em>` : s))}<div>${cues[i][1]}</div></div>`
const starIcon = (i) => icon('Star', 18, stars.has(i))
const starLabel = (i) => (stars.has(i) ? 'Убрать фразу из избранного' : 'Сохранить фразу')
const starButton = (i) =>
  btn('sStar', starIcon(i), starLabel(i), 'icon cstar ' + (stars.has(i) ? 'starred' : ''), `data-id="${i}"`)
const langs = { en: 'Английские', both: 'Двойные субтитры', ru: 'Русские' }
function note(msg) {
  const n = $('.notice')
  n.textContent = msg
  n.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (n.hidden = true), 4000)
}
function top() {
  act('langs').innerHTML =
    icon('Languages', 17) + { both: 'EN + RU', ru: 'RU', en: 'EN' }[prefs.langs] + icon('ChevronDown', 14)
  act('theme').innerHTML = icon(root.dataset.theme === 'dark' ? 'Sun' : 'Moon', 19)
  act('prefs').innerHTML = icon('Settings', 19)
  act('prefs').classList.toggle('on', tab === 'prefs' && !side.hidden)
  act('cc').innerHTML = icon(shown ? 'Captions' : 'CaptionsOff', 23)
  act('cc').classList.toggle('marked', shown)
  act('panel').innerHTML = icon('PanelRight', 21)
  act('panel').classList.toggle('marked', !side.hidden)
  act('full').innerHTML = icon(document.fullscreenElement ? 'Minimize' : 'Maximize', 20)
  act('return').innerHTML = icon('CornerDownLeft', 15) + 'К текущей фразе'
  act('replay').innerHTML = icon('Play', 16, true)
  act('drag').hidden = prefs.lock
  for (const a of ['back', 'next'])
    act(a).innerHTML = icon(a === 'back' ? 'RotateCcw' : 'RotateCw', 22) + '<span class="ten">10</span>'
}
function style() {
  const p = prefs
  root.dataset.theme =
    p.theme === 'system'
      ? matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : p.theme
  const factor = p.auto ? 'em' : 'px'
  const vars = {
    orig: (p.auto ? p.size / 32 : p.size) + factor,
    trans: (p.auto ? p.second / 32 : p.second) + factor,
    bg:
      p.bg +
      Math.round(p.opacity * 2.55)
        .toString(16)
        .padStart(2, '0'),
    rad: p.radius + 'px',
    pos: p.offset + '%',
    gap: p.gap + 'px',
    origColor: p.main,
    transColor: p.translation,
    learn: p.learn,
    known: p.known,
  }
  for (const [k, v] of Object.entries(vars)) stage.style.setProperty('--' + k, v)
  cap.style.fontFamily = p.font
  cap.style.fontWeight = p.heavy
  cap.className =
    'caption ' + (p.shadow ? 'shaded ' : '') + { block: 'blockbg', none: 'nobg', lines: '' }[p.shape]
  top()
}
function drawCap() {
  const en = prefs.langs !== 'ru',
    ru = prefs.langs !== 'en' || withTranslation
  $('.subtitles').hidden = !shown
  cap.innerHTML =
    (en ? `<div class="line"><span class="bg">${enText(at)}</span></div>` : '') +
    (ru ? `<div class="line ru"><span class="bg">${cues[at][1]}</span></div>` : '') +
    (prefs.langs === 'en'
      ? btn('translate', icon('Languages', 15) + (ru ? 'Скрыть' : 'Перевод'), 'Перевод фразы', 'translate')
      : '')
  act('star').innerHTML = starIcon(at)
  act('star').classList.toggle('starred', stars.has(at))
  act('star').title = starLabel(at)
  act('star').setAttribute('aria-label', starLabel(at))
}
function row(i, k = '', full = false) {
  return `<div class="cue ${i === at ? 'active' : ''}" data-cue="${i}">
    ${btn('goto', icon('Play', 13, true), 'Смотреть с этой фразы', 'icon start', `data-id="${i}"`)}
    <div class="copy" data-copy="${i}">
    ${prefs.langs !== 'ru' || full ? `<div class="en">${enText(i, k)}</div>` : ''}
    ${prefs.langs !== 'en' || full ? `<div class="${prefs.langs === 'ru' && !full ? 'en' : 'ru'}">${cues[i][1]}</div>` : ''}
    </div>${starButton(i)}</div>`
}
function wordRow(g, index, saved = false) {
  const { key: k, forms, count, word, ids } = g,
    open = openRows.has(k),
    entry = fav.get(k),
    status = entry?.status || ''
  const text = lex[k] || lex[word]
  const head = saved ? `<span class="dot ${status}"></span>` : `<span class="num">${index + 1}</span>`
  const details = saved ? `<small>${text[0]}</small>` : ''
  const examples = saved && !every ? entry.ids : ids
  const expandedText = open ? [...examples].map((i) => row(i, k, saved)).join('') : ''
  const tag = saved ? '' : `<span class="badge">${count}×</span>`
  return `<div class="item"><div class="flex">
      <button class="rowBtn" data-act="expand" data-key="${k}" aria-expanded="${open}">${head}<span class="full"><span class="${ids.size ? status : 'absent'}">${k === 'i' ? 'I' : k}</span>${details}</span>${tag}${icon(open ? 'ChevronUp' : 'ChevronDown', 15)}</button>
      ${ids.size ? btn('book', icon('BookOpen', 17), 'Словарная карточка', 'icon', `data-key="${k}"`) : ''}
    </div>${
      open
        ? `${
            !saved
              ? `<div class="forms">${Object.entries(forms)
                  .map(([v, n]) => v + ' ' + n + '×')
                  .join(' · ')}</div>`
              : ''
          }
      ${expandedText}
      ${saved ? `<div class="flex">${btn('change', status === 'learn' ? 'Отметить изученным' : 'Вернуть на повторение', 'Сменить статус', 'secondary', `data-key="${k}"`)}${btn('remove', icon('Trash2', 16), 'Удалить слово', 'icon', `data-key="${k}"`)}</div>` : ''}`
        : ''
    }</div>`
}
const tabs = { lines: 'Субтитры', words: 'Слова', saved: 'Избранное' }
function syncList(center = false) {
  const current = list.querySelector(`[data-cue="${at}"]`)
  if (tab === 'lines' && follow && current && center)
    list.scrollTop = current.offsetTop - list.offsetTop - list.clientHeight * 0.33
  act('return').hidden = tab !== 'lines' || follow
}
const counts = (s) => [...fav.values()].filter((x) => x.status === s).length
const statusButtons = () =>
  ['learn', 'known']
    .map(
      (s, i) =>
        `<button class="${tab === 'saved' && filter === s ? 'on' : ''}" data-act="filter" data-key="${s}"><span class="dot ${s}"></span>${i ? 'Изучено' : 'Изучаю'} <b>${counts(s)}</b></button>`,
    )
    .join('')
function sidebar(keep = false) {
  const old = list.scrollTop,
    settings = tab === 'prefs'
  nav.innerHTML = settings
    ? btn('leave', icon('ArrowLeft'), 'Назад') + '<b>Настройки</b>'
    : Object.entries(tabs)
        .map(
          ([k, label]) =>
            `<button data-act="tab" data-key="${k}" class="tab ${tab === k ? 'active' : ''}" aria-pressed="${tab === k}">${label}</button>`,
        )
        .join('')
  nav.innerHTML += btn('hide', icon('X', 19), 'Закрыть панель')
  $('.legend').innerHTML = statusButtons()
  $('.legend').hidden = settings
  sub.innerHTML = ''
  if (tab === 'lines') list.innerHTML = cues.map((_, i) => row(i)).join('')
  if (tab === 'words') {
    sub.innerHTML = `${icon('ArrowUpDown', 16)} <select aria-label="Сортировка слов" data-sort><option value="freq">По частоте в видео</option><option value="english">По частоте в английском · демо</option></select>`
    $('[data-sort]').value = sort
    const sorted = [...groups.values()].sort(
      (a, b) =>
        (sort === 'freq'
          ? b.count - a.count
          : demoFrequency.indexOf(a.key) - demoFrequency.indexOf(b.key)) || a.key.localeCompare(b.key),
    )
    list.innerHTML = sorted.map((g, i) => wordRow(g, i)).join('')
  }
  if (tab === 'saved') {
    const words = [...fav].filter(([, v]) => every || v.ids.size)
    sub.innerHTML = `<div class="seg">${['words', 'stars'].map((id, i) => btn('group', `${i ? 'Фразы' : 'Слова'} (${i ? stars.size : words.length})`, i ? 'Фразы' : 'Слова', group === id ? 'picked' : '', `data-key="${id}"`)).join('')}</div>`
    if (group === 'words')
      sub.innerHTML += `<div class="all-filter"><label class="every"><input type="checkbox" data-every ${every ? 'checked' : ''}>Все слова</label>${filter ? btn('unfilter', (filter === 'learn' ? 'Изучаю' : 'Изучено') + icon('X', 14), 'Снять фильтр', 'filter on ' + filter) : ''}</div>`
    const rank = ([k, v]) => (!groups.has(k) ? 2 : v.status === 'learn' ? 0 : 1)
    const sorted = words
      .filter(([, v]) => !filter || v.status === filter)
      .sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]))
    list.innerHTML =
      (group === 'stars'
        ? [...stars]
            .sort((a, b) => a - b)
            .map((i) => row(i, '', true))
            .join('')
        : sorted.map(([k], i) => wordRow(groups.get(k) || { key: k, ids: new Set() }, i, true)).join('')) ||
      '<div class="empty">Здесь пока нет записей</div>'
  }
  if (settings) drawSettings()
  list.scrollTop = keep ? old : 0
  syncList(!keep)
  top()
}
function drawSettings() {
  const f = (k, label, opt) => {
    const v = prefs[k]
    let control
    if (Array.isArray(opt)) {
      return `<div class="pref sliding"><label for="l-${k}">${label}</label><output id="v-${k}">${v}${opt[2]}</output><input id="l-${k}" data-opt="${k}" type="range" min="${opt[0]}" max="${opt[1]}" step="${opt[3] || 1}" value="${v}" ${k === 'offset' && prefs.lock ? 'disabled' : ''}></div>`
    }
    if (opt)
      control = `<select data-opt="${k}">${Object.entries(opt)
        .map(
          ([key, title]) =>
            `<option value="${key}" ${String(v) === key ? 'selected' : ''}>${title}</option>`,
        )
        .join('')}</select>`
    else if (typeof v === 'boolean')
      control = `<input data-opt="${k}" type="checkbox" ${v ? 'checked' : ''}>`
    else control = `<input data-opt="${k}" type="color" value="${v}">`
    return `<label class="pref">${label}${control}</label>`
  }
  list.innerHTML =
    '<div class="prefs"><h4>Просмотр</h4>' +
    f('theme', 'Тема', { dark: 'Тёмная', light: 'Светлая', system: 'Системная' }) +
    f('langs', 'Субтитры', langs) +
    f('pause', 'Умная пауза', { off: 'Без паузы', now: 'Моментальная', end: 'В конце строки' }) +
    f('resume', 'Возобновить через', [0, 1500, ' мс', 50]) +
    f('repeat', 'Пауза после повтора') +
    f('quick', 'Быстрый перевод') +
    f('delay', 'Задержка перевода', [0, 1500, ' мс', 50]) +
    '<h4>Оформление</h4>' +
    f('font', 'Шрифт', { LumaInter: 'Inter', Arial: 'Arial', Georgia: 'Georgia' }) +
    f('auto', 'Автомасштабирование') +
    f('size', 'Оригинал', [16, 48, ' px']) +
    f('second', 'Перевод', [14, 36, ' px']) +
    f('heavy', 'Начертание', { 450: 'Обычное', 600: 'Полужирное', 740: 'Жирное' }) +
    f('main', 'Цвет оригинала') +
    f('translation', 'Цвет перевода') +
    f('learn', 'Изучаю') +
    f('known', 'Изучено') +
    f('shape', 'Подложка', { lines: 'По строкам', block: 'Единый фон', none: 'Без фона' }) +
    f('bg', 'Цвет фона') +
    f('opacity', 'Непрозрачность', [0, 100, '%']) +
    f('radius', 'Скругление', [0, 16, ' px']) +
    f('gap', 'Между строками', [0, 22, ' px']) +
    f('shadow', 'Тень текста') +
    f('lock', 'Зафиксировать положение') +
    f('offset', 'Отступ снизу', [0, 70, '%']) +
    btn('reset', 'Сбросить оформление', 'Сбросить оформление', 'soft') +
    '</div>'
}
function place(el, ref) {
  const box = root.getBoundingClientRect(),
    r = ref.getBoundingClientRect(),
    cx = r.left + r.width / 2 - box.left,
    y = r.top - box.top
  const align = el === card && stage.contains(ref) && stage.clientWidth < 850 ? 0.32 : 0.5
  const left = Math.max(9, Math.min(cx - el.offsetWidth * align, box.width - el.offsetWidth - 9))
  const above = y - el.offsetHeight - 16,
    below = above < 4 && y + r.height + el.offsetHeight + 12 < box.height
  el.style.left = left + 'px'
  el.style.top = Math.max(4, below ? y + r.height + 12 : above) + 'px'
  el.classList.toggle('below', below)
  el.style.setProperty('--pointer', Math.max(14, Math.min(cx - left, el.offsetWidth - 14)) + 'px')
}
function clearTip() {
  clearTimeout(tipTimer)
  tip.hidden = true
}
function closeCard() {
  clearTip()
  card.hidden = true
  anchor?.classList.remove('chosen')
  sel = null
  anchor = null
  release()
}
function lookup(ref, w, i) {
  if (ref === anchor) {
    closeCard()
    return
  }
  clearTip()
  anchor?.classList.remove('chosen')
  anchor = ref
  ref.classList.add('chosen')
  const k = lemma(w),
    entry = fav.get(k),
    [ru, ipa, pos] = lex[w]
  sel = { k, i, w }
  if (held) clearTimeout(releaseTimer)
  let bottom = entry
    ? btn(
        'change',
        icon('Check', 16) + (entry.status === 'learn' ? 'Отметить изученным' : 'Вернуть на повторение'),
        'Изменить статус',
        'secondary',
        `data-key="${k}"`,
      )
    : btn('add', icon('Star', 17) + 'Добавить в избранное', 'Добавить в избранное', 'primary')
  if (entry)
    bottom += hasExample(entry, i)
      ? `<div class="saved-example">${icon('Check', 14)}Пример сохранён</div>`
      : btn('example', icon('Plus', 15) + 'Сохранить пример', 'Сохранить пример', 'secondary')
  card.innerHTML =
    btn('dismiss', icon('X', 17), 'Закрыть словарь', 'icon dismiss') +
    `<div class="flex"><strong class="${entry?.status || ''}">${w}</strong><span class="phon">/${ipa}/</span></div><div class="definition"><span class="pos">${pos}</span>${ru}</div>${sample(i, k)}${bottom}`
  card.hidden = false
  place(card, ref)
}
function syncStatus() {
  all('[data-w]').forEach((x) => {
    x.classList.toggle('learn', tone(x.dataset.w) === 'learn')
    x.classList.toggle('known', tone(x.dataset.w) === 'known')
  })
  if (tab === 'saved') sidebar(true)
  else {
    $('.legend').innerHTML = statusButtons()
    all('.rowBtn').forEach(
      (b) => (b.querySelector('.full span').className = fav.get(b.dataset.key)?.status || ''),
    )
  }
}
function toggleStar(i) {
  if (stars.has(i)) stars.delete(i)
  else stars.add(i)
  for (const b of [...all(`.cstar[data-id="${i}"]`), ...(i === at ? [act('star')] : [])]) {
    b.classList.toggle('starred', stars.has(i))
    b.title = starLabel(i)
    b.setAttribute('aria-label', b.title)
    b.innerHTML = starIcon(i)
  }
  if (tab === 'saved') sidebar(true)
  note(stars.has(i) ? 'Фраза сохранена' : 'Фраза удалена из избранного')
}
function clock(t) {
  return [Math.floor(t / 60), Math.floor(t % 60)].map((n) => String(n).padStart(2, '0')).join(':')
}
function timeUI() {
  line.value = sec
  line.style.setProperty('--played', (sec / end) * 100 + '%')
  $('.current').textContent = clock(sec)
  $('.duration').textContent = '/ ' + clock(end)
}
function go(t) {
  sec = Math.max(0, Math.min(t, end))
  const n = Math.min(cues.length - 1, Math.floor(sec / d))
  if (n !== at) {
    if (anchor && stage.contains(anchor)) closeCard()
    at = n
    withTranslation = false
    drawCap()
    all('.cue').forEach((e) => e.classList.toggle('active', Number(e.dataset.cue) === at))
    syncList(true)
  }
  timeUI()
}
function play(flag) {
  playing = flag
  last = performance.now()
  act('play').innerHTML = icon(flag ? 'Pause' : 'Play', 23, true)
  act('play').title = flag ? 'Пауза' : 'Воспроизвести диалог'
  act('play').setAttribute('aria-label', act('play').title)
}
function manual() {
  held = false
  once = false
  protectedCue = -1
  ignore = hover
  clearTimeout(releaseTimer)
  closeCard()
}
function release() {
  if (!held || hover || !card.hidden) return
  clearTimeout(releaseTimer)
  releaseTimer = setTimeout(() => {
    if (held && !hover && card.hidden) {
      held = false
      play(true)
    }
  }, prefs.resume)
}
function tick(t) {
  if (playing) {
    const target = sec + ((t - last) * rate) / 1000
    last = t
    const pauseAtEnd =
      protectedCue !== at &&
      !ignore &&
      (hover || (anchor && stage.contains(anchor))) &&
      prefs.pause === 'end'
    if (target >= (at + 1) * d && (once || pauseAtEnd)) {
      go((at + 1) * d - 0.02)
      held = !once
      once = false
      play(false)
    } else {
      go(target)
      if (sec >= end) play(false)
    }
  }
  requestAnimationFrame(tick)
}
$('.subtitles').addEventListener('pointerenter', () => {
  hover = true
  clearTimeout(releaseTimer)
  if (playing && protectedCue === at) ignore = true
  if (playing && !once && !ignore && protectedCue !== at && prefs.pause === 'now') {
    held = true
    play(false)
  }
})
$('.subtitles').addEventListener('pointerleave', () => {
  hover = false
  ignore = false
  release()
})
root.addEventListener('pointerover', (e) => {
  const w = e.target.closest('.word')
  if (w && prefs.quick && card.hidden) {
    clearTip()
    tipTimer = setTimeout(() => {
      if (w.isConnected && card.hidden && w.matches(':hover')) {
        tip.textContent = lex[w.dataset.w][0]
        tip.hidden = false
        place(tip, w)
      }
    }, prefs.delay)
  }
})
root.addEventListener('pointerout', (e) => {
  if (e.target.closest('.word')) clearTip()
})
function panel(which) {
  closeCard()
  if (tab !== 'prefs') prevTab = tab
  if (which === 'saved' && tab !== 'saved') filter = ''
  tab = which
  side.hidden = false
  sidebar()
  style()
}
function hide() {
  closeCard()
  side.hidden = true
  if (tab === 'prefs') {
    tab = prevTab
    sidebar()
  }
  top()
}
function update(key, value) {
  prefs[key] = value
  if (key === 'langs') {
    withTranslation = false
    shown = true
    drawCap()
    if (tab !== 'prefs') sidebar()
  }
  style()
}
function copyCue(index) {
  clearTimeout(clickTimer)
  closeCard()
  if (!navigator.clipboard) return note('Браузер ограничил доступ к буферу обмена')
  navigator.clipboard
    .writeText(cues[index][0])
    .then(() => note('Фраза скопирована'))
    .catch(() => note('Не удалось скопировать фразу'))
}
list.addEventListener('dblclick', (e) => {
  const el = e.target.closest('[data-copy]')
  if (el) copyCue(+el.dataset.copy)
})
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button'),
    a = b?.dataset.act,
    k = b?.dataset.key,
    i = Number(b?.dataset.id),
    w = e.target.closest('.word')
  if (a !== 'langs') {
    menu.hidden = true
    act('langs').setAttribute('aria-expanded', 'false')
  }
  clearTimeout(clickTimer)
  if (w) {
    const open = () => lookup(w, w.dataset.w, +w.dataset.i)
    if (list.contains(w) && e.detail) {
      if (e.detail === 1) clickTimer = setTimeout(open, 240)
    } else open()
    return
  }
  if (!card.contains(e.target) && a !== 'book') closeCard()
  if (!a) return
  if (a === 'dismiss') closeCard()
  if (a === 'theme') {
    update('theme', root.dataset.theme === 'dark' ? 'light' : 'dark')
    if (tab === 'prefs') sidebar(true)
  }
  if (a === 'langs') {
    menu.hidden = !menu.hidden
    act('langs').setAttribute('aria-expanded', !menu.hidden)
    menu.innerHTML = Object.entries(langs)
      .map(([id, title]) =>
        btn(
          'language',
          title + (id === prefs.langs ? icon('Check', 16) : ''),
          title,
          id === prefs.langs ? 'selected' : '',
          `data-key="${id}"`,
        ),
      )
      .join('')
  }
  if (a === 'language') {
    update('langs', k)
    if (tab === 'prefs') sidebar(true)
  }
  if (a === 'tab' || a === 'leave') panel(k || prevTab)
  if (a === 'prefs') panel(tab === 'prefs' ? prevTab : 'prefs')
  if (a === 'hide') hide()
  if (a === 'panel') {
    if (side.hidden) {
      side.hidden = false
      syncList(true)
      top()
    } else hide()
  }
  if (a === 'goto' || a === 'replay') {
    manual()
    once = a === 'replay' && prefs.repeat
    go((a === 'goto' ? i : at) * d)
    protectedCue = at
    play(true)
  }
  if (a === 'play') {
    manual()
    if (sec >= end) go(0)
    play(!playing)
  }
  if (a === 'back' || a === 'next') {
    manual()
    go(sec + (a === 'back' ? -10 : 10))
  }
  if (a === 'rate') {
    rate = { 1: 1.25, 1.25: 1.5, 1.5: 2, 2: 0.75, 0.75: 1 }[rate]
    b.textContent = rate + '×'
  }
  if (a === 'cc') {
    shown = !shown
    drawCap()
    top()
  }
  if (a === 'translate') {
    withTranslation = !withTranslation
    drawCap()
  }
  if (a === 'full') {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await root.requestFullscreen()
    } catch {
      note('Полный экран доступен в отдельном окне Chrome')
    }
    top()
  }
  if (a === 'return') {
    follow = true
    syncList(true)
  }
  if (a === 'star' || a === 'sStar') toggleStar(a === 'star' ? at : i)
  if (a === 'group') {
    group = k
    filter = ''
    sidebar()
  }
  if (a === 'filter') {
    filter = tab === 'saved' && filter === k ? '' : k
    every = true
    group = 'words'
    tab = 'saved'
    sidebar()
  }
  if (a === 'unfilter') {
    filter = ''
    sidebar()
  }
  if (a === 'expand') {
    if (openRows.has(k)) openRows.delete(k)
    else openRows.add(k)
    sidebar(true)
    all('.rowBtn')
      .find((el) => el.dataset.key === k)
      ?.focus({ preventScroll: true })
  }
  if (a === 'book') {
    const g = groups.get(k)
    lookup(b, g.word, g.ids.values().next().value)
  }
  if (a === 'add' || a === 'example') {
    const { k, i } = sel
    if (!fav.has(k)) fav.set(k, { status: 'learn', ids: new Set() })
    if (!hasExample(fav.get(k), i)) fav.get(k).ids.add(i)
    closeCard()
    syncStatus()
    note(a === 'add' ? 'Слово добавлено в избранное' : 'Пример сохранён')
  }
  if (a === 'change') {
    const current = fav.get(k)
    current.status = current.status === 'learn' ? 'known' : 'learn'
    closeCard()
    syncStatus()
    note(current.status === 'known' ? 'Слово изучено' : 'Слово возвращено на повторение')
  }
  if (a === 'remove') {
    b.parentElement.outerHTML = `<div class="confirm">Удалить «${k}» и все примеры (${fav.get(k).ids.size})?<div>${btn('cancel', 'Отмена', 'Отменить', 'soft')}${btn('confirm', 'Удалить', 'Удалить слово', 'danger', `data-key="${k}"`)}</div></div>`
  }
  if (a === 'cancel') sidebar(true)
  if (a === 'confirm') {
    fav.delete(k)
    syncStatus()
    note('Слово удалено')
  }
  if (a === 'reset') {
    const { theme, langs, pause, resume, repeat, quick, delay } = prefs
    Object.assign(prefs, defaults, { theme, langs, pause, resume, repeat, quick, delay })
    drawCap()
    style()
    sidebar(true)
    note('Оформление сброшено')
  }
})
root.addEventListener('input', (e) => {
  const el = e.target,
    key = el.dataset.opt
  if (el === line) {
    manual()
    go(+line.value)
  }
  if (el.hasAttribute('data-sort')) {
    sort = el.value
    sidebar()
  }
  if (el.hasAttribute('data-every')) {
    every = el.checked
    filter = ''
    sidebar()
  }
  if (!key) return
  const val =
    el.type === 'checkbox' ? el.checked : typeof prefs[key] === 'number' ? Number(el.value) : el.value
  update(key, val)
  if (key === 'lock') $('[data-opt=offset]').disabled = val
  if (el.type === 'range') {
    const output = $('#v-' + key)
    output.textContent = output.textContent.replace(/^\d+/, val)
  }
})
function detach() {
  if (tab === 'lines') {
    follow = false
    syncList()
  }
}
list.addEventListener('wheel', detach, { passive: true })
list.addEventListener('touchmove', detach, { passive: true })
list.addEventListener('pointerdown', (e) => {
  if (e.target === list) detach()
})
list.addEventListener('scroll', () => {
  clearTip()
  if (anchor && list.contains(anchor)) closeCard()
})
root.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!card.hidden) closeCard()
    else if (!menu.hidden) {
      menu.hidden = true
      act('langs').setAttribute('aria-expanded', 'false')
    } else if (tab === 'prefs') panel(prevTab)
    return
  }
  if (e.code === 'Space' && !e.target.closest('button,input,select')) {
    e.preventDefault()
    act('play').click()
  }
})
$('.split').addEventListener('pointerdown', (e) => {
  const el = e.currentTarget
  el.setPointerCapture(e.pointerId)
  el.onpointermove = (ev) => {
    const r = root.getBoundingClientRect()
    root.style.setProperty('--side', Math.max(330, Math.min(r.width * 0.48, r.right - ev.clientX)) + 'px')
  }
  el.onlostpointercapture = () => (el.onpointermove = null)
})
act('drag').addEventListener('pointerdown', (e) => {
  if (prefs.lock) return
  const el = e.currentTarget,
    initial = prefs.offset
  closeCard()
  el.setPointerCapture(e.pointerId)
  el.onpointermove = (ev) => {
    const percent = initial + (100 * (e.clientY - ev.clientY)) / stage.clientHeight
    update('offset', Math.round(Math.max(0, Math.min(70, percent))))
    if (tab === 'prefs') {
      $('#v-offset').textContent = prefs.offset + '%'
      $('#l-offset').value = prefs.offset
    }
  }
  el.onlostpointercapture = () => (el.onpointermove = null)
})
document.addEventListener('fullscreenchange', top)
matchMedia('(prefers-color-scheme: light)').addEventListener('change', style)
const resize = new ResizeObserver(() => {
  if (anchor?.isConnected) place(card, anchor)
  syncList(true)
})
resize.observe(stage)
resize.observe(list)
line.max = end
style()
drawCap()
sidebar()
play(false)
timeUI()
requestAnimationFrame(tick)
document.fonts.ready.then(() => {
  syncList(true)
  if (
    root.clientWidth >= 820 &&
    stage.clientHeight >= 480 &&
    !sel &&
    at === 7 &&
    tab === 'lines' &&
    !playing
  ) {
    const w = cap.querySelector('[data-w=beyond]')
    if (w) lookup(w, 'beyond', 7)
  }
})
