import {inStudyYear,studyWindow} from './study-window.ts'
import type { Dashboard, Station } from '../src/data'
import type { researchClimate } from './workflow-core.ts'

export type StudyClimate=ReturnType<typeof researchClimate>
export type StudySettings={year:number;base:number;drop:number;budget:number;source?:'ledger'}
export const ruleVersion='jinsha-rain-ndvi-v3'
export const plans={decline:'仅按降幅',rain:'增雨且降绿',low:'五年新低'}
export type Plan=keyof typeof plans
type Archive=Pick<Dashboard,'stations'|'ndviHistory'>
const finite=(x:unknown):x is number=>typeof x==='number' && Number.isFinite(x)
const valid=(x:number|null|undefined,min:number,max:number)=>finite(x) && x>=min && x<=max?x:null
const delta=(a:number|null,b:number|null)=>a==null || b==null?null:Number((b-a).toFixed(9))
const falls=(change:number|null,drop:number)=>change!==null && change<0 && -change>=drop

function observation(data:Archive,climate:StudyClimate,station:Station,year:number) {
  const annual=climate.values[station.id]?.[year]
  return {year,ndvi:valid(data.ndviHistory?.[station.id]?.find(point=>point.year===year)?.value,-1,1),
    rain:valid(annual?.rain,0,12000),temp:valid(annual?.temp,-65,60),
    rainChanged:annual?.rainChanged ?? false,tempChanged:annual?.tempChanged ?? false}
}

export function screenStations(data:Archive,climate:StudyClimate,{year,base,drop,budget}:StudySettings) {
  if(!inStudyYear(base) || !inStudyYear(year) || year<=base || !Number.isInteger(budget) || budget<1 || !finite(drop) || drop<0)
    throw new Error('请核对基期、研究年、降幅和名额')
  const rows=data.stations.map(station=>{
    const before=observation(data,climate,station,base),now=observation(data,climate,station,year)
    const rain=delta(before.rain,now.rain),ndvi=delta(before.ndvi,now.ndvi),temp=delta(before.temp,now.temp)
    const missing=[before,now].flatMap(item=>[...(item.ndvi===null?[item.year+' 年 NDVI']:[]),...(item.rain===null?[item.year+' 年降水']:[])])
    const validPair=missing.length===0
    const decline=validPair && falls(ndvi,drop)
    const candidate=decline && rain!==null && rain>0
    // Calendar years must be consecutive. A data gap cannot be treated as a new low.
    const history=Array.from({length:5},(_,i)=>year-5+i<studyWindow.from?null:observation(data,climate,station,year-5+i).ndvi)
    const previous=history.filter(finite).sort((a,b)=>a-b)
    const floor=previous.length===5?previous[0]:null
    const median=previous.length===5?previous[2]:null
    const gap=delta(floor,now.ndvi)
    const low=validPair && gap!==null && gap<0
    const cover=coverComposition([],station)
    const forest=cover.length?100*(cover.find(row=>row.name==='林地')?.value ?? 0):null
    return {station,before,now,ndvi,rain,temp,missing,validPair,decline,candidate,forest,history,floor,median,gap,low}
  }).sort((a,b)=>Number(b.validPair)-Number(a.validPair) || (a.ndvi ?? 0)-(b.ndvi ?? 0) || a.station.id.localeCompare(b.station.id,'en'))
  const candidates=rows.filter(row=>row.candidate)
  const priority=candidates.slice(0,budget)
  const baseline=rows.filter(row=>row.decline).slice(0,priority.length)
  const lows=rows.filter(row=>row.low).sort((a,b)=>a.gap!-b.gap! || a.station.id.localeCompare(b.station.id,'en'))
  return {rows,candidates,priority,baseline,lows,declines:rows.filter(row=>row.decline),valid:rows.filter(row=>row.validPair)}
}
export type Screen=ReturnType<typeof screenStations>
export type StudyRow=Screen['rows'][number]

export function shortlist(screen:Screen,plan:Plan) {
  return plan==='rain'?screen.candidates:plan==='low'?screen.lows:screen.declines
}

export function inspection(row:StudyRow) {
  if(!row.validPair)return '补齐缺测的年度资料后再作判断。'
  if(!row.decline && !row.low)return '保留为比较样本，按期监测。'
  const action=row.station.zone?.includes('库')?'先剔除水位变化造成的岸线差异，再对比同季陆地影像。':
    row.forest!==null && row.forest<50?'林地占比不足一半，先区分农田、裸地和林地。':'先核对同季云影、物候和林冠缺口。'
  return action+(row.rain!>0?'核对降雨时段和根区水分。':'核对季节性缺水与土壤湿度。')
}

// Build the two lists before looking up next year's NDVI. Discard incomplete folds as a pair.
export function replayStudy(data:Archive,climate:StudyClimate,settings:StudySettings,years:number[]) {
  const lag=settings.year-settings.base
  const folds=[...new Set(years)].sort((a,b)=>a-b)
    .filter(year=>inStudyYear(year-lag) && inStudyYear(year+1) && year<settings.year && years.includes(year-lag) && years.includes(year+1))
    .map(year=>{
      const base=year-lag
      const {priority,baseline,declines,valid}=screenStations(data,climate,{...settings,year,base})
      const follow=(row:StudyRow)=>{
        const next=observation(data,climate,row.station,year+1).ndvi
        return {id:row.station.id,name:row.station.name,next,hit:next===null?null:falls(delta(row.before.ndvi,next),settings.drop)}
      }
      const joint=priority.map(follow),simple=baseline.map(follow),full=declines.slice(0,settings.budget).map(follow)
      const candidates=declines.map(follow)
      const missing=[...joint,...simple].some(row=>row.hit===null)
      const included=joint.length>0 && !missing
      return {base,year,valid:valid.length,included,missing,joint,simple,full,candidates,
        possible:candidates.filter(row=>row.hit).length,unknown:candidates.filter(row=>row.hit===null).length,
        jointHits:joint.filter(row=>row.hit).length,simpleHits:simple.filter(row=>row.hit).length,
        common:joint.filter(row=>simple.some(other=>other.id===row.id)).length}
    })
  const used=folds.filter(row=>row.included)
  const sum=(get:(fold:typeof used[number])=>number)=>used.reduce((total,fold)=>total+get(fold),0)
  // Count every decision year, including empty selections. Unobserved outcomes
  // remain unknown and never enter the denominators of the three hit rates.
  const capacity=(key:'joint'|'simple'|'full')=>{
    const selected=folds.flatMap(f=>f[key])
    const hits=selected.filter(row=>row.hit).length
    const observed=selected.filter(row=>row.hit!==null).length
    return {rounds:folds.filter(f=>f[key].length).length,selected:selected.length,observed,hits,
      missed:folds.reduce((n,f)=>n+f.possible,0)-hits}
  }
  const workload={joint:capacity('joint'),simple:capacity('simple'),full:capacity('full'),
    unknown:folds.reduce((n,f)=>n+f.unknown,0)}
  return {folds,workload,used:used.length,count:sum(row=>row.joint.length),joint:sum(row=>row.jointHits),
    simple:sum(row=>row.simpleHits),common:sum(row=>row.common)}
}

export function fieldId(id:string,settings:StudySettings,revision:number) {
  return [settings.source==='ledger'?'JS-L':'JS',settings.base,settings.year,settings.drop,settings.budget,'r'+revision,id].join('-')
}

export function studyReason(row:StudyRow) {
  if(!row.validPair)return '缺少'+row.missing.join('、')
  if(row.candidate)return '降水增加，绿度降幅达到筛选条件'
  if(row.decline)return '绿度下降，降水未增加'
  return row.ndvi!<0?'绿度降幅小于筛选值':'绿度持平或增加'
}

export function coverComposition(stations:Station[],selected:Station|null) {
  const covers=(selected?[selected]:stations).flatMap(row=>{
    if(!row.cover)return []
    const values=Object.values(row.cover),sum=values.reduce((total,value)=>total+value,0)
    if(values.some(value=>!finite(value) || value<0) || Math.abs(sum-1)>.01 && Math.abs(sum-100)>1)return []
    const scale=sum>2?100:1
    return [Object.fromEntries(Object.entries(row.cover).map(([key,value])=>[key,value/scale]))]
  })
  const keys=[...new Set(covers.flatMap(cover=>Object.keys(cover)))]
  return keys.flatMap(name=>{
    const values=covers.map(row=>row[name] ?? 0)
    return values.length?[{name,value:values.reduce((sum,value)=>sum+value,0)/values.length}]:[]
  }).filter(row=>row.value>0)
}
