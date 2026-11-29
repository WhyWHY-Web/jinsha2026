import type { ForecastSnapshot } from '../server/live-types'
import type { ForecastAnalysis } from '../server/forecast-model'
import type { ExportRow } from './export-view'
import { csvField,downloadText } from './assessment-export'
import { dateTime } from './live-state'

export const forecastNumber=(value:number|null)=>value===null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:2})

export function downloadForecastCsv(snapshot:ForecastSnapshot,scope:string,analysis:ForecastAnalysis) {
  const station=snapshot.stations.find(row=>row.id===analysis.stationId)
  const header=['分析范围','格点ID','研究格点','北京时间日期','累计区间小时','瞬时采样数','最高气温 °C','降水 mm','ET0 mm','P-ET0 mm',
    '气温有效采样数','降水有效小时','ET0有效小时','批次','抓取时间 UTC','计算时间 UTC','时间口径']
  const rows=analysis.days.filter(row=>!analysis.day || row.date===analysis.day).map(row=>[scope,analysis.stationId,station?.name,row.date,
    row.hours,row.instantCount,row.maxTemperature,row.precipitation,row.et0,row.balance,row.temperatureCount,row.precipitationCount,row.et0Count,
    snapshot.id,snapshot.retrievedAt,analysis.asOf,analysis.windowNote])
  downloadText('金沙江-逐日气象驱动-'+analysis.stationId+'.csv','\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
}

export function forecastRows(snapshot:ForecastSnapshot,scope:string,analysis:ForecastAnalysis):ExportRow[] {
  const station=snapshot.stations.find(row=>row.id===analysis.stationId)
  return [
    ['分析范围',scope,analysis.stationIds.length+' 个格点'],['预报批次',snapshot.id,'源起报时间未提供'],
    ['抓取时间',dateTime(snapshot.retrievedAt),'有效至 '+dateTime(snapshot.validTo)],
    ['计算时间',dateTime(analysis.asOf),analysis.day || '全部剩余时段'],
    ['查看格点',station?.name ?? analysis.stationId,analysis.stationId],
    ...analysis.days.filter(row=>!analysis.day || row.date===analysis.day).flatMap((row):ExportRow[]=>[
      [row.date+' 降水 / ET₀',forecastNumber(row.precipitation)+' / '+forecastNumber(row.et0)+' mm',row.hours+' h · 有效 '+row.precipitationCount+' / '+row.et0Count+' h'],
      [row.date+' P−ET₀ / 最高气温',forecastNumber(row.balance)+' mm / '+forecastNumber(row.maxTemperature)+' °C',row.temperatureCount+'/'+row.instantCount+' 气温采样'],
    ]),
    ...analysis.comparison.map((row):ExportRow=>[row.name+' P−ET₀ / 最高温',forecastNumber(row.balance)+' mm / '+forecastNumber(row.maxTemperature)+' °C',row.hours+' h · '+row.instantCount+' 采样']),
  ]
}
