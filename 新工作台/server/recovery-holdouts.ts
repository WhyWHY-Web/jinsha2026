import type {RecoveryStore} from './recovery-store.ts'
import type {ResultCell,Run,Support,HoldoutReport,Holdout} from './recovery-types.ts'
import {median,present,round6} from './recovery-common.ts'

type Span={start:string;end:string}
type Trial=Span&{run:Run;area:string;completeThrough:string;rain:Map<number,string>}

// Merge overlapping exposures across all sites before splitting. A transitive overlap
// belongs to one event even if the first and last windows do not intersect directly.
export function temporalBlocks<T extends Span>(items:T[]){
  const blocks:{start:string;end:string;items:T[]}[]=[]
  for(const item of [...items].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end))){
    const last=blocks.at(-1)
    if(!last||item.start>last.end)blocks.push({start:item.start,end:item.end,items:[item]})
    else{
      last.items.push(item)
      if(item.end>last.end)last.end=item.end
    }
  }
  return blocks
}
function support(rows:Trial[],blocks:Map<Trial,string>):Support{
  const rain=new Set<string>(),declineRain=new Set<string>()
  const judgedTrials=new Set<Trial>(),allRain=new Set<string>()
  let included=0,judged=0,declined=0,confirmed=0,known=0
  for(const trial of rows)for(const c of trial.run.cells){
    const gauge=trial.rain.get(c.rainId)!
    included++
    allRain.add(gauge)
    if(c.impact!==null){
      judged++
      rain.add(gauge)
      judgedTrials.add(trial)
    }
    if(c.decline!==null){
      declined++
      declineRain.add(gauge)
      if(c.status==='confirmed')confirmed++
      if(c.status==='confirmed'||c.status==='censored')known++
    }
  }
  // Removing a site that bridges two exposures must not split one original event in two.
  const count=(ts:Trial[])=>({areas:new Set(ts.map(t=>t.area)).size,events:new Set(ts.map(t=>blocks.get(t))).size})
  return {...count([...judgedTrials]),rain:rain.size,candidates:{...count(rows),rain:allRain.size},
    declineRain:declineRain.size,included,judged,declined,confirmed,known,trials:rows.map(t=>t.run.info.runId)}
}

function field(rows:Trial[],metric:(c:ResultCell)=>number|null){
  return rows.flatMap(t=>t.run.cells.map(metric).filter(present))
}
const beforeP3=(month:string)=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5)-3,1)).toISOString().slice(0,7)
const cache=new WeakMap<RecoveryStore,HoldoutReport>()
export function holdouts(store:RecoveryStore):HoldoutReport{
  const old=cache.get(store)
  if(old)return old
  const trials:Trial[]=[]
  const sites=new Map<string,{name:string;points:[number,number][]}>()
  let excluded=0
  for(const area of store.catalog.areas){
    const source=store.area(area.area).source
    const rain=new Map(source.gauges.map(g=>[g.id,[g.lon,g.lat].join(',')]))
    sites.set(area.area,{name:area.name,points:source.gauges.map(g=>[g.lon,g.lat])})
    // Only the rule with strictly earlier P3 peers is eligible. No tuning or
    // stable-through-2025 mask. Keep the retrospective P20 trial separate.
    for(const choice of area.choices){
      const spec=choice.spec
      if(spec.rain!=='prior'||spec.index!=='NDVI'||spec.lag!==0||spec.mask!=='baseline'||
         spec.qa!=='standard'||spec.drop!==.03||spec.tolerance!==.02)continue
      const run=store.run(choice.runId),{event,frames}=run.info
      if(event.exposures.some(g=>g.left||!g.exited)||!run.cells.length){excluded++;continue}
      const completeThrough=frames.at(-1)!.end.slice(0,7)
      trials.push({run,area:area.area,start:event.start,end:event.end,rain,completeThrough})
    }
  }
  const blocks=temporalBlocks(trials)
  const blockIds=new Map(blocks.flatMap(b=>b.items.map(t=>[t,b.start] as const)))
  const folds:Holdout[]=[]
  for(const block of blocks)for(const area of new Set(block.items.map(t=>t.area))){
    const testRows=block.items.filter(t=>t.area===area)
    const site=sites.get(area)!
    // Exclude whole sites, including any site with an adjacent or identical CHIRPS
    // footprint. Local rain IDs repeat between sites, so use native grid centers.
    const near=(id:string)=>site.points.some(([x,y])=>sites.get(id)!.points.some(([u,v])=>
      Math.abs(x-u)<=.050001&&Math.abs(y-v)<=.050001))
    const cutoff=beforeP3(block.start)
    const training=blocks.filter(b=>b.end<block.start&&b.items.every(t=>
      t.completeThrough<cutoff&&t.run.info.frames.some(f=>f.step===8)))
      .flatMap(b=>b.items.filter(t=>t.area!==area&&!near(t.area)))
    const train=support(training,blockIds),test=support(testRows,blockIds)
    const notes:string[]=[]
    if(train.areas<2)notes.push('此前可用异区少于 2 个')
    if(train.events<2)notes.push('先前整场不足 2 次')
    if(Math.min(train.rain,test.rain)<2)notes.push('可比较雨格不足')
    if(Math.min(train.judged,test.judged)<5)notes.push('可判格次不足 5 个')
    // The pooled previous median is a transparent descriptive benchmark. No
    // estimate of a recovery hazard or its calibration is made from censored times.
    const reference=notes.length?null:median(field(training,c=>c.impact))
    const errors=reference===null?[]:field(testRows,c=>c.impact===null?null:Math.abs(c.impact-reference))
    if(Math.min(train.declined,test.declined)<5)notes.push('下降格次不足 5 个')
    if(Math.min(train.declineRain,test.declineRain)<2)notes.push('下降格空间支持不足')
    if(test.known<test.declined)notes.push('随访有未定或竞争事件')
    folds.push({start:block.start,end:block.end,cutoff,latest:training.map(t=>t.completeThrough).sort().at(-1)??null,
      area,name:site.name,train,test,notes,impactReference:reference,
      impactMAE:errors.length?round6(errors.reduce((a,v)=>a+v,0)/errors.length):null})
  }
  const report={algorithm:store.algorithm,versions:Object.fromEntries(store.catalog.areas.map(a=>[a.area,a.version])),
    episodes:blocks.length,excluded,folds}
  cache.set(store,report)
  return report
}
