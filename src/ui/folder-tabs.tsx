import {useLayoutEffect,useRef,useState,type ComponentProps,type CSSProperties,type ReactNode} from 'react';
import {TabBar} from '../design-system/index';
import {Card} from './card';
import './folder-tabs.css';

export type FolderTabsProps=ComponentProps<typeof TabBar>;
type Geometry={width:number;height:number;left:number;right:number;rowTop:number;rowHeight:number;stroke:number;diagonalRatio:number};
/** Native TabBar retains selection/roving focus. Layout wraps complete tabs;
 * every destination stays visible without a scrolling or carousel path. */
export function FolderTabs({tabs=[],active=0,style,className='',...props}:FolderTabsProps){
 const root=useRef<HTMLDivElement>(null);
 const [labelSize,setLabelSize]=useState('');
 const [wrapRows,setWrapRows]=useState(false);
 const [geometry,setGeometry]=useState<Geometry>({width:0,height:40,left:0,right:0,rowTop:0,rowHeight:40,stroke:2,diagonalRatio:1});
 useLayoutEffect(()=>{
  const el=root.current;if(!el || typeof ResizeObserver === 'undefined')return;let disposed=false,frame=0;
  const measure=()=>{if(disposed)return;const r=el.getBoundingClientRect(),b=el.querySelectorAll<HTMLElement>('[role="tab"]')[active]?.getBoundingClientRect();
   // Screen/card shell promotes xs to sm locally. Use the public root's xs
   // role only for this owner, per the requested smaller-tab-label review.
   setLabelSize(getComputedStyle(document.documentElement).getPropertyValue('--label-xs-size').trim());
   const needed=[...el.querySelectorAll<HTMLElement>('.folder-tabs__probe')].reduce((sum,p)=>sum+p.getBoundingClientRect().width,0);
   setWrapRows(needed>r.width+.5);
   const next={width:r.width,height:r.height,left:b?b.left-r.left:0,right:b?b.right-r.left:r.width,rowTop:b?b.top-r.top:0,rowHeight:b?b.height:40,stroke:parseFloat(getComputedStyle(el).getPropertyValue('--border-width'))||2,diagonalRatio:parseFloat(getComputedStyle(el).getPropertyValue('--folder-diagonal-ratio'))||1};
   setGeometry(old=>Object.keys(next).every(k=>Math.abs(old[k as keyof Geometry]-next[k as keyof Geometry])<.25)?old:next);
  };
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure)};
  const observer=new ResizeObserver(schedule);observer.observe(el);el.querySelectorAll('[role="tab"],.folder-tabs__probe').forEach(p=>observer.observe(p));
  const track=el.querySelector('[role="tablist"]');if(track)observer.observe(track);
  measure();document.fonts?.ready.then(schedule);
  return()=>{disposed=true;cancelAnimationFrame(frame);observer.disconnect()};
 },[active,tabs,wrapRows]);
 const items=tabs.map((t)=>{const item=typeof t==='object'&&t!==null&&'label' in t?t:{label:t};return {...item,label:<span className="folder-tabs__label">{item.label}</span>}});
 const {width:w,height:total,left:l,right:r,rowTop:y,rowHeight:h,stroke:bw,diagonalRatio:ratio}=geometry;
 const bend=(1-.414)*bw,diag=(bw+bend)*ratio,half=h*ratio/2,topOffset=bw*ratio,bendX=bend*ratio;
 // Run/rise comes from the same CSS ratio as the Card chamfer. Both slopes
 // cross the actual button edge at row mid-height. The visible
 // face and label therefore have the same horizontal centre on either side.
 const left=l>bw?`M ${bw} ${y+h} H ${l-half} L ${l+half-topOffset} ${y+bw} H ${l+half-topOffset-diag} L ${l-half-bendX} ${y+h-bw} H ${bw} Z`:'';
 const right=r<w-bw?`M ${r-half+topOffset} ${y+bw} L ${r+half} ${y+h} H ${w-bw} V ${y+h-bw} H ${r+half+bendX} L ${r-half+topOffset+diag} ${y+bw} Z`:'';
 // A lower-row selected folder gets its own top edge. Rows keep DOM order;
 // selection never shuffles the active row down or hides the other tabs.
 const cap=y>bw?`M ${l>bw?l+half-topOffset:bw} ${y} H ${r<w-bw?r-half+topOffset:w-bw} V ${y+bw} H ${l>bw?l+half-topOffset:bw} Z`:'';
 const vars={'--folder-label-size':labelSize||'var(--label-sm-size)','--border-tab-active':'transparent','--text-tab-active':'var(--text-card-label)','--text-tab-inactive':'var(--text-secondary)',...style} as CSSProperties;
 return <div ref={root} className={'folder-tabs '+(wrapRows?'folder-tabs--rows ':'')+className} style={vars}>
  <div className="folder-tabs__measure" aria-hidden="true">{tabs.map((t,i:number)=><span key={i} className="folder-tabs__probe">{typeof t==='object'&&t!==null&&'label' in t?t.label:t}</span>)}</div>
  <svg className="folder-tabs__contour" width={w||1} height={total||40} viewBox={`0 0 ${w||1} ${total||40}`} aria-hidden="true" focusable="false"><path d={cap+' '+left+' '+right} className="folder-tabs__paint"/></svg>
  <TabBar tabs={items} active={active} className="folder-tabs__behavior" style={{boxShadow:'none'}} {...props}/>
 </div>;
}
/** Native Card remains the one outer frame in either phone composition. */
export function FolderTabCard({children,...tabs}:FolderTabsProps&{children:ReactNode}){
 return <div className="folder-tab-card-owner"><Card className="folder-tab-card" style={{padding:0,paddingBottom:0}}><FolderTabs {...tabs}/><div className="folder-tab-card__content">{children}</div></Card></div>;
}
export {TabPanel} from '../design-system/index';
