import type {Session} from './flexible-plan-model';
export function RunPrescription({session}:{session:Session}){
 const p=session.prescription;if(!p)return null;const d=p.display;
 const facts=[...(p.targetKm?[['Distance',p.targetKm+' km']]:[]),...(d?.zone?[['HR zone',d.zone]]:[]),...(d?.intervals?[['Intervals',d.intervals]]:[]),...(d?.recovery?[['Recovery',d.recovery]]:[]),...(d?.warmup?[['Warm-up',d.warmup]]:[]),...(d?.cooldown?[['Cool-down',d.cooldown]]:[]),...(d?.pace?[['Goal pace',d.pace]]:[])];
 return <dl className="hx-run-facts">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
