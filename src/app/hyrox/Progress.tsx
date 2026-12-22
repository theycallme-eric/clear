import { Card } from '../../ui/card'
import type { Workspace } from './navigation'

export function Progress({ track }: Workspace) {
  return <Card heading="Training progress"><p>Started · {track.activation_date}</p></Card>
}
