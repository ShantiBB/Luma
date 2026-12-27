export function toolbarIcon(enabled: boolean) {
  const folder = enabled ? 'icon' : 'icon/disabled'
  return Object.fromEntries([16, 20, 24, 32, 40, 48].map((size) => [size, `${folder}/${size}.png`]))
}
