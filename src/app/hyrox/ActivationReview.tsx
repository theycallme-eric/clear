import { assignedWorkout } from '../../state/hyrox/recipes'
import { CollapsibleSection } from '../../ui/collapsible-section'
import type { Draft } from './activation'

type Session = Draft['plan']['days'][number]['components'][number]

function description(c: Session) {
  if (c.kind === 'run') {
    return [c.title ?? c.purpose, c.group ? 'Group run' : 'Run',
      c.targetMinutes && c.targetMinutes + ' min', c.targetKm && c.targetKm + ' km']
  }
  switch (c.sessionKind) {
    case 'strength':
      return [c.title ?? assignedWorkout(c)?.title,
        { upper: 'Upper', lower: 'Lower', full_body: 'Full body' }[c.focus] + ' ' + c.variant,
        c.chosenMinutes + ' min', c.doseOverrides?.mainSetsCap && 'Up to ' + c.doseOverrides.mainSetsCap + ' sets',
        c.doseOverrides?.omitOptionalPractice && 'No optional practice']
    case 'hybrid': {
      const simulation = c.hybridId === 'simulation'
      const unit = simulation ? 'segment' : 'round'
      return [c.title, simulation ? 'Simulation' : 'Practice',
        c.roundsOrSegments + ' ' + unit + (c.roundsOrSegments === 1 ? '' : 's'),
        c.embeddedRunning && 'Includes running', c.modifier]
    }
    case 'external':
      return [c.title, c.lifting ? 'Class with lifting' : 'Class', c.chosenMinutes && c.chosenMinutes + ' min']
    case 'race':
      return [c.title ?? 'HYROX race']
  }
}

export function ActivationReview({ draft }: { draft: Draft }) {
  const { plan, activationDate, days } = draft
  const anchors = plan.anchors ?? []
  return (
    <div className="hy-stack" style={{ overflowWrap: 'anywhere' }}>
      <div className="hy-stack-tight">
        <p className="hy-label">Race date</p>
        <p className="hy-metric-value">{plan.raceDate}</p>
        {plan.goal && <p>{plan.goal}</p>}
        <p className="hy-note">Version {plan.version} · {plan.contentRevision}</p>
        <p>Coverage · {plan.preparedForStartDate} to {plan.raceDate}</p>
        <p>Start · {activationDate} · {draft.timeZone}</p>
        {activationDate !== plan.preparedForStartDate && <p className="hy-note">Earlier sessions don’t count toward your plan.</p>}
        <p>Shared anchors · {anchors.length ? [...new Set(anchors.map(a => a.date))].sort().join(', ') : 'None'}</p>
      </div>
      <CollapsibleSection label="Proposed sessions" defaultExpanded>
        {days.map(day => (
          <div key={day.date} className="hx-edit-session">
            <p className="hy-label">{day.date}{day.shared && ' · Shared'}{day.away && ' · Away'}</p>
            {!day.components.length && <p>Rest</p>}
            {day.components.map(c => (
              <p key={c.id}>{[...description(c), c.optional && 'Optional'].filter(Boolean).join(' · ')}</p>
            ))}
          </div>
        ))}
      </CollapsibleSection>
    </div>
  )
}
