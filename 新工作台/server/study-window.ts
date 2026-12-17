// Shared by Node, the static runtime, the UI, workers and scripts/recovery_grid.py.
export const studyWindow = {"from":2015,"to":2025,"baselineFrom":2016,"baselineEnd":2020} as const
export type StudyWindow = typeof studyWindow
export const studyYears = Array.from({length:studyWindow.to-studyWindow.from+1},(_,i)=>studyWindow.from+i)
// Preserve the five pre-event reference years when the observation record expands.
export const referenceYears = studyYears.filter(y=>y>=studyWindow.baselineFrom&&y<=studyWindow.baselineEnd)
export const referenceLabel = studyWindow.baselineFrom+'—'+studyWindow.baselineEnd
export const windowLabel = studyWindow.from+'—'+studyWindow.to
export const windowId = 'jinsha-'+studyWindow.from+'-'+studyWindow.to+'-v1'
export const inStudyYear = (year:unknown):year is number => typeof year==='number' &&
  Number.isInteger(year) && year>=studyWindow.from && year<=studyWindow.to
export const inStudyDate = (date:string) => inStudyYear(Number(date.slice(0,4)))
export const studyRows = <T extends {year:number}>(rows:readonly T[])=>rows.filter(row=>inStudyYear(row.year))
// Quarantine ambiguous observations before any "first" or "last" value can
// silently win. Station numbers in this archive are not the UI station IDs.
export function uniqueYears<T>(rows:readonly T[],year:(row:T)=>number){
  const count=new Map<number,number>()
  for(const row of rows)count.set(year(row),(count.get(year(row))??0)+1)
  return rows.filter(r=>inStudyYear(year(r))&&count.get(year(r))===1)
}
export const climateLimits={temp:{low:-65,high:60},precip:{low:0,high:12000}} as const
export const validClimate=(field:keyof typeof climateLimits,value:unknown):value is number=>
  typeof value==='number'&&Number.isFinite(value)&&value>=climateLimits[field].low&&value<=climateLimits[field].high
export function climateYears<T extends {station:string;station_id?:number;year:number;temp_c:number|null;precip_mm:number|null}>(rows:readonly T[]){
  const grouped=new Map<string,T[]>(),names=new Map<number,Set<string>>()
  for(const row of studyRows(rows)){
    if(!grouped.has(row.station))grouped.set(row.station,[])
    grouped.get(row.station)!.push(row)
    if(row.station_id!=null){
      if(!names.has(row.station_id))names.set(row.station_id,new Set())
      names.get(row.station_id)!.add(row.station)
    }
  }
  return [...grouped.values()].flatMap(group=>{
    if(new Set(group.flatMap(row=>row.station_id!=null?[row.station_id]:[])).size>1)return []
    return uniqueYears(group,row=>row.year).filter(row=>row.station_id==null||names.get(row.station_id)?.size===1)
      .map(row=>({...row,temp_c:validClimate('temp',row.temp_c)?row.temp_c:null,precip_mm:validClimate('precip',row.precip_mm)?row.precip_mm:null}))
  })
}
export function studyNdvi<T extends [string|number,number|null]>(values:Record<string,T[]>) {
  return Object.fromEntries(Object.entries(values).map(([id,rows])=>[id,uniqueYears(rows,([y])=>Number(y))
    .map(([y,v])=>[y,typeof v==='number'&&Number.isFinite(v)&&v>=-1&&v<=1?v:null] as T)]))
}
const dateKeys = ['year','compareYear','from','to','startYear','endYear','rseiYear','rseiCompareYear','monitorYear','baseYear','targetYear','trendYear','trendBase']
export function windowIssue(params:URLSearchParams | Record<string,unknown>) {
  for (const key of dateKeys) {
    const values=params instanceof URLSearchParams?params.getAll(key):[params[key]]
    for(const value of values) {
      if(value==null || value==='')continue
      if(typeof value==='number'?inStudyYear(value):typeof value==='string' && /^\d{4}$/.test(value) && inStudyYear(Number(value)))continue
      return {code:'STUDY_WINDOW',field:key,error:'研究年份限 '+windowLabel+' 年，请重新选择',available:studyWindow}
    }
  }
  return null
}
export function studyFlood<T extends {daily:{time:string[];river_discharge:number[]}}>(grids:T[]) {
  return grids.map(grid=>{
    const {time,river_discharge}=grid.daily
    if(time.length!==river_discharge.length)throw new Error('日流量与日期长度不一致')
    const values=river_discharge.filter((_,i)=>inStudyDate(time[i]))
    return {...grid,daily:{...grid.daily,time:time.filter(inStudyDate),river_discharge:values}}
  })
}
