import type { schemaIssues } from '../../state/schemas'

// Keep the schema as the only validator. Never render its messages, unknown
// keys or input. Only known labels and array positions reach the review.
export type Issue = Parameters<typeof schemaIssues>[0]['issues'][number]

const text = 'Use nonblank text of up to 20,000 characters.'
const id = 'Use a nonblank ID of up to 20,000 characters without leading or trailing spaces.'
const flag = 'Use true or false.'
const duration = 'Choose 30, 45 or 60 minutes.'
const integer = 'Use a positive integer.'
const number = 'Use a positive number.'
const unsupported = 'Remove unsupported fields.'
const kind = 'Set the session kind to run or workout.'
const sessionKind = 'Set sessionKind to strength, hybrid, external or race.'

const fields: Record<string, string> = {
  id: 'Session ID · ' + id,
  title: 'Title · ' + text,
  originalScheduledDate: 'Original scheduled date · Use a valid YYYY-MM-DD date.',
  purpose: 'Purpose · ' + text,
  effort: 'Effort · ' + text,
  shorten: 'Shorten · ' + text,
  note: 'Note · ' + text,
  group: 'Group · ' + flag,
  includesWarmupCooldown: 'includesWarmupCooldown · ' + flag,
  targetMinutes: 'targetMinutes · ' + number,
  targetKm: 'targetKm · ' + number,
  strengthId: 'Strength ID · ' + id,
  focus: 'Set focus to upper, lower or full_body.',
  variant: 'Set variant to A, B or C.',
  suggestedMinutes: 'suggestedMinutes · ' + duration,
  hybridId: 'Hybrid ID · ' + id,
  roundsOrSegments: 'roundsOrSegments · ' + integer,
  modifier: 'Modifier · ' + text,
  embeddedRunning: 'embeddedRunning · ' + flag,
  lifting: 'Lifting · ' + flag,
}

export function sessionCorrection(issue: Issue, path = issue.path.slice(4)): string {
  const [field, nested] = path
  if (field === undefined && issue.code === 'invalid_union') {
    // Branch issues use paths relative to the component. Only a branch
    // accepting both discriminator literals can describe the prescription.
    const candidates = issue.errors.filter(group => !group.some(i => i.path[0] === 'kind'))
    const matching = candidates.find(group => !group.some(i => i.path[0] === 'sessionKind'))
    if (!matching) return candidates.length ? sessionKind : kind
    const first = matching[0]
    if (!first || first.path.length === 0 && first.code === 'invalid_type') return kind
    return sessionCorrection(first, first.path)
  }
  if (field === 'display') {
    if (issue.code === 'unrecognized_keys') return 'Display · ' + unsupported
    switch (nested) {
      case 'zone': case 'intervals': case 'recovery': case 'warmup': case 'cooldown': case 'pace':
        return 'Display · ' + nested + ' · ' + text
      default: return 'Supply display as an object with run guidance.'
    }
  }
  if (field === 'doseOverrides') {
    if (issue.code === 'unrecognized_keys') return 'doseOverrides · ' + unsupported
    if (nested === 'mainSetsCap') return 'doseOverrides · mainSetsCap · ' + integer
    if (nested === 'omitOptionalPractice') return 'doseOverrides · omitOptionalPractice · ' + flag
    return 'Supply doseOverrides as an object with mainSetsCap or omitOptionalPractice.'
  }
  if (issue.code === 'unrecognized_keys') return unsupported
  if (field === 'instructions') {
    return typeof nested === 'number' ? 'Instruction ' + (nested + 1) + ' · ' + text : 'Supply instructions as an array of nonblank text.'
  }
  if (field === 'optional') {
    return issue.code === 'invalid_value' ? 'For the race, omit optional or set it to false.' : 'Optional · ' + flag
  }
  if (field === 'chosenMinutes') {
    // Strength uses a literal union. External classes accept any positive time.
    return 'chosenMinutes · ' + (issue.code === 'invalid_union' ? duration : number)
  }
  if (typeof field === 'string' && Object.hasOwn(fields, field)) return fields[field]
  if (field === undefined && issue.code === 'custom') return 'Give this run a positive targetMinutes or targetKm.'
  return field === 'sessionKind' ? sessionKind : kind
}
