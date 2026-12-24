import {Heading} from '../Heading';
import {Fragment,type CSSProperties} from 'react';
import {Button,ChamferedFrame,Check,Clock,Pause,Skip,Rest} from '../../design-system/index';
import {Card} from '../card';

import './MonthCalendar.css';

export type CalendarStatus = 'todo'|'partial'|'done'|'skipped';
export interface MonthCalendarProps {
 externalNavigation?:boolean; today?:string; bare?:boolean; month:string; selectedDate:string; dayTypes:Record<string,string>;
 dayStatuses?:Record<string,CalendarStatus>; optionalDates?:string[];
 onMonth:(month:string)=>void; onDate:(date:string)=>void; onOpen:(date?:string)=>void;
}
const types:Record<string,{mark:string;label:string;role?:'structure'|'interaction'|'info'}>={run:{mark:'R',label:'Run',role:'interaction'},workout:{mark:'S',label:'Strength',role:'structure'},both:{mark:'B',label:'Both',role:'info'},rest:{mark:'—',label:'Rest'}};
const statuses:Record<CalendarStatus,{label:string;Glyph:typeof Check}>={todo:{label:'To do',Glyph:Clock},partial:{label:'Partly complete',Glyph:Pause},done:{label:'Completed',Glyph:Check},skipped:{label:'Skipped',Glyph:Skip}};
/** Month geometry over CLEAR's actual small frame and status glyph exports.
 * Home WeekStrip is the existing day-frame recipe; it remains unchanged.
 * Planned type owns the paired frame role, completion owns the separate glyph.
 */
export function MonthCalendar({externalNavigation=false,today,bare=false,month,selectedDate,dayTypes,dayStatuses={},optionalDates=[],onMonth,onOpen}:MonthCalendarProps){
 const [year,m]=month.split('-').map(Number);const first=new Date(Date.UTC(year,m-1,1));const count=new Date(Date.UTC(year,m,0)).getUTCDate();const offset=(first.getUTCDay()+6)%7;const rows=Math.ceil((offset+count)/7);const title=first.toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});const iso=(d:number)=>month+'-'+String(d).padStart(2,'0');
 const move=(delta:number)=>{const d=new Date(Date.UTC(year,m-1+delta,1));onMonth(d.toISOString().slice(0,7))};
 const description=(date:string)=>{const type=types[dayTypes[date]];return (type?.label||'Unplanned')+(optionalDates.includes(date)?', Optional':type&&dayTypes[date]!=='rest'?', '+statuses[dayStatuses[date]||'todo'].label:'')};
 const Wrapper=bare?Fragment:Card;
 return <Wrapper {...(bare?{}:{heading:title,meta:"Month"})}>{bare&&!externalNavigation&&<div className="hy-inline"><Heading className="h2 hy-label">{title}</Heading><span className="hy-label">Month</span></div>}
  {!externalNavigation&&<div className="clr-hyrox-calendar__nav"><Button size="sm" onClick={()=>move(-1)} aria-label="Previous month">Previous</Button><Button size="sm" onClick={()=>move(1)} aria-label="Next month">Next</Button></div>}
  <table className="clr-hyrox-calendar" aria-label={title+' training overview'}><caption className="a11y-hidden">Choose a day to open its sessions. Color and letters show type; icons show progress.</caption>
   <thead><tr>{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((d,i)=><th key={d} scope="col" aria-label={d}>{['M','T','W','T','F','S','S'][i]}</th>)}</tr></thead>
   <tbody>{Array.from({length:rows},(_,w)=><tr key={w}>{Array.from({length:7},(_,i)=>{const n=w*7+i-offset+1;if(n<1||n>count)return <td key={i}/>;const date=iso(n),type=types[dayTypes[date]],isSelected=date===selectedDate,status=type&&dayTypes[date]!=='rest'?dayStatuses[date]||'todo':undefined,Glyph=status?statuses[status].Glyph:type?Rest:undefined;return <td key={i} data-selected={isSelected?'true':undefined} data-day-type={type?dayTypes[date]:undefined} data-status={status} aria-current={isSelected?'date':undefined}>
    <button type="button" className="hx-calendar-day" aria-label={new Date(date+'T00:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'})+', '+description(date)} aria-current={isSelected?'date':undefined} onClick={()=>onOpen(date)}>{type?<ChamferedFrame cornerSize="sm" role={type.role} borderColor={dayTypes[date]==='rest'?'var(--border-disabled)':undefined} surfaceColor={dayTypes[date]==='rest'?'var(--surface-disabled)':`var(--${type.role}-${status==='done'?'a400':'a050'})`} trace={false} className="clr-hyrox-calendar__frame" style={{paddingTop:'var(--spacing-100)',...(isSelected?{'--bw':'var(--focus-ring-width)'}:{})} as CSSProperties}>
     <div className="clr-hyrox-calendar__day" aria-hidden="true"><time data-now={date===today||undefined} dateTime={date}>{n}</time><span className="clr-text-data-xs">{type.mark}</span><span className="clr-hyrox-calendar__status">{Glyph&&<Glyph size={12}/>}</span></div>
    </ChamferedFrame>:<div className="clr-hyrox-calendar__empty" aria-hidden="true"><span>{n}</span><span>–</span></div>}
    </button>
   </td>})}</tr>)}</tbody>
  </table>
  <div className="hx-calendar-legend">
  <p className="clr-text-data-xs clr-hyrox-calendar__key"><span data-type="run">R Run</span><span data-type="workout">S Strength</span><span data-type="both">B Both</span><span data-type="rest">— Rest</span></p>
  <p className="clr-text-data-xs clr-hyrox-calendar__key clr-hyrox-calendar__status-key"><span><Clock size={12}/> To do</span><span><Pause size={12}/> Partial</span><span><Check size={12}/> Done</span></p>
  </div>
 </Wrapper>
}
