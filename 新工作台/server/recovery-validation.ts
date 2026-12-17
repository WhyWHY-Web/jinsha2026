import type {Exposure,ResultCell,Run,StudySpec} from './recovery-types.ts'
import {frameRange,score} from './recovery-engine.ts'
import {normalizedSpec} from './recovery-store.ts'
import type {RecoveryStore} from './recovery-store.ts'
import {studyWindow} from './study-window.ts'

export type Check = {title:string;note:string;runId:string|null;event:string|null;
  controlMonths?:Record<number,string>
  rows:[string,number|null,number|null,ResultCell['status'],number|null,number|null][]}
const compact=(cells:ResultCell[]):Check['rows']=>cells.map(c=>[c.id,c.impact,c.decline,c.status,c.confirm,c.possible])
const shift=(month:string,diff:number)=>(+month.slice(0,4)+diff)+month.slice(4)
const overlap=(a:{start:string;end:string},b:{start:string;end:string})=>a.start<=b.end&&b.start<=a.end

// Restrict controls to the same cell, calendar months and baseline. Never use 2016–20
// as a placebo outcome or a month whose tri-monthly rain could not be established.
function controls(store:RecoveryStore,run:Run):Check {
  const {event,spec}=run.info
  const {books,source}=store.area(spec.area)
  const book=books[spec.rain],cells:ResultCell[]=[]
  const startYear=+event.start.slice(0,4),controlMonths:Record<number,string>={}
  const candidates=Array.from({length:studyWindow.to-studyWindow.baselineEnd},(_,i)=>studyWindow.baselineEnd+1+i)
    .filter(y=>y!==startYear).sort((a,b)=>Math.abs(a-startYear)-Math.abs(b-startYear)||a-b)
  for(const gauge of book.gauges){
    if(!event.exposures.some(e=>e.rainId===gauge.id))continue
    for(const y of candidates){
      const start=shift(event.start,y-startYear),end=shift(event.end,y-startYear)
      const months=gauge.months.filter(m=>m.month>=start&&m.month<=end)
      if(months.length!==event.duration||!months.every(m=>m.dry===false))continue
      const frames=frameRange(source.periods,{start,end},spec.lag)
      if(frames.filter(f=>f.phase==='after').length!==8)continue
      const recurrence=book.events.find(e=>e.start>end&&e.exposures.some(r=>r.rainId===gauge.id))?.start??null
      const proxy:Exposure={rainId:gauge.id,start,end,duration:months.length,exited:true,left:false,deficit:0,
        recurrence,peers:Math.min(...months.map(m=>m.peers))}
      for(const c of source.cells){
        if(c.rainId!==gauge.id||spec.mask==='stable'&&c.forest.includes(false))continue
        cells.push(score(c,store.series(c,spec),frames,proxy,spec))
        controlMonths[gauge.id]=start
      }
      break
    }
  }
  return {title:'同格非偏干同期',event:null,controlMonths,
    runId:null,rows:compact(cells),note:'按雨格找同月全部高于触发线、含 8 期随访的最近非基线年份。等距取较早年。'}
}
export function validationChecks(store:RecoveryStore,run:Run):Check[]{
  const {spec,event}=run.info
  const {meta,books}=store.area(spec.area)
  const checks:Check[]=[]
  function check(title:string,patch:Partial<StudySpec>,note='其余参数固定'){
    const alt=normalizedSpec({...spec,...patch},meta)
    const id=store.register(alt).runId
    if(id===run.info.runId)return
    const result=store.run(id)
    checks.push({title,note,event:alt.eventId,runId:meta.choices.some(c=>c.runId===id)?id:null,rows:compact(result.cells)})
  }
  for(const drop of [.02,.03,.04] as const)check('下降线 −'+drop,{drop})
  for(const tolerance of [.01,.02,.03] as const)check('回升容差 '+tolerance,{tolerance})
  for(const index of ['NDVI','EVI'] as const)check(index,{index})
  for(const [qa,title] of [['four','4 格优质'],['marginal','含边缘质量'],['standard','至少 3 格优质']] as const)
    check(title,{qa})
  check(spec.mask==='stable'?'事前林地':'全期稳定林地',{mask:spec.mask==='stable'?'baseline':'stable'},'稳定林地属于事后筛选，仅供敏感性核对')
  check(spec.lag?'不延迟':'延迟 1 期',{lag:spec.lag?0:1},'去掉事件首期，补入退出后的首个完整合成期，随访同时后移')
  for(const [rain,title] of [['p20','P20'],['p15','P15'],['p25','P25'],['three','持续 3 个月'],['prior','仅事前参照']] as const){
    if(rain===spec.rain)continue
    const matches=books[rain].events.filter(e=>overlap(e,event))
    const original=new Set(event.exposures.map(e=>e.rainId))
    const n=(e:typeof event)=>e.exposures.filter(g=>original.has(g.rainId)).length
    matches.sort((a,b)=>n(b)-n(a)||a.id.localeCompare(b.id))
    if(matches.length&&n(matches[0]))check(title,{rain,eventId:matches[0].id},'与原事件相交且共享雨格最多的时段，同数取较早一段')
    else checks.push({title,note:'无共享雨格且时间相交的偏干事件',event:null,runId:null,rows:[]})
  }
  checks.push(controls(store,run))
  return checks
}
