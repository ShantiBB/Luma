// Optional controls and saved visual preferences for the in-chat preview.
function restorePreview(state) {
  const value = state?.privateContent
  if (!value || value.version !== 1) return
  if (Object.hasOwn(langs, value.langs)) prefs.langs = value.langs
  if (['light', 'dark', 'system'].includes(value.theme)) prefs.theme = value.theme
  if (['lines', 'block', 'none'].includes(value.shape)) prefs.shape = value.shape
  if (['off', 'end', 'now'].includes(value.pause)) prefs.pause = value.pause
  for (const [k, min, max] of [
    ['size', 16, 48],
    ['second', 14, 36],
    ['opacity', 0, 100],
    ['offset', 0, 70],
  ]) {
    if (Number.isInteger(value[k]) && value[k] >= min && value[k] <= max) prefs[k] = value[k]
  }
  if (typeof value.lock === 'boolean') prefs.lock = value.lock
  if (Number.isInteger(value.width) && value.width >= 330 && value.width <= 800) {
    root.style.setProperty('--side', value.width + 'px')
  }
  closeCard()
  style()
  drawCap()
  sidebar(true)
}
function savePreview() {
  if (!window.openai?.setWidgetState) return
  const { langs, theme, shape, pause, size, second, opacity, offset, lock } = prefs
  const width = parseInt(root.style.getPropertyValue('--side'), 10) || null
  window.openai
    .setWidgetState({
      modelContent: null,
      privateContent: {
        version: 1,
        langs,
        theme,
        shape,
        pause,
        size,
        second,
        opacity,
        offset,
        lock,
        width,
      },
    })
    .catch(() => {})
}
restorePreview(window.openai?.widgetState)
window.addEventListener('openai:set_globals', (e) => restorePreview(e.detail?.globals?.widgetState))
root.addEventListener('change', (e) => {
  if (e.target.dataset.opt) savePreview()
})
root.addEventListener('click', (e) => {
  if (['theme', 'language', 'reset'].includes(e.target.closest('button')?.dataset.act)) savePreview()
})
for (const node of [$('.split'), act('drag')]) node.addEventListener('lostpointercapture', savePreview)

if (globalThis.Tweak) {
  const tweak = new Tweak({
    container: $('.subtitles'),
    onChange: () => {
      style()
      if (tab === 'prefs') sidebar(true)
      if (anchor?.isConnected) place(card, anchor)
    },
  })
  tweak.addSlider(prefs, 'size', { label: 'Оригинал', min: 16, max: 48, unit: 'px' })
  tweak.addSlider(prefs, 'second', { label: 'Перевод', min: 14, max: 36, unit: 'px' })
  tweak.addSlider(prefs, 'opacity', { label: 'Непрозрачность фона', min: 0, max: 100, unit: '%' })
  tweak.addColorPicker(prefs, 'learn', { label: 'Изучаю' })
  tweak.addColorPicker(prefs, 'known', { label: 'Изучено' })
}
