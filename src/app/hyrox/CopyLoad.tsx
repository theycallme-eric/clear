import { useId } from 'react'
import { Button } from '../../design-system/index'
import { validLiftWeight, type LiftRow } from './lift-draft'

function eligible(row: LiftRow) {
  return !row.archived && row.basis === 'per hand' && row.movement.exerciseId !== 'goblet-squat' &&
    /^(dumbbells|dumbbells, bench|bodyweight or dumbbells)$/.test(row.movement.equipment)
}

interface Props {
  source: LiftRow
  rows: LiftRow[]
  onCopy: (next: LiftRow[], first: LiftRow) => void
}

export function CopyLoad({ source, rows, onCopy }: Props) {
  const description = useId()
  if (!eligible(source) || !validLiftWeight(source.weight)) return null
  const targets = rows.filter(row => eligible(row) && row.weight === '')
  if (!targets.length) return null
  const amount = source.weight + ' ' + source.unit + ' per hand'

  function copy() {
    const next = rows.map(row => targets.includes(row)
      ? { ...row, weight: source.weight, unit: source.unit, originalWeight: source.originalWeight }
      : row)
    onCopy(next, next[rows.indexOf(targets[0])])
  }

  return <div className="hx-copy-load hy-stack-tight">
    <Button size="sm" aria-describedby={description}
      aria-label={'Copy ' + amount + ' from ' + source.movement.exercise}
      onClick={copy}>Copy {amount}</Button>
    <span className="hy-review-small" id={description}>{targets.map(row => row.movement.exercise).join(', ')}</span>
  </div>
}
