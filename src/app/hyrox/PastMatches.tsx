import { Button } from '../../design-system/index'
import { Select } from '../../ui/select'
import type { Review } from './past-matches'

export function PastMatches({ review, choose, back, disabled }: {
  review: Review, choose: (choice: string) => void, back: () => void, disabled: boolean
}) {
  return <section className="hy-stack-tight" aria-label="Possible matches">
    {review.options.map(({ value, label, details }) => <div key={value}>
      <strong>{label}</strong>
      <p className="hy-review-small">{details}</p>
    </div>)}
    {!review.options.length && <p>No matches remain.</p>}
    <Select label="Save as" disabled={disabled} value={review.choice} onChange={choose}
      options={[{ value: '', label: 'Choose an option', disabled: true },
        ...review.options, { value: 'independent', label: 'Keep separate' }]} />
    <p className="hy-review-small">{review.choice.startsWith('edit:')
      ? 'Open the saved workout instead. This new draft will be discarded.'
      : review.choice.startsWith('link:') ? 'Count this activity toward the selected session.'
        : 'Keep separate adds a new activity without plan credit.'}</p>
    <Button size="sm" disabled={disabled} onClick={back}>Back to details</Button>
  </section>
}
