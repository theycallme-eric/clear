import {useState} from 'react';
import {Button,Chip} from '../../design-system/index';
import {CollapsibleSection} from '../collapsible-section';
import {FOCUS_LABELS,type Focus} from './flexible-plan-model';
import {WrittenWorkout,type WrittenWorkoutValue} from './WrittenWorkout';
export function WorkoutLibrary({workouts,family,variation,minutes,onSelect}:{workouts:readonly WrittenWorkoutValue[];family?:string;variation?:string;minutes?:string;onSelect:(values:Record<string,string>)=>void}){
 const focus=Object.keys(FOCUS_LABELS).includes(family||'')?family as Focus:undefined,variant=['A','B','C'].includes(variation||'')?variation:undefined;
 const workout=workouts.find(w=>w.family===focus&&w.variant===variant&&String(w.targetMinutes)===minutes),[expanded,setExpanded]=useState(false);
 const choices=<div className="hy-stack"><section className="hy-stack-tight" aria-label="Choose focus"><p className="hy-label">1 · Focus</p><div className="hy-choices">{Object.entries(FOCUS_LABELS).map(([value,label])=><Chip key={value} selected={focus===value} onClick={()=>onSelect({family:value,variation:'',minutes:''})}>{label}</Chip>)}</div></section>{focus&&<section className="hy-stack-tight" aria-label="Choose variation"><p className="hy-label">2 · Variation</p><div className="hy-choices">{['A','B','C'].map(value=><Chip key={value} selected={variant===value} aria-label={'Variation '+value} onClick={()=>onSelect({variation:value,minutes:''})}>{value}</Chip>)}</div></section>}{focus&&variant&&<section className="hy-stack-tight" aria-label="Choose duration"><p className="hy-label">3 · Duration</p><div className="hx-duration-options">{[30,45,60].map(value=><Button key={value} size="sm" aria-pressed={minutes===String(value)} aria-label={FOCUS_LABELS[focus]+' '+variant+' '+value+' minutes'} onClick={()=>{onSelect({minutes:String(value)});setExpanded(false)}}>{value} min</Button>)}</div></section>}</div>;
 return <div className="hy-stack">{workout?<><CollapsibleSection label={FOCUS_LABELS[focus!]+' · '+variant+' · '+minutes+' min'} expanded={expanded} onExpandedChange={setExpanded}>{choices}</CollapsibleSection><WrittenWorkout workout={workout} bare/></>:choices}</div>;
}
