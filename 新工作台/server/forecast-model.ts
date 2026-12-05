import type { ForecastHour, ForecastSnapshot, ForecastStation, LiveStatus, SourceStatus } from './live-types'

const hourMs=3_600_000
const beijingDate=(time:number)=>new Date(time+8*hourMs).toISOString().slice(0,10)
export const forecastWindowNote='北京时间。降水、ET₀ 按前一小时区间起点归日，纳入正在进行的整段小时，结束即移出。气温、VPD 使用尚未经过的采样时刻。'

export type ForecastSummary={id:string;retrievedAt:string;validFrom:string;validTo:string;lastForecastHourAt:string|null;stationCount:number}
export function forecastSummary(snapshot:ForecastSnapshot|null):ForecastSummary|null {
  if(!snapshot)return null
  const ends=snapshot.stations.map(station=>Date.parse(station.hours.at(-1)?.time ?? '')).filter(Number.isFinite)
  return {id:snapshot.id,retrievedAt:snapshot.retrievedAt,validFrom:snapshot.validFrom,validTo:snapshot.validTo,
    lastForecastHourAt:ends.length?new Date(Math.max(...ends)).toISOString():null,stationCount:snapshot.stations.length}
}

export function forecastFreshness(summary:ForecastSummary|null,now=Date.now()) {
  if(!summary)return {usable:false,reason:'missing' as const}
  const fetched=Date.parse(summary.retrievedAt),end=Date.parse(summary.validTo),last=Date.parse(summary.lastForecastHourAt ?? '')
  if(![fetched,end,last,now].every(Number.isFinite) || fetched>now+300_000 || summary.stationCount<1)return {usable:false,reason:'invalid' as const}
  if(end<=now || last<=now)return {usable:false,reason:'expired' as const}
  if(now-fetched>12*hourMs)return {usable:false,reason:'stale' as const}
  return {usable:true,reason:'current' as const}
}

export function snapshotLiveStatus(status:LiveStatus,summary:ForecastSummary|null,now=Date.now()):LiveStatus {
  const freshness=forecastFreshness(summary,now)
  const reasons={missing:'缺少预报批次摘要，无法核对时效。',invalid:'预报批次时间或覆盖无效。',expired:'预报有效期已结束。',stale:'预报抓取时间已超过 12 小时。',current:'预报批次在 12 小时更新门槛和有效期内。'}
  return {...status,asOf:new Date(now).toISOString(),mode:'snapshot',collecting:false,sources:status.sources.map(source=>{
    if(source.id!=='forecast')return {...source,nextCheckAt:null}
    const state:SourceStatus['state']=['fresh','offline','delayed','missing'].includes(source.state)
      ? freshness.usable?'offline':freshness.reason==='missing'?'missing':freshness.reason==='invalid'?'invalid':'delayed':source.state
    return {...source,state,nextCheckAt:null,...(summary?{retrievedAt:summary.retrievedAt,validFrom:summary.validFrom,validTo:summary.validTo}:{}),
      detail:reasons[freshness.reason]+' 公开站为发布时的只读资料快照；刷新网页不采集新资料。请在本机工作台检查来源并重新导出、发布后更新。'+source.detail}
  })}
}

export function forecastViewable(snapshot:ForecastSnapshot, now=Date.now()) {
  return Date.parse(snapshot.validTo)>now
    && snapshot.stations.some(station=>Date.parse(station.hours.at(-1)?.time ?? '')>now)
}

export function forecastUsable(snapshot:ForecastSnapshot, now=Date.now()) {
  return forecastFreshness(forecastSummary(snapshot),now).usable
}

export function forecastDays(station:ForecastStation, now=Date.now()) {
  const groups = new Map<string,{intervals:ForecastHour[];instants:ForecastHour[]}>()
  const group=(date:string)=>{
    const rows=groups.get(date) ?? {intervals:[],instants:[]}
    groups.set(date,rows)
    return rows
  }
  for (const hour of station.hours) {
    const end=Date.parse(hour.time)
    if (end>now) group(beijingDate(end-hourMs)).intervals.push(hour)
    if (end>=now) group(beijingDate(end)).instants.push(hour)
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([date,{intervals,instants}])=>{
    const numbers=(rows:ForecastHour[],key:'temperature'|'precipitation'|'et0'|'vpd')=>rows.map(row=>row[key]).filter((n):n is number=>n!==null && Number.isFinite(n))
    const completeSum=(values:number[])=>intervals.length && values.length===intervals.length ? values.reduce((a,b)=>a+b,0) : null
    const rain=numbers(intervals,'precipitation'),evaporation=numbers(intervals,'et0')
    const precipitation=completeSum(rain),et0=completeSum(evaporation)
    const temperatures=numbers(instants,'temperature'),vpds=numbers(instants,'vpd')
    return {date,hours:intervals.length,instantCount:instants.length,temperatureCount:temperatures.length,vpdCount:vpds.length,precipitationCount:rain.length,et0Count:evaporation.length,
      minTemperature:temperatures.length ? Math.min(...temperatures) : null,
      maxTemperature:temperatures.length ? Math.max(...temperatures) : null,
      maxVpd:vpds.length ? Math.max(...vpds) : null,precipitation,et0,
      balance:precipitation===null || et0===null ? null : precipitation-et0,
      intervalEnds:intervals.map(row=>row.time),sampleTimes:instants.map(row=>row.time)}
  })
}

export function forecastPeriod(station:ForecastStation, day='', now=Date.now()) {
  return summarizeDays(forecastDays(station,now),day)
}

function summarizeDays(rows:ReturnType<typeof forecastDays>,day:string) {
  const days=rows.filter(row=>!day || row.date===day)
  const intervalDays=days.filter(row=>row.hours>0)
  const count=(key:'hours'|'instantCount'|'temperatureCount'|'precipitationCount'|'et0Count')=>days.reduce((sum,row)=>sum+row[key],0)
  const sum=(key:'precipitation'|'et0')=>intervalDays.length && intervalDays.every(row=>row[key]!==null)?intervalDays.reduce((total,row)=>total+row[key]!,0):null
  const precipitation=sum('precipitation'),et0=sum('et0')
  const temperatures=days.flatMap(row=>row.maxTemperature===null?[]:[row.maxTemperature])
  return {days,hours:count('hours'),instantCount:count('instantCount'),precipitation,et0,balance:precipitation===null || et0===null?null:precipitation-et0,
    maxTemperature:temperatures.length?Math.max(...temperatures):null,
    temperatureCount:count('temperatureCount'),precipitationCount:count('precipitationCount'),et0Count:count('et0Count')}
}

function commonHours(stations:ForecastStation[]) {
  const times=stations.map(station=>new Set(station.hours.map(hour=>hour.time)))
  return new Set([...(times[0] ?? [])].filter(time=>times.every(set=>set.has(time))))
}

function compareDays(rows:{station:ForecastStation;days:ReturnType<typeof forecastDays>}[],day:string) {
  return rows.map(({station,days})=>({station,...summarizeDays(days,day)}))
    .sort((a,b)=>a.balance===null?b.balance===null?a.station.id.localeCompare(b.station.id):1:b.balance===null?-1:a.balance-b.balance)
}

function stationDays(stations:ForecastStation[],now:number) {
  const common=commonHours(stations)
  return stations.map(station=>({station,days:forecastDays({...station,hours:station.hours.filter(hour=>common.has(hour.time))},now)}))
}

export function compareForecastStations(stations:ForecastStation[],day='',now=Date.now()) {
  return compareDays(stationDays(stations,now),day)
}

export function analyzeForecast(stations:ForecastStation[],stationId:string | null,day:string,now:number) {
  const rows=stationDays(stations,now)
  const detail=rows.find(row=>row.station.id===stationId) ?? rows[0]
  if(!detail)return null
  const {days:chosenDays,...period}=summarizeDays(detail.days,day)
  return {
    asOf:new Date(now).toISOString(),stationId:detail.station.id,stationIds:stations.map(row=>row.id),day,windowNote:forecastWindowNote,
    days:detail.days,period,
    intervalEnds:chosenDays.flatMap(row=>row.intervalEnds),sampleTimes:chosenDays.flatMap(row=>row.sampleTimes),
    comparison:compareDays(rows,day).map(({station,days:_,...values})=>({id:station.id,name:station.name,...values})),
    dailyComparison:rows.map(({station,days})=>({id:station.id,name:station.name,days:days.map(row=>({
      date:row.date,hours:row.hours,precipitation:row.precipitation,balance:row.balance,
      precipitationCount:row.precipitationCount,et0Count:row.et0Count
    }))})),
  }
}

export type ForecastAnalysis=NonNullable<ReturnType<typeof analyzeForecast>>
