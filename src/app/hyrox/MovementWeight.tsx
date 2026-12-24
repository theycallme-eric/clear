import { useId, type Ref } from 'react'
import { Input } from '../../design-system/index'
import { Select } from '../../ui/select'
import { convert } from './details'
import type { LiftRow } from './lift-draft'

interface Props {
  row: LiftRow
  inputRef?: Ref<HTMLInputElement | HTMLTextAreaElement>
  update: (change: Partial<LiftRow>) => void
}

export function MovementWeight({ row, inputRef, update }: Props) {
  const description = useId()
  const name = row.movement.exercise + ' weight'
  const unitName = row.unit === 'kg' ? 'Kilograms' : 'Pounds'

  function setWeight(weight: string) {
    const edit = { weight, originalWeight: undefined }
    if (!row.weight && +weight > 0 && !row.sets && row.suggested === undefined && row.target) {
      update({ ...edit, sets: String(row.target), suggested: true })
    } else if (!weight && row.suggested) {
      update({ ...edit, sets: '', suggested: undefined })
    } else update(edit)
  }

  function switchUnit(value: string) {
    const unit = value === 'kg' ? 'kg' : 'lb'
    if (unit === row.unit) return
    // With two choices, the second switch always returns to the typed or saved value.
    update({
      unit,
      weight: row.originalWeight ?? convert(row.weight, row.unit, unit),
      originalWeight: row.originalWeight === undefined && row.weight ? row.weight : undefined,
    })
  }

  return <>
    <span hidden id={description}>{unitName}</span>
    <Input inputRef={inputRef} label="Weight" aria-label={name} aria-describedby={description} inputMode="decimal"
      value={row.weight} onChange={setWeight} unit={
        <Select inUnitCap aria-label={name + ' unit, ' + unitName.toLowerCase()} value={row.unit} onChange={switchUnit}>
          <option value="lb">LB</option><option value="kg">KG</option>
        </Select>
      } />
  </>
}
