import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Button,Chip,Checkbox,Input,IconButton,Pencil} from '../../design-system/index';
import {Card,CardActions} from '../card';
import {Select} from '../select';
import {CollapsibleSection} from '../collapsible-section';
import {DayPicker} from './DayPicker';
import {DayEditDialog} from './DayEditDialog';
import './FlexiblePlan.css';
import {activeActivities,addDays,addSession,changeWorkout,dayType,FOCUS_LABELS,isDone,moveSession,onDate,saveActivity,shortDate,toggleSession,parsePace,paceLabel,type RunPurpose,type FlexState,type Focus,type Kind,type Modality,type Session} from './flexible-plan-model';

type Draft={mode:'move'|'split'|'add'|'log';componentId:string;date:string;title:string;minutes:string;kind:Kind;modality:Modality;focus:Focus;variant:string;linkId:string;note:string};
type Props={state:FlexState;selected:string;tab:number;view:'week'|'month';route:(values:Record<string,string>)=>void;commit:(op:(s:FlexState)=>FlexState,message:string)=>Promise<void>;standalone?:boolean;readOnly?:boolean;renderSession?:(session:Session)=>ReactNode;onShowLibrary?:()=>void};
const TYPES:Record<string,string>={run:'Run',workout:'Strength',both:'Both',rest:'Rest',unplanned:'Unplanned'};
export function FlexiblePlan(props:Props){
 return <DayContent key={props.selected + '/' + props.tab} {...props}/>
}
function DayContent({state,selected,route,commit,readOnly=false,renderSession}:Props){
 const [draft,setDraft]=useState<Draft|null>(null),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 const [editing,setEditing]=useState(false);
 const [runValues,setRunValues]=useState({purpose:'easy',pace:'',hr:'',distance:''}),[loadRows,setLoadRows]=useState<{exercise:string;load:string;unit:'lb'|'kg'}[]>([]);
 const formRef=useRef<HTMLDivElement>(null),dayRef=useRef<HTMLDivElement>(null);
 const sessions=onDate(state,selected),activities=activeActivities(state),pending=sessions.filter(c=>!isDone(state,c.id));
 const mode=draft?.mode;
 useEffect(()=>{if(mode){formRef.current?.scrollIntoView({block:'start',behavior:'instant'});formRef.current?.querySelector<HTMLElement>('input,select,button')?.focus({preventScroll:true})}},[mode]);
 const patch=(v:Partial<Draft>)=>{setDraft(d=>d?{...d,...v}:d);setError('')};
 function open(mode:Draft['mode'],component?:Session){const target=component||(sessions.length===1?sessions[0]:undefined),current=mode==='log'&&target?activities.find(a=>a.componentId===target.id):undefined;const purpose=target?.prescription?.purpose||'';setError('');setRunValues({purpose:current?.run?.purpose||(purpose.startsWith('steady')||purpose.includes('pickups')?'speed':purpose.includes('hybrid')||purpose.includes('partner')||purpose==='race'?'hybrid':'easy'),pace:current?.run?.pace?paceLabel(current.run.pace):'',hr:current?.run?.hr?String(current.run.hr):'',distance:current?.run?.distance?String(current.run.distance):''});setLoadRows((current?.loads||[]).map(l=>({...l,load:String(l.load)})));setDraft({mode,componentId:target?.id||pending[0]?.id||'',date:mode==='move'||mode==='split'?addDays(selected,1):current?.date||selected,title:mode==='add'?'Easy run':current?.title||(mode==='log'&&target?target.title:''),minutes:current?.minutes?String(current.minutes):'',kind:'run',modality:current?.modality||(mode==='log'&&target?(target.kind==='run'?'run':'strength'):'other'),focus:'upper',variant:'A',linkId:mode==='log'&&target?target.id:'',note:current?.note||''})}

 async function perform(op:(s:FlexState)=>FlexState,message:string){try{await commit(op,message);setError('')}catch(e){setError((e as Error).message)}}
 async function save(){if(!draft)return;setSaving(true);try{
  const d=draft,minutes=d.minutes.trim()?Number(d.minutes):undefined;
  await commit(s=>d.mode==='move'||d.mode==='split'?moveSession(s,d.componentId,d.date):d.mode==='add'?addSession(s,{kind:d.kind,date:d.date,title:d.kind==='run'?d.title:FOCUS_LABELS[d.focus]+' · '+d.variant,minutes:d.kind==='run'?minutes:Number(d.minutes||45),...(d.kind==='workout'?{focus:d.focus,variant:d.variant}:{})}):saveActivity(s,{date:d.date,title:d.title,modality:d.modality,minutes,note:d.note.trim()||undefined,componentId:d.linkId||undefined,...(d.modality==='run'?{run:{purpose:runValues.purpose as RunPurpose,pace:parsePace(runValues.pace),hr:runValues.hr.trim()?Number(runValues.hr):undefined,distance:runValues.distance.trim()?Number(runValues.distance):undefined}}:{}),...(d.modality==='strength'&&loadRows.length?{loads:loadRows.map(row=>({exercise:row.exercise.trim(),load:Number(row.load),unit:row.unit}))}:{})}),d.mode==='split'?'Day split. Both sessions kept their identities.':d.mode==='move'?'Session moved. The original prescription is preserved.':d.mode==='add'?'Session added to the plan.':'Activity recorded.');
  setDraft(null);setError('');setEditing(false);route({date:d.date});dayRef.current?.scrollIntoView({block:'start',behavior:'instant'});dayRef.current?.focus({preventScroll:true});
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 function cancel(){setDraft(null);setError('');dayRef.current?.scrollIntoView({block:'start',behavior:'instant'});dayRef.current?.focus({preventScroll:true})}
 const editor=draft&&<div ref={formRef} className="hy-editor"><Card heading={{move:'Move session',split:'Split this day',add:'Add session',log:draft.modality==='run'?'Log run':draft.modality==='strength'?'Log workout':'Log activity'}[draft.mode]}>
  <div className="hy-stack">
   {(draft.mode==='split'||draft.mode==='move')&&state.sessions.some(c=>c.date===selected&&c.runPurpose==='practice')&&<p className="hy-note">This is part of combined run–station practice. Moving it changes that session’s purpose; record only the work actually performed.</p>}
   {draft.mode==='split'&&<Select label="Session to move" value={draft.componentId} onChange={componentId=>patch({componentId})} options={pending.map(c=>({value:c.id,label:c.kind==='run'?'Run · '+c.title:'Strength · '+c.title}))}/>}
   {(draft.mode==='split'||draft.mode==='move')&&<><p className="hy-note">{state.sessions.find(c=>c.id===draft.componentId)?.title} · from {shortDate(selected)}. Its instructions and identity move with it.</p>{state.sessions.find(c=>c.id===draft.componentId)?.shared&&<p className="hy-note">This changes just this shared session. The Sunday/Monday pattern stays in place.</p>}</>}
   {draft.mode==='add'&&<Select label="Session type" value={draft.kind} onChange={kind=>patch({kind:kind as Kind,minutes:kind==='workout'?'45':''})} options={[{value:'run',label:'Run'},{value:'workout',label:'Strength'}]}/>}
   {draft.mode==='log'&&<Select label="Activity type" value={draft.modality} onChange={modality=>patch({modality:modality as Modality,linkId:''})} options={[{value:'other',label:'Other activity (for example, a class)'},{value:'run',label:'Run'},{value:'strength',label:'Strength'}]}/>}
   <Input label={draft.mode==='log'?'Performed on':'Scheduled for'} type="date" value={draft.date} onChange={date=>patch({date})}/>
   {(draft.mode==='log'||draft.mode==='add'&&draft.kind==='run')&&<Input label={draft.mode==='log'?'Activity name':'Session name'} value={draft.title} onChange={title=>patch({title})}/>}
   {draft.mode==='add'&&draft.kind==='workout'&&<><Select label="Focus" value={draft.focus} onChange={focus=>patch({focus:focus as Focus})} options={Object.entries(FOCUS_LABELS).map(([value,label])=>({value,label}))}/><Select label="Variation" value={draft.variant} onChange={variant=>patch({variant})} options={['A','B','C'].map(value=>({value,label:value}))}/><Select label="Time available" value={draft.minutes||'45'} onChange={minutes=>patch({minutes})} options={[30,45,60].map(v=>({value:String(v),label:v+' minutes'}))}/></>}
   {(draft.mode==='log'||draft.mode==='add'&&draft.kind==='run')&&<Input label={draft.mode==='log'?'Actual minutes (optional)':'Planned minutes (optional)'} type="number" value={draft.minutes} onChange={minutes=>patch({minutes})}/>}

   {draft.mode==='log'&&draft.modality==='run'&&<section aria-label="Run details" className="hy-stack-tight"><Select label="Run purpose" value={runValues.purpose} onChange={purpose=>setRunValues({...runValues,purpose})} options={[{value:'easy',label:'Easy run'},{value:'speed',label:'Tempo / intervals'},{value:'hybrid',label:'HYROX / hybrid'},{value:'other',label:'Other run'}]}/><Input label="Average pace" value={runValues.pace} onChange={pace=>setRunValues({...runValues,pace})} unit="min/mi" helperText="Minutes:seconds, for example 10:30."/><Input label="Average heart rate" value={runValues.hr} onChange={hr=>setRunValues({...runValues,hr})} inputMode="numeric" unit="bpm"/><Input label="Distance" value={runValues.distance} onChange={distance=>setRunValues({...runValues,distance})} inputMode="decimal" unit="mi"/></section>}
   {draft.mode==='log'&&<><Select label="Count toward a planned session" value={draft.linkId} onChange={linkId=>patch({linkId})} options={[{value:'',label:'No planned session'},...state.sessions.filter(c=>(draft.modality==='run'?c.kind==='run':c.kind==='workout')).map(c=>({value:c.id,label:shortDate(c.date)+' · '+c.title+(isDone(state,c.id)?' · update saved entry':'')}))]}/><Input label="Notes (optional)" value={draft.note} onChange={note=>patch({note})}/></>}
   {draft.mode==='log'&&draft.modality==='strength'&&<CollapsibleSection label="Exercise loads (optional)"><div className="hy-stack">{loadRows.map((row,i)=><div className="hy-stack-tight" key={i}><Input label={'Exercise '+(i+1)} value={row.exercise} onChange={exercise=>setLoadRows(rows=>rows.map((r,n)=>n===i?{...r,exercise}:r))}/><Input label={'Load '+(i+1)} value={row.load} inputMode="decimal" onChange={load=>setLoadRows(rows=>rows.map((r,n)=>n===i?{...r,load}:r))}/><Select label={'Load unit '+(i+1)} value={row.unit} onChange={unit=>setLoadRows(rows=>rows.map((r,n)=>n===i?{...r,unit:unit as 'lb'|'kg'}:r))} options={[{value:'lb',label:'Pounds'},{value:'kg',label:'Kilograms'}]}/><Button size="sm" variant="quiet" onClick={()=>setLoadRows(rows=>rows.filter((_,n)=>n!==i))}>Remove exercise {i+1}</Button></div>)}<Button size="sm" onClick={()=>setLoadRows(rows=>[...rows,{exercise:'',load:'',unit:'lb'}])}>Add exercise</Button><p className="hy-review-small">Use a consistent per-hand or total load; include sets/reps in Notes if useful.</p></div></CollapsibleSection>}
   {error&&<p className="hy-feedback" role="alert">{error}</p>}
   <CardActions><Button variant="primary" loading={saving} onClick={save}>{draft.mode==='log'?'Save activity':draft.mode==='add'?'Add to plan':'Save change'}</Button><Button disabled={saving} onClick={cancel}>Cancel</Button></CardActions>
  </div>
 </Card></div>;
 return <div className="hy-stack" ref={dayRef} tabIndex={-1}><div className="hx-day-navigation"><DayPicker date={selected} state={state} onDate={date=>route({date})}/><IconButton disabled={readOnly} label="Edit plan" icon={<Pencil size={18}/>} aria-haspopup="dialog" onClick={()=>setEditing(true)}/></div>
  {sessions.map(c=><Card key={c.id} heading={c.title} meta={c.minutes?c.minutes+' min':c.prescription?.targetKm?c.prescription.targetKm+' km':undefined}><div className="hy-stack-tight">
   {c.optional&&<span className="hy-label">Optional</span>}
   {c.kind==='workout'&&c.focus&&<div className="hy-choices" aria-label="Time available">{[30,45,60].map(minutes=><Chip key={minutes} disabled={readOnly||isDone(state,c.id)} selected={c.minutes===minutes} aria-label={c.title+' '+minutes+' minutes'} onClick={()=>perform(s=>changeWorkout(s,c.id,{focus:c.focus!,variant:c.variant||'A',minutes}),'Duration changed.')}>{minutes} min</Chip>)}</div>}
   {renderSession?.(c)}
   <div className="hx-log-actions"><Checkbox disabled={readOnly} label="Complete" aria-label={(c.kind==='run'?'Run':'Strength')+' complete'} checked={isDone(state,c.id)} onChange={done=>perform(s=>toggleSession(s,c.id,done,selected),done?'Session checked off.':'Completion undone.')}/><Button disabled={readOnly||!isDone(state,c.id)} variant="primary" onClick={()=>open('log',c)}>{c.kind==='run'?'Log run':'Log workout'}</Button></div>
  </div></Card>)}
  {!sessions.length&&<Card heading={TYPES[dayType(state,selected)]}><CardActions><Button disabled={readOnly} variant="primary" onClick={()=>open('log')}>Log activity</Button></CardActions></Card>}
  {editor}
  {!draft&&error&&<p role="alert" className="hy-feedback">{error}</p>}
  <DayEditDialog open={editing} date={selected} state={state} commit={commit} onClose={()=>setEditing(false)}/>
 </div>;
}
