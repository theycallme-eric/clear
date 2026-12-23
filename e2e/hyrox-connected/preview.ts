// Inspect Location only. Neither request follows a redirect.
export function confirmsProtection(origin: string, status: number, location?: string): boolean {
  if (status === 401) return true
  if (status !== 302 || !location?.startsWith('https://vercel.com/sso-api?') ||
      /[\s#]/.test(location)) return false

  try {
    // URLSearchParams alone silently repairs invalid percent escapes.
    decodeURIComponent(location)
    const params = new URL(location).searchParams
    const nonce = params.get('nonce')
    return params.size === 2 && params.get('url') === origin + '/' &&
      !!nonce && !/[\s\p{Cc}]/u.test(nonce)
  } catch {
    return false
  }
}

export function acceptsBypassResponse(origin: string, status: number, location?: string): boolean {
  if (status === 200) return true
  if ((status !== 302 && status !== 307) || !location ||
      !(location.startsWith('/') || location.startsWith(origin + '/') || location === origin)) return false
  try {
    const redirect = new URL(location, origin)
    return redirect.origin === origin && !redirect.username && !redirect.password
  } catch {
    return false
  }
}
