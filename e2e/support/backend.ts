import { createAdminClient } from '../../scripts/e2e/client.mjs'
import { readE2eEnv } from '../../scripts/e2e/env.mjs'

/**
 * ENV-07 — the one place a spec asks "is there a database to talk to?".
 *
 * The answer is read once, at module load, so `test.skip` can be decided while
 * the suite is being collected rather than after a browser has been started.
 * `client()` narrows the three credentials in one place, which is why no spec
 * needs a non-null assertion to use them.
 */

const env = readE2eEnv()

export const backend = {
  /** Whether the privileged specs can run at all. */
  available: env.hasBackend,
  /** The sentence a skipped spec prints instead of failing. */
  reason: env.missingReason,

  /** Public endpoint only; never expose the resolved credentials to a spec. */
  generationEndpoint() {
    if (env.url === null) throw new Error(env.missingReason)
    return `${env.url.replace(/\/$/, '')}/functions/v1/generate-workout`
  },

  /**
   * Only ever called from a spec that `available` did not skip. `fetch` is the
   * transport (V4 TASK-019: reads retried through a cancelled statement, as
   * `src/test/retrying-admin-fetch.ts` does for the backend integration tests);
   * the global one when omitted.
   */
  client(options: { readonly fetch?: typeof globalThis.fetch } = {}) {
    const { url, anonKey, serviceRoleKey } = env

    if (url === null || anonKey === null || serviceRoleKey === null) {
      throw new Error(env.missingReason)
    }

    return createAdminClient({ url, anonKey, serviceRoleKey, fetch: options.fetch })
  },

  /**
   * V4 TASK-019: the public project values the app itself ships with (the URL
   * and the anon key, never the service-role key), for the product's own
   * clients run as a signed-in athlete from a spec.
   */
  publicProject() {
    if (env.url === null || env.anonKey === null) throw new Error(env.missingReason)
    return { url: env.url, anonKey: env.anonKey }
  },
}
