
export type Kind = 'run' | 'workout';
export type Modality = 'run' | 'strength' | 'other';
export type Focus = 'upper' | 'lower' | 'full_body';
export type RunPurpose = 'easy'|'speed'|'hybrid'|'other';
export type RunMetrics = {purpose:RunPurpose;pace?:number;hr?:number;distance?:number};
export type ExerciseLoad = {exercise:string;load:number;unit:'lb'|'kg'};
export interface AuthoredPrescription {purpose?:string;targetMinutes?:number;targetKm?:number;effort?:string;instructions:string[];shorten?:string;includesWarmupCooldown?:boolean;note?:string;display?:{zone?:string;intervals?:string;recovery?:string;warmup?:string;cooldown?:string;pace?:string}}
export interface Session {
  recipe?:{id:string;contentRevision:string}; id:string; kind:Kind; date:string; originalDate:string; optional?:boolean; doseOverrides?:{mainSetsCap?:number;omitOptionalPractice?:boolean};
  title:string; originalTitle:string; minutes?:number;
  originalMinutes?:number; originalFocus?:Focus; originalVariant?:string;
  focus?:Focus; variant?:string; shared?:boolean; runPurpose?:'easy'|'long'|'tempo'|'intervals'|'practice';prescription?:AuthoredPrescription;sessionKind?:string;hybridId?:string;roundsOrSegments?:number;modifier?:string;authoredInstructions?:string[];
}
export interface Activity {
  id:string; date:string; title:string; modality:Modality;
  minutes?:number; note?:string; componentId?:string;
  plannedTitle?:string; plannedDate?:string; voided?:boolean; contentId?:string; contentRevision?:string;
  run?:RunMetrics; loads?:ExerciseLoad[];
  revisions?:Activity[]; doseOverrides?:{mainSetsCap?:number;omitOptionalPractice?:boolean};
}
export interface FlexState {
  next:number;
  knownDates:string[]; sessions:Session[]; activities:Activity[];
}
export const FOCUS_LABELS:Record<Focus,string>={upper:'Upper body',lower:'Lower body',full_body:'Full body'};
export const validDate=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
export function addDays(date:string,n:number){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
export function shortDate(date:string){return new Date(date+'T00:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'})}
export function weekDates(date:string){const d=new Date(date+'T00:00:00Z');const monday=addDays(date,-((d.getUTCDay()+6)%7));return Array.from({length:7},(_,i)=>addDays(monday,i))}
export const activeActivities=(s:FlexState)=>s.activities.filter(a=>!a.voided);
export const isDone=(s:FlexState,id:string)=>activeActivities(s).some(a=>a.componentId===id);
export const onDate=(s:FlexState,date:string)=>s.sessions.filter(c=>c.date===date);
export function dayType(s:FlexState,date:string){
  const kinds=new Set(onDate(s,date).map(c=>c.kind));
  return kinds.size===2?'both':kinds.has('run')?'run':kinds.has('workout')?'workout':s.knownDates.includes(date)?'rest':'unplanned';
}
export function dayStatus(s:FlexState,date:string):'todo'|'partial'|'done'|undefined {
  const list=onDate(s,date).filter(c=>!c.optional);if(!list.length)return undefined;
  const n=list.filter(c=>isDone(s,c.id)).length;return n===list.length?'done':n?'partial':'todo';
}
function requireDate(date:string){if(!validDate(date))throw Error('Choose a valid date.')}
function requireSlot(s:FlexState,kind:Kind,date:string,except?:string){
  if(s.sessions.some(c=>c.kind===kind&&c.date===date&&c.id!==except))throw Error('That day already has a '+(kind==='run'?'run':'strength session')+'. Choose another day; nothing was overwritten.');
}
export function moveSession(s:FlexState,id:string,date:string):FlexState {
  requireDate(date);const c=s.sessions.find(c=>c.id===id);if(!c)throw Error('Choose a session to move.');
  if(isDone(s,id))throw Error('This session is already complete. Its recorded activity is preserved.');
  if(date===c.date)throw Error('Choose a different day.');
  requireSlot(s,c.kind,date,id);
  return {...s,knownDates:[...new Set([...s.knownDates,date])],sessions:s.sessions.map(c=>c.id===id?{...c,date}:c)};
}
export function addSession(s:FlexState,input:{kind:Kind;date:string;title:string;minutes?:number;focus?:Focus;variant?:string}):FlexState {
  requireDate(input.date);requireSlot(s,input.kind,input.date);
  if(!input.title.trim())throw Error('Give the session a name.');
  if(input.minutes!==undefined&&(!Number.isFinite(input.minutes)||input.minutes<=0))throw Error('Duration must be a positive number, or left blank.');
  if(input.kind==='workout'&&input.focus&&![30,45,60].includes(input.minutes||0))throw Error('Choose 30, 45 or 60 minutes.');
  const c:Session={...input,id:'added-'+s.next,title:input.title.trim(),originalDate:input.date,originalTitle:input.title.trim(),...(input.minutes?{originalMinutes:input.minutes,...(input.focus?{originalFocus:input.focus,originalVariant:input.variant}:{})}:{})};
  return {...s,next:s.next+1,knownDates:[...new Set([...s.knownDates,input.date])],sessions:[...s.sessions,c]};
}
export function recordActivity(s:FlexState,input:{date:string;title:string;modality:Modality;minutes?:number;note?:string;componentId?:string;run?:RunMetrics;loads?:ExerciseLoad[]}):FlexState {
  requireDate(input.date);if(!input.title.trim())throw Error('Name the activity you actually did.');
  if(input.minutes!==undefined&&(!Number.isFinite(input.minutes)||input.minutes<=0))throw Error('Duration must be a positive number, or left blank.');
  if(input.run){if(input.modality!=='run')throw Error('Running measurements need a run activity.');for(const field of ['pace','hr','distance'] as const){const n=input.run[field];if(n!==undefined&&(!Number.isFinite(n)||n<=0))throw Error('Use positive running measurements or leave them blank.')}if(input.run.hr!==undefined&&!Number.isInteger(input.run.hr))throw Error('Average heart rate must be a whole number.');if(!['easy','speed','hybrid','other'].includes(input.run.purpose))throw Error('Choose a running session type.');}
  for(const row of input.loads||[]){if(!row.exercise.trim()||!Number.isFinite(row.load)||row.load<=0||!['lb','kg'].includes(row.unit))throw Error('Each exercise needs a name, positive load and lb or kg.');}
  const c=input.componentId?s.sessions.find(c=>c.id===input.componentId):undefined;
  if(input.componentId&&!c)throw Error('That planned session is no longer available.');
  if(c&&((input.modality==='run')!==(c.kind==='run')))throw Error('A run can count toward a planned run; strength or other activity can count toward a workout.');
  if(c&&isDone(s,c.id))throw Error('That planned session is already complete. Choose another planned session or record without a planned match.');
  const recipe = c?.recipe;
  const activity:Activity={
    ...input, title:input.title.trim(), id:'activity-'+s.next,
    ...(c && {plannedTitle:c.title, plannedDate:c.date}),
    ...(recipe && {
      contentId:recipe.id, contentRevision:recipe.contentRevision,
      ...(c?.doseOverrides && {doseOverrides:{...c.doseOverrides}}),
    }),
  };
  return {...s,next:s.next+1,activities:[...s.activities,activity]};
}
export function toggleSession(s:FlexState,id:string,done:boolean,date:string):FlexState {
  if(!done)return {...s,activities:s.activities.map(a=>a.componentId===id&&!a.voided?{...a,voided:true}:a)};
  if(isDone(s,id))return s;
  const c=s.sessions.find(c=>c.id===id);if(!c)throw Error('Session not found.');
  // A checkoff records completion, never copies planned minutes into actuals.
  return recordActivity(s,{date,title:c.title,modality:c.kind==='run'?'run':'strength',componentId:id});
}
/** A detailed log can enrich a quick checkoff without creating another activity. */
export function saveActivity(s:FlexState,input:Parameters<typeof recordActivity>[1]):FlexState {
 const existing=input.componentId?activeActivities(s).find(a=>a.componentId===input.componentId):undefined;
 if(!existing)return recordActivity(s,input);
 const validated=recordActivity({...s,activities:s.activities.filter(a=>a.id!==existing.id)},input).activities.at(-1)!;
 const {revisions,...snapshot}=existing;
 const updated:Activity={...validated,id:existing.id,plannedTitle:existing.plannedTitle,plannedDate:existing.plannedDate,contentId:existing.contentId||validated.contentId,contentRevision:existing.contentRevision||validated.contentRevision,doseOverrides:existing.doseOverrides,revisions:[...(revisions||[]),snapshot]};
 return {...s,activities:s.activities.map(a=>a.id===existing.id?updated:a)};
}
export function undoActivity(s:FlexState,id:string):FlexState {return {...s,activities:s.activities.map(a=>a.id===id?{...a,voided:true}:a)}}
export function changeWorkout(s:FlexState,id:string,value:{focus:Focus;variant:string;minutes:number|null}):FlexState {
  if(!s.sessions.some(c=>c.id===id&&c.kind==='workout'))throw Error('Choose an existing strength session.');
  if(isDone(s,id))throw Error('Completed activity keeps its original workout details.');
  if(!value.minutes||![30,45,60].includes(value.minutes))throw Error('Choose a duration first.');
  return {...s,sessions:s.sessions.map(c=>{if(c.id!==id)return c;if(c.sessionKind==='hybrid'&&c.focus===value.focus&&c.variant===value.variant)return {...c,minutes:value.minutes!};return {...c,...value,minutes:value.minutes!,title:FOCUS_LABELS[value.focus]+' · '+value.variant,sessionKind:'strength',hybridId:undefined,roundsOrSegments:undefined,modifier:undefined,authoredInstructions:undefined}})};
}
export function validatePlan(value:unknown):FlexState {
  const s=value as FlexState;
  if(!s||!Array.isArray(s.sessions)||!Array.isArray(s.activities)||!Array.isArray(s.knownDates)||!s.knownDates.every(validDate)||!Number.isInteger(s.next)||s.next<1)throw Error('Unknown plan record.');
  const ids=new Set<string>(),slots=new Set<string>();
  for(const c of s.sessions){const slot=c.date+':'+c.kind;if(ids.has(c.id)||slots.has(slot)||!validDate(c.date)||!validDate(c.originalDate)||!['run','workout'].includes(c.kind)||typeof c.title!=='string')throw Error('Invalid plan session.');ids.add(c.id);slots.add(slot)}
  const completed=new Set<string>();
  for(const a of s.activities){const c=a.componentId?s.sessions.find(c=>c.id===a.componentId):undefined;if(ids.has(a.id)||!validDate(a.date)||typeof a.title!=='string'||!['run','strength','other'].includes(a.modality)||(a.componentId&&(!c||!a.plannedTitle||!validDate(a.plannedDate||'')||(a.modality==='run')!==(c.kind==='run'))))throw Error('Invalid plan activity.');if(a.componentId&&!a.voided){if(completed.has(a.componentId))throw Error('Duplicate completion.');completed.add(a.componentId)}ids.add(a.id)}
  return s;
}
export function parsePace(value:string){if(!value.trim())return undefined;const parts=value.trim().split(':');const n=parts.length===2&&/^\d+$/.test(parts[0])&&/^\d{1,2}$/.test(parts[1])&&Number(parts[1])<60?Number(parts[0])+Number(parts[1])/60:parts.length===1?Number(value):NaN;if(!Number.isFinite(n)||n<=0)throw Error('Enter pace as minutes:seconds per mile, for example 10:30.');return n;}
export function paceLabel(value:number){const sec=Math.round(value*60);return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');}

// Scope the prescription by scheduled day. A linked activity keeps its
// occurrence even when its performed date or the chart window changes.
export function requiredSessions(state: FlexState, week?: readonly string[]) {
  const credited = new Set(activeActivities(state).map(row => row.componentId))
  const run = { complete: 0, total: 0 }
  const workout = { complete: 0, total: 0 }
  for (const session of state.sessions) {
    if (session.optional || (week && !week.includes(session.date))) continue
    const tally = session.kind === 'run' ? run : workout
    tally.total++
    if (credited.has(session.id)) tally.complete++
  }
  return { run, workout, total: run.total + workout.total, complete: run.complete + workout.complete }
}
