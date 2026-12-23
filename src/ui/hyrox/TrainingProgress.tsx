import {useId,useState} from 'react';
import {Progress} from '../../design-system/index';
import {Card} from '../card';
import {Select} from '../select';
import {CollapsibleSection} from '../collapsible-section';
import {activeActivities,isDone,paceLabel,shortDate,weekDates,type FlexState} from './flexible-plan-model';
type Point={id:string;date:string;value:number};
function ObservationChart({title,points,unit,empty,format=(n:number)=>String(Math.round(n*10)/10)}:{title:string;points:Point[];unit:string;empty:string;format?:(n:number)=>string}){
 const id=useId(),values=points.map(p=>p.value),min=Math.min(...values),max=Math.max(...values),range=max-min||Math.max(Math.abs(max)*.1,1);
 const x=(i:number)=>points.length===1?150:20+i/(points.length-1)*260,y=(n:number)=>105-(n-min)/range*80;
 return <Card heading={title}><div className="hy-stack-tight">{!points.length?<p className="hy-note">{empty}</p>:<><svg className="hy-progress-chart" viewBox="0 0 300 136" role="img" aria-labelledby={id}><title id={id}>{title}, {unit}, {points.length} recorded observations. Exact values in the table below.</title><path d="M20 15V110H280" className="hy-progress-chart__axis"/>{points.length>1&&<polyline points={points.map((p,i)=>x(i)+','+y(p.value)).join(' ')} className="hy-progress-chart__line"/>}{points.map((p,i)=><circle key={p.id} cx={x(i)} cy={y(p.value)} r="3" className="hy-progress-chart__point"/>)}<text x="20" y="132">{points[0].date.slice(5)}</text>{points.length>1&&<text x="280" y="132" textAnchor="end">{points.at(-1)!.date.slice(5)}</text>}</svg><p className="hy-review-small">{unit} · {points.length===1?'One observation; more logs will form a trend.':'Recorded values by performed date.'}</p><CollapsibleSection label={title+' values'}><table className="hy-progress-values"><thead><tr><th scope="col">Performed</th><th scope="col">{unit}</th></tr></thead><tbody>{points.map(p=><tr key={p.id}><th scope="row">{shortDate(p.date)}</th><td>{format(p.value)}</td></tr>)}</tbody></table></CollapsibleSection></> }</div></Card>
}
/** Reference pattern: completion, pace, HR and per-exercise loads; no extras score. */
export function TrainingProgress({state,selected}:{state:FlexState;selected:string}){
 const [filter,setFilter]=useState('all'),[exercise,setExercise]=useState('');
 const dates=weekDates(selected),planned=state.sessions.filter(c=>dates.includes(c.date)&&!c.optional),done=planned.filter(c=>isDone(state,c.id));
 const records=activeActivities(state).slice().sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const running=records.filter(a=>a.run&&(filter==='all'||a.run.purpose===filter));
 const pace=running.filter(a=>a.run?.pace!==undefined).map(a=>({id:a.id,date:a.date,value:a.run!.pace!})),hr=running.filter(a=>a.run?.hr!==undefined).map(a=>({id:a.id,date:a.date,value:a.run!.hr!}));
 const exercises=[...new Set(records.flatMap(a=>(a.loads||[]).map(l=>l.exercise.trim())))].sort(),chosen=exercises.includes(exercise)?exercise:exercises[0]||'';
 const loads=records.flatMap(a=>{const values=(a.loads||[]).filter(l=>l.exercise.trim()===chosen).map(l=>l.load*(l.unit==='kg'?2.2046226218:1));return values.length?[{id:a.id,date:a.date,value:Math.max(...values)}]:[]});
 return <div className="hy-stack"><Card heading="This week's plan" meta={dates[0].slice(5)+' – '+dates[6].slice(5)}><div className="hy-stack-tight">{planned.length?<><p>{done.length} of {planned.length} planned sessions complete</p><Progress value={done.length} max={planned.length} label="Weekly completion"/><p className="hy-review-small">{(['run','workout'] as const).map(kind=>{const total=planned.filter(c=>c.kind===kind);return (kind==='run'?'Run':'Strength')+' '+total.filter(c=>isDone(state,c.id)).length+'/'+total.length}).join(' · ')}</p><p className="hy-review-small">A Both day has separate run and strength checkoffs. Rest days add no required sessions.</p></>:<p className="hy-note">No sessions scheduled for this week.</p>}</div></Card>
 <Card heading="Training progress"><p className="hy-note">Pace, heart rate and exercise loads from your logged sessions.</p><Select label="Running sessions" value={filter} onChange={setFilter} options={[{value:'all',label:'All runs and hybrid sessions'},{value:'easy',label:'Easy runs'},{value:'speed',label:'Tempo and intervals'}]}/></Card>
 <ObservationChart title="Running pace" points={pace} unit="min/mi" format={paceLabel} empty="Add a pace when logging a run to see it here."/>
 <ObservationChart title="Average heart rate" points={hr} unit="bpm" empty="Add an average heart rate when logging a run to see it here."/>
 <p className="hy-review-small">Compare sessions with similar purpose and conditions. Values are observations; no automatic fitness rating is assigned.</p>
 <Card heading="Strength progression"><Select label="Exercise" value={chosen} onChange={setExercise} disabled={!exercises.length} options={exercises.length?exercises.map(value=>({value,label:value})):[{value:'',label:'No exercise loads recorded'}]}/><p className="hy-review-small">Use the same per-hand or total-load convention each time. Reps, sets and movement quality remain relevant.</p></Card>
 <ObservationChart title="Exercise load" points={loads} unit="lb" empty="Add an exercise load when logging a workout to see it here."/>
 {loads.length>0&&<p className="hy-review-small">Highest recorded load for this exercise per session, with kilograms converted to pounds. This is a load history, not a strength score.</p>}
 </div>;
}
