import { createHash, randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { basename } from 'node:path'
import { emailForSlot, namespaceId, SLOTS } from '../../../scripts/e2e/namespace.mjs'
import { backend } from '../backend'
import { requireTarget, verifyFrontend } from './target'

const tasks = new Map([
  ['clear-p2-trusted-run.spec.ts', '004'],
  ['clear-p2-trusted-lift.spec.ts', '008'],
  ['clear-p2-coexistence.spec.ts', '009'],
])
const lane = createHash('sha256').update(hostname() + '/' + namespaceId()).digest('hex').slice(0, 12)
type Client = ReturnType<typeof backend.client>
type Marker = { scope: string, pid: number }
type User = { id: string, email: string, app_metadata?: { clear_p2?: Marker } }
type Slot = typeof SLOTS[number]

function abandoned(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

function lifecycle(task: string) {
  const prefix = 'p2-' + task + '-' + lane + '-'
  const scope = prefix + randomBytes(10).toString('hex')
  const owned = (user: User) => {
    const marker = user.app_metadata?.clear_p2
    if (!marker || !Number.isSafeInteger(marker.pid) || marker.pid <= 0 ||
      !new RegExp('^' + prefix + '[a-f0-9]{20}$').test(marker.scope) ||
      !SLOTS.some(slot => user.email === emailForSlot(slot, marker.scope))) return
    return marker
  }

  // Stamp server-owned app_metadata in the same request that creates the
  // account. Even a lost create response leaves an identifiable partial pair.
  const client = backend.client({ fetch: async (input, init) => {
    const options = { ...init, redirect: 'error' as const, signal: AbortSignal.timeout(15000) }
    if (init?.method === 'POST' && new URL(String(input)).pathname === '/auth/v1/admin/users') {
      const body = JSON.parse(String(init.body))
      if (!SLOTS.some(slot => body.email === emailForSlot(slot, scope))) throw Error('Unexpected account')
      options.body = JSON.stringify({ ...body, app_metadata: { clear_p2: { scope, pid: process.pid } } })
    }
    return fetch(input, options)
  } })

  async function create(slot: Slot): Promise<User> {
    const user = await client.ensureConfirmedUser(emailForSlot(slot, scope))
    if (owned(user)?.scope !== scope || !user.id) throw Error('Unowned synthetic account')
    return { id: user.id, email: user.email }
  }

  async function cleanup(matches: (marker: Marker) => boolean) {
    const users: User[] = await client.listUsers()
    const targets = users.filter(user => {
      const marker = owned(user)
      return marker && matches(marker)
    })
    if (!targets.length) return 0
    const deleted = await Promise.allSettled(targets.map(user => client.deleteUser(user.id)))
    const remaining: User[] = await client.listUsers()
    if (deleted.some(result => result.status === 'rejected') ||
      remaining.some(user => targets.some(target => user.id === target.id))) {
      throw Error('Scoped account cleanup incomplete')
    }
    for (const { id } of targets) {
      const result = await client.selectAsService('hyrox_activities', { user_id: 'eq.' + id })
      if (!result.ok || !Array.isArray(result.body) || result.body.length) throw Error('Scoped activity cleanup incomplete')
    }
    return targets.length
  }

  return {
    create, client, scope,
    cleanup: () => cleanup(marker => marker.scope === scope),
    recover: (stopped: (marker: Marker) => boolean = marker => abandoned(marker.pid)) => cleanup(stopped),
  }
}

async function run(pair: ReturnType<typeof lifecycle>, use: (a: User, b: User) => Promise<void>) {
  await pair.recover()
  try {
    const owner = await pair.create('a')
    const peer = await pair.create('b')
    if (owner.id === peer.id) throw Error('Distinct synthetic owners required')
    await use(owner, peer)
  } finally {
    await pair.cleanup()
  }
}

export async function withPair(baseURL: string | undefined, file: string,
  use: (client: Client, owner: User, peer: User, checkRecovery: () => Promise<void>) => Promise<void>) {
  const task = tasks.get(basename(file))
  if (!task) throw Error('Unexpected trusted spec')
  requireTarget(baseURL)
  await verifyFrontend()
  const pair = lifecycle(task)
  await run(pair, (owner, peer) => use(pair.client, owner, peer, () => checkRecovery(task)))
}

// One failed callback and one partial run. Limit the simulated process loss to the exact
// random scope just created. The ordinary pair remains live as a control.
async function checkRecovery(task: string) {
  const failed = lifecycle(task)
  const interrupted = lifecycle(task)
  const failure = Error('Deliberate test failure')
  try {
    await run(failed, async () => { throw failure })
    throw Error('Test failure was swallowed')
  } catch (error) {
    if (error !== failure) throw error
  }
  if (await failed.cleanup() !== 0) throw Error('Failed test escaped cleanup')
  try {
    await interrupted.create('b')
    const next = lifecycle(task)
    const stopped = (marker: Marker) => marker.scope === interrupted.scope
    if (await next.recover(stopped) !== 1 || await next.recover(stopped) !== 0) {
      throw Error('Interrupted setup recovery was not scoped and idempotent')
    }
  } finally {
    await interrupted.cleanup()
  }
}
