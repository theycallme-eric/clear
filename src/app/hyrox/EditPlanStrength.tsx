import { Chip } from '../../design-system/index'
import { strengthCatalog } from '../../state/hyrox/recipes'
import { SegmentedChoice } from '../../ui/SegmentedChoice'
import { FOCUS_LABELS } from '../../ui/hyrox/flexible-plan-model'
import type { ScheduledComponent } from './calendar'

type Strength = Extract<ScheduledComponent, { sessionKind: 'strength' }>

export function EditPlanStrength({ value, change, disabled }: {
  value: Strength
  change: (value: Strength) => void
  disabled: boolean
}) {
  function choose(update: Partial<Pick<Strength, 'focus' | 'variant' | 'chosenMinutes'>>) {
    const next = { ...value, ...update }
    const recipe = strengthCatalog.find(r => r.focus === next.focus && r.variant === next.variant &&
      r.minutes === next.chosenMinutes)
    if (recipe) change({ ...next, strengthId: recipe.id })
  }
  return <>
    <span className="hy-label">Focus</span>
    <div className="hy-choices" role="group" aria-label="Focus">{(['upper', 'lower', 'full_body'] as const).map(focus =>
      <Chip key={focus} disabled={disabled} selected={value.focus === focus}
        onClick={() => choose({ focus })}>{FOCUS_LABELS[focus]}</Chip>)}</div>
    <span className="hy-label">Variation</span>
    <div className="hy-choices" role="group" aria-label="Variation">{(['A', 'B', 'C'] as const).map(variant =>
      <Chip key={variant} disabled={disabled} selected={value.variant === variant}
        onClick={() => choose({ variant })}>{variant}</Chip>)}</div>
    <span className="hy-label">Duration</span>
    <SegmentedChoice<Strength['chosenMinutes']>
      label={FOCUS_LABELS[value.focus] + ' · ' + value.variant + ' duration'}
      options={[{ value: 30, label: '30 min' }, { value: 45, label: '45 min' }, { value: 60, label: '60 min' }]}
      value={value.chosenMinutes}
      disabled={disabled}
      onChange={chosenMinutes => choose({ chosenMinutes })}
    />
  </>
}
