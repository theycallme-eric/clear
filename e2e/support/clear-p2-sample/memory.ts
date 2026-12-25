import { createError, err, ErrorCode, ok, type Result } from '../../../src/state/errors'
import { practiceCatalog } from '../../../src/state/hyrox/practice'
import { strengthCatalog, strengthRevision } from '../../../src/state/hyrox/recipes'
import {
  hyroxActivityMutationSchema, hyroxActivitySchema, type HyroxActivityMutation, type HyroxTrack,
} from '../../../src/state/schemas'
import { createClearP2Scenario } from '../clear-p2-scenarios'

// This module is reachable only from the isolated build. The browser owns a
// fresh store per document. No image, OCR result, session or auth object enters it.
const params = new URLSearchParams(location.search)
const history = params.get('history')
const scenario = createClearP2Scenario({ history: history === 'linked' || history === 'empty' ? history : 'populated' })
export const { today } = scenario
let track = scenario.track
export const owner = track.user_id
const rows = new Map(scenario.activities.map(row => [row.id, row]))
const applied = new Map<string, string>()
let loseAcknowledgement = params.get('retry') === '1'

export const catalog = { revision: strengthRevision, strength: strengthCatalog, hybrid: practiceCatalog }
export const historyQueryPrefix = (id: string) => 'history:' + id + ':'
export const streakQueryKey = (id: string) => 'streak:' + id
export const trackStatus = (plan: HyroxTrack) => today > plan.plan.raceDate ? 'ended' : plan.paused ? 'paused' : 'active'
const denied = () => err(createError(ErrorCode.AUTH_UNAUTHORIZED))
const conflict = () => err(createError(ErrorCode.PERSISTENCE_CONFLICT))

export async function loadTrack(id: string) {
  return id === owner ? ok(structuredClone(track)) : denied()
}

export async function loadActivities(id: string) {
  return id === owner ? ok(structuredClone([...rows.values()])) : denied()
}

function apply(request: HyroxActivityMutation) {
  if (request.action === 'edit') {
    if (request.trackId !== track.id || request.trackRevision !== track.revision ||
      request.voids.some(v => rows.get(v.id)?.revision !== v.revision)) return false
    for (const { id, revision } of request.voids) {
      rows.set(id, { ...rows.get(id)!, revision: revision + 1, voided: true })
    }
    track = { ...track, revision: track.revision + 1, plan: request.plan }
    return true
  }
  const previous = rows.get(request.id)
  if (request.action === 'record') {
    const { link, actual } = request
    const day = track.plan.days.find(d => d.components.some(c => c.id === link?.componentId))
    const component = day?.components.find(c => c.id === link?.componentId)
    if (previous || (link && (link.trackId !== track.id || link.trackRevision !== track.revision || !component ||
      [...rows.values()].some(row => !row.voided && row.component_id === link.componentId)))) return false
    rows.set(request.id, hyroxActivitySchema.parse({
      id: request.id, user_id: owner, revision: 1, voided: false, actual,
      track_id: link?.trackId ?? null, component_id: link?.componentId ?? null,
      planned: link && day ? { source: link.source, date: day.date, component, contentRevision: track.plan.contentRevision } : null,
    }))
  } else {
    if (!previous || request.revision !== previous.revision || previous.voided !== (request.action === 'restore')) return false
    const actual = request.action === 'correct' ? request.actual : previous.actual
    const { title, date, modality, observations, recipe } = actual
    rows.set(request.id, hyroxActivitySchema.parse({
      ...previous, revision: previous.revision + 1, voided: request.action === 'void',
      actual: { title, date, modality, observations, recipe },
    }))
  }
  return true
}

async function save(input: HyroxActivityMutation) {
  if (input.userId !== owner) return denied()
  const request = hyroxActivityMutationSchema.parse(input)
  const { mutationId } = request
  const signature = JSON.stringify(request)
  if (applied.has(mutationId)) {
    return applied.get(mutationId) === signature ? ok({ mutationId, replayed: true }) : conflict()
  }
  if (!apply(request)) return conflict()
  applied.set(mutationId, signature)
  if (loseAcknowledgement) {
    loseAcknowledgement = false
    return err(createError(ErrorCode.PERSISTENCE_WRITE_FAILED))
  }
  return ok({ mutationId, replayed: false })
}

export async function withActivities<T>(id: string, operation: (db: { save: typeof save }) => Promise<Result<T>>) {
  return id === owner ? operation({ save }) : denied()
}

// Do not read an app preference from storage. The shared motion hook still
// observes system reduced motion independently of this absent app choice.
export const useOptionalVisualEffects = () => null
export const useVisualEffects = () => ({ effectsEnabled: false, motionAllowed: false })
export const currentReduceMotion = () => false
export function subscribeMotionPreferences(onChange: () => void) {
  const query = matchMedia('(prefers-reduced-motion: reduce)')
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
