import { readFileSync } from 'node:fs'
import { vi } from 'vitest'

export function usePackagedDictionaries() {
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => 'public/' + path } })
  vi.stubGlobal('fetch', async (path: string) => new Response(readFileSync(path)))
}
