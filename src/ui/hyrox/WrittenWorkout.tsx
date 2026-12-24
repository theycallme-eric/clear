import {Card} from '../card';
import {ListFrame, ListRow} from '../composition';
type Movement = Parameters<typeof identity>[0] & {sets:number; reps:string | number}
export type WrittenWorkoutValue = {
  id:string; contentRevision:string; family:string; variant:string; targetMinutes:number;
  main:Movement[]; accessories:Movement[]; arms:Movement[]; core:Movement;
  optionalPractice?: (Parameters<typeof identity>[0] & {prescription:string}) | null
}

type Props = {
  workout: WrittenWorkoutValue;
  bare?: boolean;
  doseOverrides?: {mainSetsCap?:number; omitOptionalPractice?:boolean};
};

// Only catalog-backed prescriptions carry a CLEAR id. Authoring gaps remain
// visible as written. Neither the id nor an equipment option is a logged set.
function identity(row: {name:string; kind?:string; exercise_id?:string|null; modifier?:string; gapId?:string; localDefinitionId?:string; equipmentOptions?:string[]}) {
  return {
    'data-exercise-id': row.exercise_id ?? undefined,
    'data-binding': row.kind,
    'data-modifier': row.modifier,
    'data-catalog-gap': row.gapId,
    'data-local-definition': row.localDefinitionId,
    'data-equipment-options': row.equipmentOptions?.join(' ') || undefined,
  };
}

export function WrittenWorkout({workout:w, bare=false, doseOverrides}: Props) {
  const cap = doseOverrides?.mainSetsCap;
  const main = w.main.map(m => ({...m, sets:cap ? Math.min(m.sets, cap) : m.sets}));
  const required = [...main, ...w.accessories, ...w.arms, w.core];
  const practice = doseOverrides?.omitOptionalPractice ? null : w.optionalPractice;
  const body = <div className="hx-workout-overview" data-content-id={w.id} data-content-revision={w.contentRevision}>
    <p className="hy-note">{required.reduce((sum, row) => sum + row.sets, 0)} working sets · One pass</p>
    <ListFrame>
      {required.map((m,i) => <ListRow key={w.id + '-' + i}>
        <div className="hx-movement" {...identity(m)}>
          <span>{i === 0 && <span className="hx-anchor-label">Anchor</span>}{m.name}</span>
          <span className="hx-dose">{m.sets} × {m.reps}</span>
        </div>
      </ListRow>)}
    </ListFrame>
    {practice && <div className="hx-movement hx-practice" {...identity(practice)}>
      <span>{practice.name}</span><span className="hx-dose">{practice.prescription}</span>
    </div>}
  </div>;
  const title = w.family === 'full_body' ? 'Full body' : w.family === 'upper' ? 'Upper body' : 'Lower body';
  return bare ? body : <Card heading={title+' · '+w.variant} meta={w.targetMinutes+' min'}>{body}</Card>;
}
