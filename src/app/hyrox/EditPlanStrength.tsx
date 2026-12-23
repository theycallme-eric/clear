import { Chip } from '../../design-system/index'
import { strengthCatalog } from '../../state/hyrox/recipes'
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
    <div className="hy-choices">{(['upper', 'lower', 'full_body'] as const).map(focus =>
      <Chip key={focus} disabled={disabled} selected={value.focus === focus}
        onClick={() => choose({ focus })}>{FOCUS_LABELS[focus]}</Chip>)}</div>
    <span className="hy-label">Variation</span>
    <div className="hy-choices">{(['A', 'B', 'C'] as const).map(variant =>
      <Chip key={variant} disabled={disabled} selected={value.variant === variant}
        onClick={() => choose({ variant })}>{variant}</Chip>)}</div>
    <span className="hy-label">Duration</span>
    <div className="hy-choices">{([30, 45, 60] as const).map(chosenMinutes =>
      <Chip key={chosenMinutes} disabled={disabled} selected={value.chosenMinutes === chosenMinutes}
        onClick={() => choose({ chosenMinutes })}>{chosenMinutes} min</Chip>)}</div>
  </>
}
