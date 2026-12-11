/**
 * Workout v4 TASK-018 (REQ-018, AC-V4-018-03) — when two runs did the same
 * work, and what load a suggested range was actually performed at.
 *
 * A favorite used to be restored byte for byte, so two runs of it started from
 * the same prescription and FAV-02 could compare them by position. V4 breaks
 * that assumption in three ways, and each one would otherwise show a false
 * equivalent best:
 *
 *   * **A changed composition.** A section regenerated or a movement swapped on
 *     Review before Start is saved as freshly composed rows (no swap lineage),
 *     and a legacy distance favorite can be repeated as an explicit changed
 *     version. The block at a position is then different work.
 *   * **An adapted repeat.** Review accepts today's prepared target, so the
 *     saved load of a repeat can differ from the original's.
 *   * **A suggested range.** Two runs with the same `load_range` were guided
 *     to the same band, not performed at the same load. The range is guidance;
 *     only a recorded actual load says what was used.
 *
 * So comparability is stated here, once:
 *
 *   · **`blockWork`** — the identity of a block's prescribed work: structure,
 *     scheme, clock, rounds and ladder timing, and each movement's equipment,
 *     modality, target, sides and load (single guidance, accepted target or
 *     range). Two runs are compared on a block only when these are equal.
 *     Read from a saved row or a composed prescription alike, so Review's
 *     composition and a performed run speak one identity.
 *   · **`prescribedWork`** — the same for one movement's target alone (no
 *     load), which is what a top-set weight is compared under.
 *   · **`recordedLoad`** — the load a movement was performed at, from what was
 *     recorded: its timed actual's stamped load and its working sets' weights.
 *     Nothing recorded, or different loads recorded, is `unknown` — never a
 *     bound, never the midpoint, never the prescription.
 *
 * Pure, React-free and Deno-importable (explicit `.ts` specifiers): the
 * conditioning like-for-like read (`conditioning.ts`) imports it.
 */
import type { Enums } from '../data/database.types.ts'
import { convertWeight } from './anchors.ts'
import { readLoadRange } from './v4-contracts.ts'

type WeightUnit = Enums<'weight_unit'>

// ─────────────────────────────────────────────────────────────────────────────
// The shapes read
// ─────────────────────────────────────────────────────────────────────────────

/** A prescription's columns, on a saved row (`equipment_used`) or a composed prescription (`equipment`). */
export interface WorkMember {
  readonly exercise_id: string
  readonly equipment?: string
  readonly equipment_used?: string
  readonly modality: string
  readonly sets: number | null
  readonly target_kind: string
  readonly target_value: number | null
  readonly target_min: number | null
  readonly target_max: number | null
  readonly target_sequence: readonly number[] | null
  readonly per_side: boolean
  readonly distance_unit: string | null
  readonly load_type: string | null
  readonly load_value: number | null
  readonly load_range?: unknown
}

/** A block's columns: the clock and the structure the work was performed in. */
export interface WorkBlock {
  readonly structure_type: string
  readonly rep_scheme: string
  readonly timer_type: string
  readonly timer_seconds: number | null
  readonly rounds: number | null
  readonly round_rest_seconds: number | null
  readonly ladder_timing?: unknown
}

const field = (value: string | number | boolean | null | undefined): string =>
  value === null || value === undefined ? '-' : String(value)

function equipmentOf(member: WorkMember): string {
  return member.equipment_used ?? member.equipment ?? '-'
}

/** The range a member carries, as an identity part: its bounds, unit, per-hand meaning and source. */
function rangePart(member: WorkMember): string {
  const reading = readLoadRange(member.load_range)
  switch (reading.status) {
    case 'absent':
      return '-'
    case 'unreadable':
      // An unreadable range is never the same as any other: nothing is compared on it.
      return `unreadable:${reading.reason}`
    case 'ready': {
      const range = reading.value
      return `${range.lower}-${range.upper}${range.unit}${range.per_hand ? '/hand' : ''}@${range.source_version}`
    }
  }
}

/** True when a member carries a range this build can read. */
export function carriesRange(member: Pick<WorkMember, 'load_range'>): boolean {
  return readLoadRange(member.load_range).status === 'ready'
}

// ─────────────────────────────────────────────────────────────────────────────
// Identities
// ─────────────────────────────────────────────────────────────────────────────

/** One movement's target, without its load: what a top-set weight is compared under. */
export function prescribedWork(member: WorkMember): string {
  return [
    member.exercise_id,
    equipmentOf(member),
    member.modality,
    field(member.sets),
    member.target_kind,
    field(member.target_value),
    field(member.target_min),
    field(member.target_max),
    member.target_sequence === null ? '-' : member.target_sequence.join('-'),
    member.per_side ? 'per_side' : 'both',
    field(member.distance_unit),
  ].join(':')
}

/** One movement's whole prescription: its target and its load guidance. */
function memberWork(member: WorkMember): string {
  return `${prescribedWork(member)}:${member.load_type ?? 'none'}:${field(member.load_value)}:${rangePart(member)}`
}

/**
 * The identity of a block's prescribed work. Equal identities are the same
 * piece; anything else is different work, however alike it looks. Movement
 * order is part of it — the same movements in another order are another
 * piece to perform.
 */
export function blockWork(block: WorkBlock, members: readonly WorkMember[]): string {
  const head = [
    block.structure_type,
    block.rep_scheme,
    block.timer_type,
    field(block.timer_seconds),
    field(block.rounds),
    field(block.round_rest_seconds),
    block.ladder_timing === null || block.ladder_timing === undefined ? '-' : canonical(block.ladder_timing),
  ].join('|')
  return `${head}#${members.map(memberWork).join('~')}`
}

/** A document as text with its keys sorted: a stored `jsonb` answers its keys in its own order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, entry]) => `${key}:${canonical(entry)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

// ─────────────────────────────────────────────────────────────────────────────
// The load a movement was performed at
// ─────────────────────────────────────────────────────────────────────────────

/** What a movement's records say about the load it was performed at. */
export type RecordedLoad =
  | { readonly kind: 'known'; readonly value: number; readonly unit: WeightUnit }
  | { readonly kind: 'unknown' }

/** Below this, two loads differ only by a unit conversion's rounding. */
const LOAD_EPSILON = 0.1

/** One movement's records: its working sets, and its timed actual when there is one. */
export interface MovementRecords {
  readonly set_logs: readonly {
    readonly is_warmup_set: boolean
    readonly weight: number | null
    readonly weight_unit: WeightUnit
  }[]
  readonly movement_result?: { readonly weight: number | null; readonly weight_unit: WeightUnit | null } | null
}

/**
 * The one load a movement was recorded at, or `unknown`: nothing recorded,
 * or more than one load recorded (one heavier set does not say what the
 * others were). Read only from what was recorded — the prescription, a range
 * bound or its midpoint never stand in for it.
 */
export function recordedLoad(records: MovementRecords): RecordedLoad {
  const loads: { value: number; unit: WeightUnit }[] = []
  const result = records.movement_result ?? null
  if (result !== null && result.weight !== null && result.weight_unit !== null) {
    loads.push({ value: result.weight, unit: result.weight_unit })
  }
  for (const log of records.set_logs) {
    if (log.is_warmup_set || log.weight === null) continue
    loads.push({ value: log.weight, unit: log.weight_unit })
  }

  const [first] = loads
  if (first === undefined) return { kind: 'unknown' }
  const single = loads.every((load) => Math.abs(convertWeight(load.value, load.unit, first.unit) - first.value) < LOAD_EPSILON)
  return single ? { kind: 'known', value: first.value, unit: first.unit } : { kind: 'unknown' }
}

/** `25 lb` — a recorded load, trailing zeros dropped. */
export function recordedLoadText(load: { readonly value: number; readonly unit: WeightUnit }): string {
  return `${Math.round(load.value * 10) / 10} ${load.unit}`
}
