import {studyWindow} from './study-window.ts'
import {limitations,median,present,round6,seriesFor,summarize} from './recovery-common.ts'
import type {
  AreaSource,EventBook,EventGroup,Exposure,Frame,Observation,Outcome,Period,RainCell,RainRecord,RainRule,
  ResultCell,Run,SourceCell,StudySpec,
} from './recovery-types.ts'

const first=(studyWindow.baselineEnd-studyWindow.from+1)*12
const month=(i:number)=>String(studyWindow.from+Math.floor(i/12))+'-'+String(i%12+1).padStart(2,'0')

export function rainfall(p:RainCell['p'],rule:RainRule):RainRecord[]{
  const totals=p.map((n,i)=>i<2||n===null||p[i-1]===null||p[i-2]===null?null:p[i-2]!+p[i-1]!+n)
  return totals.map((p3,i)=>{
    const peers=totals.filter((v,j)=>v!==null&&j%12===i%12&&j!==i&&(rule!=='prior'||j<i)).filter(present).sort((a,b)=>a-b)
    const pos=(peers.length-1)*(rule==='p15'?.15:rule==='p25'?.25:.2)
    const lo=Math.floor(pos)
    const threshold=p3!==null&&peers.length>=(rule==='prior'?4:8)
      ?peers[lo]+(pos-lo)*(peers[Math.ceil(pos)]-peers[lo]):null
    // Different summation orders of equal monthly amounts can differ by a few ULPs.
    const dry=threshold===null||p3===null?null:p3-threshold<=4*Number.EPSILON*Math.max(1,p3,threshold)
    return {month:month(i),p:p[i],p3,threshold,peers:peers.length,dry}
  })
}
export function episodes(months:RainRecord[],rainId:number,rule:RainRule) {
  const out:Exposure[]=[]
  for(let i=0;i<months.length;){
    if(!months[i].dry){i++;continue}
    let j=i+1
    while(months[j]?.dry)j++
    if(j-i>=(rule==='three'?3:2)&&j>first){
      const hit=months.slice(i,j)
      const exposure:Exposure={
        rainId,start:months[i].month,end:months[j-1].month,duration:j-i,
        left:i<first||months[i-1]?.dry!==false,exited:months.slice(j).find(m=>m.dry!==null)?.dry===false,
        deficit:round6(hit.reduce((s,x)=>s+x.threshold!-x.p3!,0)),
        peers:Math.min(...hit.map(x=>x.peers)),recurrence:null,
      }
      if(out.length)out[out.length-1].recurrence=exposure.start
      out.push(exposure)
    }
    i=j
  }
  return out
}
export function eventBook(source:AreaSource,version:string,rule:RainRule):EventBook {
  const index=new Map<string,EventGroup>()
  const gauges=source.gauges.map(({id,lat,lon,p})=>{
    const months=rainfall(p,rule)
    for(const e of episodes(months,id,rule)){
      const key=e.start+'_'+e.end
      let g=index.get(key)
      if(!g){
        g={id:key,start:e.start,end:e.end,duration:e.duration,exposures:[],candidates:0}
        index.set(key,g)
      }
      g.exposures.push(e)
      g.candidates+=source.cells.filter(c=>c.rainId===id).length
    }
    return {id,lat,lon,months}
  })
  return {area:source.area,version,rule,gauges,events:[...index.values()].sort((a,b)=>a.id.localeCompare(b.id))}
}
export function frameRange(periods:Period[],event:Pick<EventGroup,'start'|'end'>,lag:0|1):Frame[] {
  // Append at most eight full composites. Crossing periods stay visible, never count them.
  const visible=periods.map((p,i)=>({...p,i}))
  const before=visible.filter(p=>p.end.slice(0,7)<event.start).slice(-2)
  const within=visible.filter(p=>p.end.slice(0,7)>=event.start&&p.start.slice(0,7)<=event.end)
  const after=visible.filter(p=>p.start.slice(0,7)>event.end).slice(0,8+lag)
  const complete=within.filter(p=>p.start.slice(0,7)>=event.start&&p.end.slice(0,7)<=event.end)
  const hit=new Set([...complete.slice(lag),...after.slice(0,lag)])
  return [...before,...within,...after].map(p=>{
    if(hit.has(p))return {...p,phase:'event',step:null}
    if(after.includes(p))return {...p,phase:'after',step:after.indexOf(p)+1-lag}
    return {...p,phase:before.includes(p)||complete.includes(p)?'before':'cross',step:null}
  })
}
export function firstPair(values:(number|null)[],test:(v:number)=>boolean){
  for(let i=1;i<values.length;i++){
    const a=values[i-1],b=values[i]
    if(a!==null&&b!==null&&test(a)&&test(b))return i+1
  }
  return null
}
export function classify(frames:Frame[],delta:(number|null)[],e:Exposure,change:string|null,spec:Pick<StudySpec,'drop'|'tolerance'>):Outcome {
  const during=delta.filter((_,i)=>frames[i].phase==='event')
  // With lag=1 a boundary-crossing composite may separate the last two
  // eligible frames. It must break a streak without entering the denominator.
  const adjacent=(ok:(v:number)=>boolean)=>{
    let eligible=0
    for(let i=0;i<frames.length;i++){
      if(frames[i].phase!=='event')continue
      eligible++
      if(i&&frames[i-1].phase==='event'&&present(delta[i-1])&&present(delta[i])&&ok(delta[i-1]!)&&ok(delta[i]!))return eligible
    }
    return null
  }
  const valid=during.filter(present).length
  const o:Outcome={impact:null,valid,total:during.length,decline:null,confirm:null,possible:null,lastValid:null,
    followed:0,missing:0,change,status:'insufficient'}
  if(e.left||!e.exited)return {...o,status:'truncated'}
  const end=frames.filter(f=>f.phase==='event').at(-1)?.end.slice(0,7)??e.end
  if(change&&change<=(end>e.end?end:e.end))return {...o,status:'cover'}
  if(e.recurrence&&e.recurrence<=end)return {...o,status:'recurrent'}
  if(valid*5<during.length*3||adjacent(()=>true)===null)return o
  o.impact=median(during)
  o.decline=adjacent(x=>x<=-spec.drop)
  if(o.decline===null)return {...o,status:'noDrop'}
  const observed:(number|null)[]=[]
  const ok=(v:number)=>v>=-spec.tolerance
  for(let i=0;i<frames.length;i++){
    const frame=frames[i]
    if(frame.phase!=='after')continue
    const until=frame.end.slice(0,7)
    if(change&&change<=until)return {...o,status:'cover'}
    if(e.recurrence&&e.recurrence<=until)return {...o,status:'recurrent'}
    o.followed++
    if(delta[i]===null)o.missing++
    else o.lastValid=o.followed
    observed.push(delta[i])
    o.possible??=firstPair(observed.map(v=>v??0),ok)
    o.confirm=firstPair(observed,ok)
    if(o.confirm!==null)return {...o,status:'confirmed'}
  }
  return {...o,status:o.followed<8?'truncated':o.missing?'unknown':'censored'}
}

export function score(cell:SourceCell,obs:Observation[],frames:Frame[],e:Exposure,spec:StudySpec):ResultCell {
  const {raw,childIndices,forest,cover,landQA,landWater,...detail}=cell
  const at=frames.map(p=>obs[p.i])
  const delta=at.map(a=>a.delta)
  const change=forest.indexOf(false,studyWindow.baselineEnd-studyWindow.from+1)
  const result=classify(frames,delta,e,change<0?null:(studyWindow.from+change)+'-01',spec)
  return {...detail,...result,delta,validity:at.map(a=>a.valid),level:at.map(a=>a.value),base:at.map(a=>a.baseline)}
}

export function buildRun(source:AreaSource,event:EventGroup,spec:StudySpec,runId:string,algorithm:string,
  series:(c:SourceCell,s:StudySpec)=>Observation[]=seriesFor):Run {
  const frames=frameRange(source.periods,event,spec.lag)
  const cells:ResultCell[]=[]
  for(const c of source.cells){
    const e=event.exposures.find(e=>e.rainId===c.rainId)
    if(!e||spec.mask==='stable'&&c.forest.includes(false))continue
    cells.push(score(c,series(c,spec),frames,e,spec))
  }
  const totals=summarize(cells)
  // Shared axes keep the selected cell comparable to every other cell in this run.
  const delta=Math.max(.1,...cells.flatMap(c=>c.delta.map(d=>Math.ceil(Math.abs(d??0)*10)/10)))
  const indexMin=Math.min(0,...cells.flatMap(c=>[...c.level,...c.base].map(v=>Math.floor((v??0)*5)/5)))
  const rain=Math.max(100,...source.gauges.flatMap(g=>rainfall(g.p,spec.rain)
    .map(m=>100*Math.ceil(Math.max(m.p3??0,m.threshold??0)/100))))
  return {cells,info:{
    axes:{delta,indexMin,rain},groupFilters:'full',
    runId,algorithm,window:studyWindow,phase:'completed',progress:100,spec,event,frames,name:source.name,
    counts:source.counts,totals,warnings:limitations(totals),provenance:source.provenance,
    layers:['delta','progress','altitude','quality','soil','pair'],
    excluded:{exposure:source.counts.candidates-event.candidates,mask:event.candidates-cells.length},
  }}
}
