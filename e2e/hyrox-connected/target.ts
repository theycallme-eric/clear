import { createHash } from 'node:crypto'
import type { BrowserContext } from '@playwright/test'
import { LOCAL_BASE_URL, requireE2eEnv } from '../../scripts/e2e/env.mjs'
import { backend } from '../support/backend'
import { acceptsBypassResponse, confirmsProtection } from './preview'

// Same project and role checks as the standing HYROX fixture gate. The local
// runner can supply its credentials through the harness instead of process.env.
const dedicated = 'ac385a8e338f2f2b2564a3d8a07db976cf897870a79ac4b31cf8f9e1705f704b'
const deployment = /^https:\/\/clear-[a-z0-9]{9}-erics-projects-0ade0dda\.vercel\.app$/

export async function connectedTarget(context: BrowserContext, baseURL?: string) {
  const { url, anonKey, serviceRoleKey } = requireE2eEnv()
  if (!url || !anonKey || !serviceRoleKey || createHash('sha256').update(url).digest('hex') !== dedicated) {
    throw Error('BLOCKED: designated HYROX test project required')
  }
  const project = new URL(url)
  for (const [key, role] of [[anonKey, 'anon'], [serviceRoleKey, 'service_role']]) {
    try {
      const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString())
      if (claims.role !== role || claims.ref !== project.hostname.split('.')[0]) throw Error()
    } catch {
      throw Error('BLOCKED: mismatched HYROX test credential')
    }
  }
  if (!baseURL) throw Error('BLOCKED: missing browser target')
  const origin = new URL(baseURL).origin
  if (baseURL !== origin && baseURL !== origin + '/') throw Error('BLOCKED: expected an origin')
  if (origin !== LOCAL_BASE_URL) {
    const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
    if (!deployment.test(origin) || !bypass) throw Error('BLOCKED: protected CLEAR preview required')
    // Establish the project bypass cookie without sending the bypass header
    // to backend requests or following a redirect with credentials.
    const anonymous = await context.request.get(origin, { maxRedirects: 0 })
    if (!confirmsProtection(origin, anonymous.status(), anonymous.headers().location)) {
      throw Error('BLOCKED: preview protection not confirmed')
    }
    const authorized = await context.request.get(origin, { maxRedirects: 0, headers: {
      'x-vercel-protection-bypass': bypass, 'x-vercel-set-bypass-cookie': 'true', 'x-vercel-skip-toolbar': '1',
    } })
    if (!acceptsBypassResponse(origin, authorized.status(), authorized.headers().location) ||
        (await context.request.get(origin, { maxRedirects: 0 })).status() !== 200) {
      throw Error('BLOCKED: preview access unavailable')
    }
  }

  // Network allowlist only. Every permitted response comes from a real server.
  await context.route('**/*', route => {
    const target = new URL(route.request().url()).origin
    return target === origin || target === project.origin ? route.continue() : route.abort()
  })
  return backend.client({ fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }) })
}
