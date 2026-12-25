import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { LOCAL_BASE_URL, readE2eEnv } from '../../../scripts/e2e/env.mjs'

const env = readE2eEnv()
const pin = 'ac385a8e338f2f2b2564a3d8a07db976cf897870a79ac4b31cf8f9e1705f704b'
export const trustedLocal = !env.usesExternalTarget && env.baseURL === LOCAL_BASE_URL

// The controller stages the private file only for the approved verification
// window. A developer's default backend or a passing health check isn't consent.
export function requireTarget(baseURL: string | undefined, approved = existsSync('.env.runner.local'),
  overrides: Partial<typeof env> = {}) {
  const { url, anonKey, serviceRoleKey, usesExternalTarget, hasBackend } = { ...env, ...overrides }
  if (!approved || !trustedLocal || usesExternalTarget || baseURL !== LOCAL_BASE_URL || !hasBackend ||
    !url || !anonKey || !serviceRoleKey || createHash('sha256').update(url).digest('hex') !== pin) {
    throw Error('Controller-staged local CLEAR test target required')
  }
  const ref = new URL(url).hostname.split('.')[0]
  for (const [key, role] of [[anonKey, 'anon'], [serviceRoleKey, 'service_role']]) {
    try {
      const parts = key.split('.')
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString())
      if (parts.length !== 3 || claims.role !== role || claims.ref !== ref) throw Error()
    } catch {
      throw Error('Wrong CLEAR test credential')
    }
  }
}

// Check what the live Vite server actually injected, including when Playwright
// reuses a server. Never evaluate a module, log its source or follow redirects.
export async function verifyFrontend(read = fetch) {
  for (const file of ['auth-client', 'hyrox/access', 'hyrox/activity-access']) {
    try {
      const response = await read(LOCAL_BASE_URL + '/src/app/' + file + '.ts',
        { redirect: 'error', signal: AbortSignal.timeout(8000) })
      const source = await response.text()
      const values = JSON.parse(source.match(/import\.meta\.env = (\{[^\n]*?\});/)?.[1] ?? 'null')
      if (!response.ok || !env.url || !env.anonKey || values?.VITE_SUPABASE_URL !== env.url ||
        values.VITE_SUPABASE_ANON_KEY !== env.anonKey) throw Error()
    } catch {
      throw Error('Local app configuration does not match the pinned test target')
    }
  }
}
