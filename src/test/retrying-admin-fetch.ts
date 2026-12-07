/**
 * Backend integration tests only: the transport for the harness's admin client
 * (`scripts/e2e/client.mjs`) and other raw test reads, with read-only requests
 * retried the way the product retries its own reads (`src/data/read-retry.ts`).
 *
 * The hosted test database cancels a statement that runs past the
 * `authenticated` role's statement timeout (SQLSTATE 57014, answered 500), and a
 * busy instance can answer 502/503/504 or drop the connection. The product's
 * reads already ask again (TASK-012); a test's own raw `selectAs` /
 * `rpcAs('session_as_performed')` did not, so one slow second failed a case
 * whose assertion was about something else.
 *
 *   · `GET`/`HEAD` and `session_as_performed` go through `retryingReads`
 *     itself, unchanged.
 *   · The other read-only (`stable`) RPCs a test names here are retried with
 *     the same attempts (`READ_RETRY_ATTEMPTS`), statuses and pauses.
 *   · Everything else — every write, every other RPC — goes out exactly once,
 *     and a 4xx is an answer, never retried.
 *
 * No assertion changes: the response a test reads is the final one, with its
 * own status and body.
 */
import { READ_RETRY_ATTEMPTS, retryingReads, type ReadRetryOptions } from '../data/read-retry'

/** `read-retry.ts`'s own statuses: "not now", not "no". */
const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504])

const defaultDelay = (attempt: number) => 500 * attempt
const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

function rpcOf(input: RequestInfo | URL): string | null {
  const path = new URL(String(input instanceof Request ? input.url : input)).pathname
  return /\/rpc\/([a-z0-9_]+)$/.exec(path)?.[1] ?? null
}

/**
 * `fetch` (the global one, read at call time) with reads retried: everything
 * `retryingReads` retries, plus the named read-only RPCs.
 */
export function retryingAdminFetch(
  readOnlyRpcs: readonly string[] = [],
  options: ReadRetryOptions = {},
): typeof globalThis.fetch {
  const transport: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init)
  const reads = retryingReads(transport, options)
  const named = new Set(readOnlyRpcs)
  const attempts = Math.max(1, options.attempts ?? READ_RETRY_ATTEMPTS)
  const delayMs = options.delayMs ?? defaultDelay
  const sleep = options.sleep ?? defaultSleep

  return async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    const rpc = rpcOf(input)
    if (method !== 'POST' || rpc === null || !named.has(rpc)) return reads(input, init)

    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await transport(input, init)
        if (attempt >= attempts || !TRANSIENT_STATUSES.has(response.status)) return response
      } catch (error) {
        if (attempt >= attempts) throw error
      }
      await sleep(delayMs(attempt))
    }
  }
}
