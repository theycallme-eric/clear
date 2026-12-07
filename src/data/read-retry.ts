/**
 * Retrying idempotent reads through a transient server failure.
 *
 * The hosted database cancels a statement that runs past the `authenticated`
 * role's statement timeout (SQLSTATE 57014, which PostgREST answers 500), and
 * a busy instance can also answer 502/503/504 or drop the connection. For a
 * read that is a moment's failure, not an answer: asked again shortly after,
 * it usually succeeds. A read that fails closed on the first one (TASK-008's
 * reader does, on purpose) would otherwise turn a slow second into no evidence
 * at all.
 *
 * Only reads are retried: `GET`/`HEAD`, and the read-only reconstruction RPC
 * `session_as_performed`. Every other request — every write, every other RPC —
 * goes out exactly once, as before. A 4xx is an answer and is never retried.
 */

/** Read-only RPCs a retry cannot duplicate anything for. */
const READ_ONLY_RPCS: ReadonlySet<string> = new Set(['session_as_performed'])

/** Statuses that mean "not now", not "no". */
const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504])

export interface ReadRetryOptions {
  /** Total tries, the first included. */
  readonly attempts?: number
  /** The pause before try `n + 1` after try `n` failed. */
  readonly delayMs?: (attempt: number) => number
  /** Injectable for tests. */
  readonly sleep?: (ms: number) => Promise<void>
}

export const READ_RETRY_ATTEMPTS = 3

const defaultDelay = (attempt: number) => 500 * attempt

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Whether a request only reads, so asking again cannot change anything. */
export function isRetryableRead(input: RequestInfo | URL, init?: RequestInit): boolean {
  const method = (init?.method ?? 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') return true
  if (method !== 'POST') return false
  const path = new URL(String(input instanceof Request ? input.url : input)).pathname
  const rpc = /\/rpc\/([a-z0-9_]+)$/.exec(path)?.[1]
  return rpc !== undefined && READ_ONLY_RPCS.has(rpc)
}

/** `fetchImpl`, with reads retried through a transient server failure. */
export function retryingReads(fetchImpl: typeof globalThis.fetch, options: ReadRetryOptions = {}): typeof globalThis.fetch {
  const attempts = Math.max(1, options.attempts ?? READ_RETRY_ATTEMPTS)
  const delayMs = options.delayMs ?? defaultDelay
  const sleep = options.sleep ?? defaultSleep

  return async (input, init) => {
    if (!isRetryableRead(input, init)) return fetchImpl(input, init)
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await fetchImpl(input, init)
        if (attempt >= attempts || !TRANSIENT_STATUSES.has(response.status)) return response
      } catch (error) {
        if (attempt >= attempts) throw error
      }
      await sleep(delayMs(attempt))
    }
  }
}
