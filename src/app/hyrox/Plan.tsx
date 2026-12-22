import { Button } from '../../design-system/index'
import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function Plan({ view, date, openDay }: Workspace) {
  return (
    <Card heading={view === 'month' ? 'Month' : 'Week'}>
      <Button variant="secondary" onClick={() => openDay(date)}>Open {date}</Button>
    </Card>
  )
}
