import type { ObservationStation } from '../server/live-types'
import type { Station } from './data'
import type { AssessmentReport } from './ecology-types'

export const projectMetrics = {
  ndvi:{name:'植被指数 NDVI',unit:'无量纲',digits:3,kind:'年度遥感',note:'MODIS 年度合成；作为独立证据，未进入 EEI。'},
  eei:{name:'生态综合指数 EEI',unit:'分',digits:1,kind:'经验评估',note:'项目经验模型，无固定 100 分上限；不是行政区 EQI。'},
  temperature:{name:'年均气温',unit:'°C',digits:1,kind:'年度气候',note:'NASA POWER 年度再分析；包含本机已确认的修正。'},
  precipitation:{name:'年降水量',unit:'mm',digits:0,kind:'年度气候',note:'NASA POWER 年度再分析；不是实时雨量。'},
  evapotranspiration:{name:'年蒸散量',unit:'mm',digits:0,kind:'年度气候',note:'历史年度气候档案，不作为实时水分收支。'},
  forest:{name:'林地占比',unit:'%',digits:1,kind:'固定背景',note:'站点土地覆盖台账；切换年份不代表林地发生变化。'},
  carbon:{name:'植被碳密度估算',unit:'tC/ha',digits:1,kind:'经验评估',note:'覆盖系数与年度降水估算，尚无样地碳储量验证。'},
  water:{name:'水源涵养代理',unit:'mm',digits:1,kind:'经验评估',note:'年降水与林地占比的经验关系，非实测涵养量。'},
  habitat:{name:'生境质量代理',unit:'指数',digits:3,kind:'固定背景',note:'土地覆盖类别加权，范围 0–1。'},
  risk:{name:'生态风险敏感性',unit:'分',digits:1,kind:'经验评估',note:'经验代理综合分，非灾害发生概率；高值需优先复核。'},
} as const
export type ProjectMetric = keyof typeof projectMetrics
export type AnnualLayer = {year:number;metric:ProjectMetric;values:Record<string,number|null>;source:string}

export type MonitoringQuality = 'archive'|'fresh'|'delayed'|'failed'|'missing'
export type MonitoringRow = {
  id:string; station:Station; network:'project'|'noaa'; value:number|null; unit:string;
  time:string; source:string; quality:MonitoringQuality; detail:string
}
export const monitoringQualityNames:Record<MonitoringQuality,string> = {
  archive:'历史档案',fresh:'近三日有资料',delayed:'观测延迟',failed:'采集失败',missing:'变量缺测',
}
export type MonitoringView = {
  network:'project'|'noaa';element:string;search:string;zone:string;quality:string;station:string|null;
  year:number;projectMetric:ProjectMetric;tab:'map'|'trend'|'comparison'|'coverage'|'table';flat:boolean;borders:boolean;bbox:string;comparisonDate:string
  model:boolean;lon:string;lat:string;zoom:string
}
export function readMonitoringQuery(search:string,years:number[],zones:string[]):MonitoringView {
  const q=new URLSearchParams(search), year=Number(q.get('monitorYear') ?? q.get('year'))
  const box=(q.get('monitorBbox') ?? '').split(',').map(Number)
  const validBox=box.length===4 && box.every(Number.isFinite) && box[0]>=-180 && box[2]<=180 && box[1]>=-85 && box[3]<=85 && box[0]<box[2] && box[1]<box[3]
  const model=q.get('monitorModel')==='1'
  const lon=q.get('monitorLon'),lat=q.get('monitorLat'),zoom=q.get('monitorZoom')
  const validCamera=(value:string|null,min:number,max:number)=>value!==null && value.trim()!=='' && Number(value)>=min && Number(value)<=max
  const savedCamera=validCamera(lon,-180,180) && validCamera(lat,-85,85) && validCamera(zoom,0,16)
  return {
    network:q.get('monitorNetwork')==='noaa'?'noaa':'project',element:q.get('monitorElement')==='PRCP'?'PRCP':'TAVG',
    projectMetric:Object.hasOwn(projectMetrics,q.get('monitorProjectMetric') ?? '')?q.get('monitorProjectMetric') as ProjectMetric:'ndvi',
    search:q.get('monitorSearch') ?? '',zone:zones.includes(q.get('monitorZone') ?? '')?q.get('monitorZone')!:'all',
    quality:Object.hasOwn(monitoringQualityNames,q.get('monitorQuality') ?? '')?q.get('monitorQuality')!:'all',
    station:q.has('monitorStation')?q.get('monitorStation') || null:q.get('station') || null,year:years.includes(year)?year:years.at(-1) ?? 2025,
    tab:monitorTab(q.get('monitorTab')),
    flat:q.get('monitorFlat')!=='0',borders:q.get('monitorBorders')!=='0',
    model,
    lon:savedCamera?lon!:'',lat:savedCamera?lat!:'',zoom:savedCamera?zoom!:'',
    bbox:validBox?box.join(','):'',comparisonDate:/^\d{4}-\d{2}-\d{2}$/.test(q.get('monitorComparisonDate') ?? '')?q.get('monitorComparisonDate')!:'',
  }
}
function monitorTab(value:string|null):MonitoringView['tab'] {
  return value==='comparison'||value==='table'||value==='coverage'||value==='trend'?value:'map'
}
export function writeMonitoringQuery(view:MonitoringView,url:URL):URL {
  url.searchParams.delete('monitorOnline')
  for(const [key,value] of Object.entries(view)) {
    const name='monitor'+key[0].toUpperCase()+key.slice(1)
    if(key==='station')url.searchParams.set(name,value===null?'':String(value))
    else if(value===null || value==='')url.searchParams.delete(name)
    else url.searchParams.set(name,typeof value==='boolean'?value?'1':'0':String(value))
  }
  return url
}
export function observationRow(station:ObservationStation, element:string, now=Date.now()):MonitoringRow {
  const record=station.latest[element]
  const valid=record && Number.isFinite(record.value)
  const age=valid ? now-Date.parse(record.date+'T00:00:00Z') : Infinity
  const quality:MonitoringQuality=station.error?'failed':!valid?'missing':!Number.isFinite(age) || age>=72*3_600_000?'delayed':'fresh'
  return {
    id:'noaa:'+station.id, network:'noaa',
    station:{id:'noaa:'+station.id,name:station.name,lon:station.lon,lat:station.lat,type:'NOAA 气象站',zone:'独立公开站网',elevation:station.elevation,temp:null,precip:null,cover:null},
    value:valid?record.value:null,unit:record?.unit ?? (element==='PRCP'?'mm':'°C'),time:valid?record.date:'未提供',
    source:'NOAA GHCN Daily',quality,
    detail:station.error?'本次采集失败，保留最后有效值':station.qualityRejected?`近期质量排除 ${station.qualityRejected} 项；当前值已通过源质量筛选`:'按所选变量的实际观测日期判断时效',
  }
}
export function projectRow(station:Station, values:Record<string,number|null>, year:number, source:string|undefined=undefined, metric:ProjectMetric='ndvi'):MonitoringRow {
  const value=values[station.id]
  return {id:station.id,station,network:'project',value:typeof value==='number' && Number.isFinite(value)?value:null,unit:projectMetrics[metric].unit,time:projectMetrics[metric].kind==='固定背景'?'固定背景':String(year)+' 年',source:source ?? (metric==='ndvi'?'MODIS 年度 NDVI 档案':'资料读取中'),quality:Number.isFinite(value)?'archive':'missing',detail:projectMetrics[metric].note}
}

export function summarizeStations(stations:Station[],values:Record<string,number|null>) {
  const valid=stations.flatMap(station=>typeof values[station.id]==='number' && Number.isFinite(values[station.id])?[{station,value:values[station.id] as number}]:[])
  return {valid,mean:valid.length?valid.reduce((sum,row)=>sum+row.value,0)/valid.length:null,
    zones:[...new Set(stations.map(station=>station.zone))].map(zone=>{const rows=valid.filter(row=>row.station.zone===zone);return {zone,count:rows.length,total:stations.filter(station=>station.zone===zone).length,mean:rows.length?rows.reduce((sum,row)=>sum+row.value,0)/rows.length:null}})}
}

export function pairedChange(stations:Station[],current:Record<string,number|null>,previous:Record<string,number|null>) {
  const paired=stations.flatMap(station=>{
    const a=current[station.id],b=previous[station.id]
    return typeof a==='number' && Number.isFinite(a) && typeof b==='number' && Number.isFinite(b)?[{id:station.id,delta:a-b}]:[]
  })
  return {count:paired.length,delta:paired.length?paired.reduce((sum,row)=>sum+row.delta,0)/paired.length:null,
    increased:paired.filter(row=>row.delta>0).length,decreased:paired.filter(row=>row.delta<0).length}
}

export function rankStationRisk(stations:Station[],report:AssessmentReport|null) {
  if(!report)return []
  return stations.map(station=>{
    const row=report?.stations.find(row=>row.id===station.id),score=row?.metrics.risk
    return {station,score:typeof score==='number' && Number.isFinite(score)?score:null,level:typeof score==='number' && Number.isFinite(score)?row!.riskLevel:'无法评估',assessment:row}
  }).sort((a,b)=>(b.score ?? -Infinity)-(a.score ?? -Infinity) || a.station.name.localeCompare(b.station.name,'zh-CN'))
}
