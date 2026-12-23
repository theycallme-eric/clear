import { useId, useState } from 'react'
import { FolderTabCard, TabPanel } from '../ui/folder-tabs'
import { Heading, HeadingSection } from '../ui/Heading'

const groups = {
  2: ['History', 'Favorites'],
  3: ['Plan', 'Workouts', 'Progress'],
  4: ['Plan', 'Runs', 'Strength', 'History'],
  long: ['Training plan', 'Team coordination', 'Run history', 'Strength progress'],
}
function Pair({ size }: { size: keyof typeof groups }) {
  const [active, setActive] = useState(0)
  const base = useId()
  const tabs = groups[size].map((label, index) => ({ label, disabled: size === 'long' && index === 1 }))
  return <>{['Inset', 'Full bleed'].map((layout, index) => {
    const idBase = base + '-' + index
    return <HeadingSection key={layout} className={index ? 'hx-gallery-bleed' : undefined}>
      <FolderTabCard tabs={tabs} active={active} onChange={setActive} idBase={idBase} aria-label={layout + ' ' + size}>
        {tabs.map(({ label }, i) => <TabPanel key={label} idBase={idBase} active={active} index={i}>
          <Heading className="h4">{label}</Heading>
          <p>{layout} · {tabs.length} tabs</p>
        </TabPanel>)}
      </FolderTabCard>
    </HeadingSection>
  })}</>
}
export function LongTabs() {
  return <div className="hx-gallery hy-stack"><Pair size="long" /></div>
}
export function AttachedExamples() {
  return <div className="hx-gallery hy-stack"><Pair size={2} /><Pair size={3} /><Pair size={4} /></div>
}
