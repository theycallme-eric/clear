import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function Day({ day }: Workspace & { day: string }) {
  return <Card heading="Training day"><p>{day}</p></Card>
}
