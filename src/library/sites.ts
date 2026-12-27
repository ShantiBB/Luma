export const sites = ['kino.watch', 'youtube.com'] as const
export type Site = (typeof sites)[number]

export function bySite<T>(value: (site: Site) => T): Record<Site, T> {
  return Object.fromEntries(sites.map((site) => [site, value(site)])) as Record<Site, T>
}

// A YouTube document may navigate to /watch without reloading. Trust only
// the desktop origin, then check the video namespace separately for writes.
export function siteForUrl(url: string): Site | undefined {
  const page = URL.parse(url)
  if (page?.protocol !== 'https:') return
  if (page.host === 'kino.watch') return 'kino.watch'
  if (page.host === 'www.youtube.com') return 'youtube.com'
}

export function videoSite(id: unknown): Site | undefined {
  if (typeof id !== 'string' || id.length > 1024) return
  if (id.startsWith('kino.watch/') && !id.endsWith('/')) {
    // The adapter stores the browser's pathname, without a trailing slash.
    const page = URL.parse('https://' + id)
    if (page && 'kino.watch' + page.pathname === id) return 'kino.watch'
  }
  if (/^youtube\.com\/[a-zA-Z0-9_-]{11}$/.test(id)) return 'youtube.com'
}

export function isVideoId(id: unknown, sender?: Site): id is string {
  const site = videoSite(id)
  return site !== undefined && (sender === undefined || sender === site)
}
