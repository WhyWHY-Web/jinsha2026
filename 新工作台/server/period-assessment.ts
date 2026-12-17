import {studyYears} from './study-window.ts'
import {annualMetrics,type EcologyHistory,type YearMetric} from './year-types.ts'

export type PeriodScope='all'|'zone'|'station'
type Change={year:number;delta:number}
const mean=(values:number[])=>values.reduce((sum,v)=>sum+v,0)/values.length
const difference=(a:number,b:number)=>Number((a-b).toFixed(9))
const complete=(series:(number|null|undefined)[]):series is number[]=>series.every(v=>Number.isFinite(v))
const basins=(rows:{basins:string[]}[])=>new Set(rows.flatMap(s=>s.basins)).size

// Each indicator uses exactly the same stations for every year. A missing
// observation must never change the mixture of stations halfway through a line.
export function assessPeriod(history:EcologyHistory,scope:PeriodScope='all',stationId?:string){
  const anchor=history.stations.find(s=>s.id===stationId)
  if(scope!=='all'&&!anchor)throw new Error('所选站点不在当前年度档案中')
  const stations=history.stations.filter(s=>scope==='all'||(scope==='station'?s===anchor:s.zone===anchor?.zone))
  const name=scope==='all'?'全站':scope==='station'?anchor!.name:anchor!.zone
  const frames=studyYears.map(year=>{
    const matches=history.frames.filter(f=>f.year===year)
    if(matches.length!==1)throw new Error('年度档案缺失或重复，请核对 '+year+' 年')
    const frame=matches[0],points=new Map(frame.points.map(p=>[p.id,p]))
    if(points.size!==frame.points.length)throw new Error(year+' 年站点记录重复，已停止汇总')
    return {year,points,sha256:frame.sha256}
  })
  function compute(metric:YearMetric){
    const sample=stations.flatMap(s=>{
      const series=frames.map(f=>f.points.get(s.id)?.values[metric])
      return complete(series)?[{...s,series}]:[]
    })
    const series=frames.map((_,i)=>sample.length?mean(sample.map(s=>s.series[i])):null)
    const ids=sample.map(s=>s.id)
    const result={metric,series,ids,basins:basins(sample),n:ids.length}
    if(!complete(series))return {...result,first:null,last:null,delta:null,early:null,late:null,stage:null,peak:null,opposite:false}
    const first=series[0],last=series.at(-1)!,delta=difference(last,first)
    const early=mean(series.slice(0,3)),late=mean(series.slice(-3)),stage=difference(late,early)
    let peak:Change|null=null
    for(let i=1;i<series.length;i++){
      const change=difference(series[i],series[i-1])
      if(change!==0&&(!peak||Math.abs(change)>Math.abs(peak.delta)))peak={year:frames[i].year,delta:change}
    }
    return {...result,first,last,delta,early,late,stage,peak,opposite:delta*stage<0}
  }
  const metrics=annualMetrics.map(compute)
  return {scope,name,stations,basins:basins(stations),basinCount:history.basinCount,metrics,
    years:frames.map(({year,sha256})=>({year,sha256})),method:history.method,revision:history.revision}
}
export type PeriodAssessment=ReturnType<typeof assessPeriod>
