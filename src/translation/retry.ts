export function retryAfter(response: Response, fallback: number) {
  const raw = response.headers.get('Retry-After')?.trim()
  if (raw) {
    const delay = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
    if (Number.isFinite(delay) && delay >= 0) return delay
  }
  const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1000 - Date.now()
  if (Number.isFinite(reset) && reset > 0) return reset
  const seconds = Number(response.headers.get('RateLimit-Reset'))
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : fallback
}
