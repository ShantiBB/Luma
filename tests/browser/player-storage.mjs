import { poll } from './wait-for-popup.mjs'

// Only inspect explicit writes for this site, never a legacy value or a default.
export function playerStorage(worker, site) {
  const key = (name) => `player.${site}.${name}`
  function set(values) {
    const patch = Object.fromEntries(Object.entries(values).map(([name, value]) => [key(name), value]))
    return worker.evaluate((patch) => chrome.storage.local.set(patch), patch)
  }
  async function get(...names) {
    const saved = await worker.evaluate((keys) => chrome.storage.local.get(keys), names.map(key))
    return Object.fromEntries(names.map((name) => [name, saved[key(name)]]))
  }
  function waitFor(expected) {
    const names = Object.keys(expected)
    return poll(
      () => get(...names),
      (saved) =>
        names.every((name) => {
          const test = expected[name]
          return typeof test === 'function' ? test(saved[name]) : saved[name] === test
        }),
      `${site} to save ${names.join(', ')}`,
    )
  }
  return { set, get, waitFor }
}
