import { describe, expect, it } from 'vitest'
import { acceptsBypassResponse, confirmsProtection } from '../../e2e/hyrox-connected/preview'

const origin = 'https://preview.example.test'
const root = encodeURIComponent(origin + '/')
const challenge = 'https://vercel.com/sso-api?url=' + root + '&nonce=sample'

describe('HYROX connected preview', () => {
  it('accepts a 401 or the Vercel SSO challenge for this deployment root', () => {
    expect(confirmsProtection(origin, 401)).toBe(true)
    expect(confirmsProtection(origin, 302, challenge)).toBe(true)
    expect(confirmsProtection(origin, 302, 'https://vercel.com/sso-api?nonce=sample&url=' + root)).toBe(true)
  })

  it('rejects public responses and other redirect statuses', () => {
    for (const status of [200, 204, 301, 303, 307, 308, 500]) {
      expect(confirmsProtection(origin, status, challenge)).toBe(false)
    }
  })

  it('rejects malformed, foreign and ambiguous challenges', () => {
    for (const location of [
      undefined, 'invalid', challenge.slice(6), challenge.replace('https:', 'http:'),
      challenge.replace('vercel.com', 'vercel.com.example.test'),
      challenge.replace('vercel.com', 'user@vercel.com'),
      challenge.replace('sso-api', 'login'), challenge + '#fragment',
      challenge.replace(root, encodeURIComponent('https://other.example.test/')),
      challenge.replace(root, root + 'other'), challenge.replace('&nonce=sample', ''),
      challenge.replace('sample', ''), challenge.replace('sample', '%20'),
      challenge.replace('sample', '%zz'), challenge + '&url=' + root,
      challenge + '&nonce=another', challenge + '&extra=other',
    ]) expect(confirmsProtection(origin, 302, location)).toBe(false)
  })

  it('requires a successful bypass or a redirect back to this preview', () => {
    expect(acceptsBypassResponse(origin, 200)).toBe(true)
    expect(acceptsBypassResponse(origin, 307, origin + '/')).toBe(true)
    expect(acceptsBypassResponse(origin, 302, '/')).toBe(true)
    expect(acceptsBypassResponse(origin, 307)).toBe(false)
    expect(acceptsBypassResponse(origin, 302, challenge)).toBe(false)
    expect(acceptsBypassResponse(origin, 307, '//other.example.test')).toBe(false)
    expect(acceptsBypassResponse(origin, 307, 'https://user@preview.example.test/')).toBe(false)
    expect(acceptsBypassResponse(origin, 401)).toBe(false)
  })
})
