import { ChamferedFrame, Check } from '../design-system/index'
import './SegmentedChoice.css'

type Option<T> = { value: T; label: string }

interface SegmentedChoiceProps<T> {
  label: string
  value: T
  options: readonly [Option<T>, Option<T>] | readonly [Option<T>, Option<T>, Option<T>]
  onChange: (value: T) => void
  disabled?: boolean
}

/** Controlled choice for two or three short labels. Values must be distinct. */
export function SegmentedChoice<T extends string | number>({
  label, value, options, onChange, disabled = false,
}: SegmentedChoiceProps<T>) {
  const index = options.findIndex(item => item.value === value)
  return (
    <ChamferedFrame role="selection" cornerSize="sm" trace={false} style={{ padding: 0 }}>
      <div role="group" aria-label={label} className="clr-segmented">
        {index >= 0 && (
          <span aria-hidden="true" className="clr-segmented__fill"
            style={{ width: 100 / options.length + '%', transform: 'translateX(' + index * 100 + '%)' }} />
        )}
        {options.map(item => (
          <button key={item.value} type="button" disabled={disabled} aria-pressed={item.value === value}
            onClick={() => { if (value !== item.value) onChange(item.value) }}>
            {item.value === value && <Check size={13} aria-hidden="true" />}
            {item.label}
          </button>
        ))}
      </div>
    </ChamferedFrame>
  )
}
