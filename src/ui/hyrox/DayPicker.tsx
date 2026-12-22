import {HeadingLevelProvider} from '../Heading';
import {useRef,useState} from 'react';
import {Button,Calendar} from '../../design-system/index';
import {AppDialog} from '../app-dialog';
import {MonthCalendar,type CalendarStatus} from './MonthCalendar';
import {shortDate,type FlexState,dayType,dayStatus,onDate as sessionsOnDate} from './flexible-plan-model';
export function DayPicker({date,state,onDate}:{date:string;state:FlexState;onDate:(date:string)=>void}){
 const pendingDate=useRef<string|undefined>(undefined),[open,setOpen]=useState(false),[month,setMonth]=useState(date.slice(0,7)),types:Record<string,string>={},statuses:Record<string,CalendarStatus>={};
 for(const day of new Set([...state.knownDates,...state.sessions.map(s=>s.date)])){types[day]=dayType(state,day);const status=dayStatus(state,day);if(status)statuses[day]=status}
 return <><Button icon={<Calendar size={18}/>} aria-haspopup="dialog" aria-expanded={open} onClick={()=>{pendingDate.current=undefined;setMonth(date.slice(0,7));setOpen(true)}} aria-label={'Choose day: '+shortDate(date)}>{shortDate(date)}</Button><AppDialog open={open} title="Choose day" onClose={()=>setOpen(false)} onAfterClose={()=>{const picked=pendingDate.current;pendingDate.current=undefined;if(picked)onDate(picked)}} actions={<Button onClick={()=>setOpen(false)}>Cancel</Button>}><HeadingLevelProvider level={3}><MonthCalendar optionalDates={state.knownDates.filter(d=>sessionsOnDate(state,d).length>0&&sessionsOnDate(state,d).every(c=>c.optional))} bare month={month} selectedDate={date} dayTypes={types} dayStatuses={statuses} onMonth={setMonth} onDate={()=>{}} onOpen={picked=>{pendingDate.current=picked;setOpen(false)}}/></HeadingLevelProvider></AppDialog></>
}
