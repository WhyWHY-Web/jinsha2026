import {metricColor} from './chart-palette.ts'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, Download, Filter, LockKeyhole, MapPin, RefreshCw, Search, SlidersHorizontal, UnlockKeyhole, X } from 'lucide-react'
import type { Dashboard, Point, Series, Station, StationMark } from './data'
import type { LiveStatus, ObservationSnapshot } from '../server/live-types'
import { dateTime, freshnessNames, isPublishedSnapshot, useReadRetry, type useLiveStatus } from './live-state'
import { TrendChart } from './TrendChart'
import { NdviHistory } from './NdviHistory'
import { csvField, downloadText } from './assessment-export'
import type { CameraView } from './view-query'
import type { YearMetric } from '../server/year-types.ts'
import {yearMetricFor} from './recovery-view'
import { monitoringQualityNames, observationRow, projectRow, projectMetrics, readMonitoringQuery, writeMonitoringQuery, type AnnualLayer, type ProjectMetric, type MonitoringQuality } from './monitoring-data'
import './monitoring.css'
import './task-desk.css'

const evidenceTabs=[['map','站点地图'],['trend','指标时序'],['comparison','同期对比'],['coverage','覆盖'],['table','数据明细']] as const
const shortTabs={map:'地图',trend:'时序',comparison:'对比',coverage:'覆盖',table:'明细'}
const stationColor=(fraction:number)=>'hsl(174 70% '+(34+fraction*50)+'%)'
const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
const fmt=(value:number|null|undefined,digits=3)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const statusVersion=(status:LiveStatus|null)=>status?.sources.map(source=>[source.id,source.contentHash,source.state].join(':')).join('|') ?? ''
const qualityColor:Record<MonitoringQuality,string>={archive:'#77d8b6',fresh:'#77d8b6',delayed:'#e8bc78',failed:'#ed9f95',missing:'#a8b7c4'}

async function readMonitoring<T>(url:string, signal:AbortSignal):Promise<T> {
  const response=await fetch(url,{signal})
  if(!response.ok)throw new Error('数据补充中（'+response.status+'）')
  return response.json()
}

export type MonitoringScope={bbox:string;region:string;stationIds:string[]}

export function MonitoringOverview({data,live,onAssess,onManage,onContext,onCompare,onYears,online,onOnline}:{
  data:Dashboard;live:ReturnType<typeof useLiveStatus>;onAssess:(stationId:string|null,year:number,scope?:MonitoringScope)=>void;onManage:()=>void
  onContext:(stationId:string|null,year:number,scope:MonitoringScope,base:number|undefined,block:'empty'|'noaa'|undefined)=>void
  onCompare:(year:number,base:number,scope:MonitoringScope,metric:ProjectMetric)=>void
  onYears:(id:string,year:number,metric:YearMetric)=>void
  online:boolean;onOnline:(value:boolean)=>void
}) {
  const years=useMemo(()=>[...new Set([...data.ndvi,...data.climate].map(point=>point.year))].sort((a,b)=>a-b),[data.ndvi,data.climate])
  const [initial]=useState(()=>readMonitoringQuery(window.location.search,years,data.stations.map(station=>station.zone)))
  const [network,setNetwork]=useState(initial.network)
  const [projectMetric,setProjectMetric]=useState(initial.projectMetric)
  const [element,setElement]=useState(initial.element),[search,setSearch]=useState(initial.search),[zone,setZone]=useState(initial.zone)
  const [quality,setQuality]=useState(initial.quality),[selectedId,setSelectedId]=useState<string|null>(initial.station)
  const [year,setYear]=useState(initial.year)
  const [observations,setObservations]=useState<ObservationSnapshot|null>(null)
  const [layer,setLayer]=useState<AnnualLayer|null>(null)
  const [series,setSeries]=useState<{id:string;metric:ProjectMetric;data:Series}|null>(null)
  const [observationsBusy,setObservationsBusy]=useState(true),[observationsError,setObservationsError]=useState('')
  const [layerBusy,setLayerBusy]=useState(true),[layerError,setLayerError]=useState('')
  const [locked,setLocked]=useState<{status:LiveStatus|null;data:Dashboard;at:string}|null>(null)
  const [tab,setTab]=useState(initial.tab)
  const [listOpen,setListOpen]=useState(false)
  const [conditionsOpen,setConditionsOpen]=useState(false)
  const [flat,setFlat]=useState(initial.flat),[borders,setBorders]=useState(initial.borders)
  const [model,setModel]=useState(initial.model)
  const [mapCamera,setMapCamera]=useState(()=>({lon:initial.lon,lat:initial.lat,zoom:initial.zoom}))
  const rememberCamera=useCallback(({lon,lat,zoom}:CameraView)=>{
    const next={lon:lon.toFixed(5),lat:lat.toFixed(5),zoom:zoom.toFixed(2)}
    setMapCamera(current=>current.lon===next.lon && current.lat===next.lat && current.zoom===next.zoom?current:next)
  },[])
  const [focusTick,setFocusTick]=useState(0),[bbox,setBbox]=useState(initial.bbox),[drawing,setDrawing]=useState(false)
  const [comparisonDate,setComparisonDate]=useState(initial.comparisonDate)
  const currentData=locked?.data ?? data, status=locked?locked.status:live.status
  const snapshot=isPublishedSnapshot(status)
  const version=statusVersion(live.status)
  const observationsVersion=live.status?.sources.find(source=>source.id==='ghcn')?.contentHash
  const newVersion=Boolean(locked && statusVersion(locked.status)!==version)
  const layerCurrent=layer?.year===year && layer.metric===projectMetric?layer:null
  const meta=projectMetrics[projectMetric],digits=network==='project'?meta.digits:1
  const [before,setBefore]=useState(()=>{
    const params=new URLSearchParams(window.location.search)
    return Number(params.get('monitorBefore')??params.get('compareYear')??2020)
  })
  const [picked,setPicked]=useState<string[]>(()=>{
    const ids=new Set(new URLSearchParams(window.location.search).get('monitorPicked')?.split(','))
    return network==='project'?currentData.stations.map(station=>station.id).filter(id=>ids.has(id)):[]
  })
  const [order,setOrder]=useState<'map'|'drop'|'rise'>('map')
  const [reference,setReference]=useState<AnnualLayer|null>(null)
  const [referenceBusy,setReferenceBusy]=useState(false)
  const [referenceError,setReferenceError]=useState(false)
  const candidates=years.filter(value=>value<year)
  const project=network==='project'
  const comparable=project&&meta.kind!=='固定背景'
  const base=comparable?(candidates.includes(before)?before:candidates.at(-1)):undefined
  const [retry,retryReads]=useReadRetry(!locked&&!!(layerError||observationsError||base&&referenceError))
  const earlier=reference?.year===base&&reference?.metric===projectMetric?reference:null
  useEffect(()=>{
    if(locked||!base)return
    const controller=new AbortController()
    setReferenceBusy(true)
    setReferenceError(false)
    setReference(null)
    readMonitoring<AnnualLayer>('/api/monitoring/annual?year='+base+'&metric='+projectMetric,controller.signal)
      .then(payload=>{if(!controller.signal.aborted)setReference(payload)})
      .catch(()=>{if(!controller.signal.aborted)setReferenceError(true)})
      .finally(()=>{if(!controller.signal.aborted)setReferenceBusy(false)})
    return ()=>controller.abort()
  },[base,projectMetric,version,retry,locked,data])
  const busy=!locked && (network==='project'?layerBusy:observationsBusy)
  const lockBusy=!locked && (layerBusy || observationsBusy)
  const error=[observationsError,layerError && meta.name+layerError].filter(Boolean).join('；')
  const hasSeries=['ndvi','temperature','precipitation','evapotranspiration'].includes(projectMetric)
  useEffect(()=>{
    const url=writeMonitoringQuery({network,element,projectMetric,search,zone,quality,station:selectedId,year,tab,flat,borders,bbox,comparisonDate,model,...mapCamera},new URL(window.location.href))
    if(url.href!==window.location.href)window.history.replaceState(window.history.state,'',url)
  },[network,element,projectMetric,search,zone,quality,selectedId,year,tab,flat,borders,bbox,comparisonDate,model,mapCamera])
  useEffect(()=>{
    if(locked)return
    const controller=new AbortController()
    setObservationsBusy(true)
    setObservationsError('')
    readMonitoring<{snapshot:ObservationSnapshot|null}>('/api/live/observations',controller.signal)
      .then(({snapshot})=>{if(!controller.signal.aborted)setObservations(snapshot)})
      .catch(()=>{if(!controller.signal.aborted)setObservationsError('NOAA 观测未能读取')})
      .finally(()=>{if(!controller.signal.aborted)setObservationsBusy(false)})
    return ()=>controller.abort()
  },[observationsVersion,retry,locked])
  useEffect(()=>{
    if(locked)return
    const controller=new AbortController()
    setLayerBusy(true)
    setLayerError('')
    readMonitoring<AnnualLayer>('/api/monitoring/annual?year='+year+'&metric='+projectMetric,controller.signal)
      .then(payload=>{if(!controller.signal.aborted)setLayer(payload)})
      .catch(()=>{if(!controller.signal.aborted){setLayer(null);setLayerError('图层未能读取')}})
      .finally(()=>{if(!controller.signal.aborted)setLayerBusy(false)})
    return ()=>controller.abort()
  },[year,projectMetric,version,retry,locked,data])
  useEffect(()=>{
    if(locked || network!=='project' || !selectedId || !hasSeries)return
    const controller=new AbortController()
    readMonitoring<Series>('/api/series?station='+encodeURIComponent(selectedId)+'&metric='+projectMetric,controller.signal)
      .then(payload=>{if(!controller.signal.aborted)setSeries({id:selectedId,metric:projectMetric,data:payload})})
      .catch(()=>{if(!controller.signal.aborted)setSeries(null)})
    return ()=>controller.abort()
  },[selectedId,network,projectMetric,hasSeries,version,retry,locked,data])
  const projects=useMemo(()=>currentData.stations.map(station=>projectRow(station,layerCurrent?.values ?? {},year,layerCurrent?.source,projectMetric)),[currentData.stations,layerCurrent,year,projectMetric])
  const observationAt=locked?Date.parse(locked.at):live.checkedAt
  const noaa=useMemo(()=>{
    const now=observationAt || Date.now()
    return observations?.stations.map(station=>({...observationRow(station,element,now),source:observations.source})) ?? []
  },[observations,element,observationAt])
  const allRows=network==='project'?projects:noaa
  const mapStations=useMemo(()=>network==='project'?currentData.stations:(observations?.stations.map(station=>observationRow(station,'TAVG').station) ?? []),[network,currentData.stations,observations])
  const zones=[...new Set(currentData.stations.map(station=>station.zone))]
  const rows=useMemo(()=>{
    const bounds=bbox?bbox.split(',').map(Number):null
    const keyword=search.toLowerCase()
    return allRows.filter(row=>(zone==='all' || network==='noaa' || row.station.zone===zone) && (quality==='all' || row.quality===quality)
      && (!keyword || [row.station.name,row.id,row.station.zone].some(value=>value.toLowerCase().includes(keyword)))
      && (!bounds || row.station.lon>=bounds[0] && row.station.lat>=bounds[1] && row.station.lon<=bounds[2] && row.station.lat<=bounds[3]))
  },[allRows,bbox,network,quality,search,zone])
  const mapStationIds=useMemo(()=>rows.map(row=>row.id),[rows])
  const selected=rows.find(row=>row.id===selectedId) ?? null
  const activeIds=useMemo(()=>project?mapStationIds.filter(id=>picked.includes(id)):[],[project,mapStationIds,picked])
  // A filter may hide checked stations. Never broaden an empty selection to all matches.
  const analysisIds=picked.length?activeIds:mapStationIds
  const assessmentScope=useMemo(()=>({bbox,region:zone==='all'?'':zone,stationIds:analysisIds}),[bbox,zone,analysisIds])
  const block=!project?'noaa':!analysisIds.length?'empty':undefined
  useEffect(()=>onContext(project?selected?.id??null:null,year,assessmentScope,base,block),
    [onContext,selected?.id,project,year,assessmentScope,base,block])
  useEffect(()=>{
    const url=new URL(window.location.href)
    if(base)url.searchParams.set('monitorBefore',String(base));else url.searchParams.delete('monitorBefore')
    if(picked.length)url.searchParams.set('monitorPicked',picked.join(','));else url.searchParams.delete('monitorPicked')
    if(url.href!==window.location.href)window.history.replaceState(null,'',url)
  },[base,picked])
  const comparison=useMemo(()=>rows.map(row=>{
    const raw=earlier?.values[row.id]
    const old=typeof raw==='number'&&Number.isFinite(raw)?raw:null
    const delta=row.value!=null&&old!=null?Number((row.value-old).toFixed(6)):null
    return {...row,old,delta}
  }),[rows,earlier])
  const sorted=base&&order!=='map'?comparison.slice().sort((a,b)=>a.delta==null?(b.delta==null?0:1):b.delta==null?-1:
    order==='drop'?a.delta-b.delta:b.delta-a.delta):comparison
  const sample=comparison.filter(row=>analysisIds.includes(row.id))
  const pairs=sample.filter(row=>row.delta!==null)
  const deltaText=(n:number|null)=>(n!=null&&n>0?'+':'')+fmt(n,Math.max(digits,projectMetric==='ndvi'?4:2))
  const reading=selected?comparison.find(row=>row.id===selected.id):undefined
  const pairedBefore=reading?reading.old:pairs.length?pairs.reduce((sum,row)=>sum+row.old!,0)/pairs.length:null
  const pairedAfter=reading?reading.value:pairs.length?pairs.reduce((sum,row)=>sum+row.value!,0)/pairs.length:null
  const change=pairedBefore==null||pairedAfter==null?null:pairedAfter-pairedBefore
  const jump=pairs.slice().sort((a,b)=>Math.abs(b.delta!)-Math.abs(a.delta!))[0]
  const ready=!!base&&!!earlier&&!!layerCurrent&&!!analysisIds.length&&!referenceBusy&&!busy&&!locked
  function togglePick(id:string){
    setPicked(previous=>previous.includes(id)?previous.filter(value=>value!==id):[...previous,id])
  }
  const validRows=useMemo(()=>rows.filter(row=>row.value!==null),[rows])
  const usable=sample.filter(r=>r.value!==null)
  const sampleMean=usable.length?usable.reduce((sum,r)=>sum+r.value!,0)/usable.length:null
  const noaaSelected=observations?.stations.find(station=>'noaa:'+station.id===selected?.id)
  const latestDates=[...new Set(rows.map(row=>row.time).filter(time=>/^\d{4}-\d{2}-\d{2}$/.test(time)))].sort()
  const fullSample=sample.length===currentData.stations.length
  const selectedPoints:Point[]=network==='project' && hasSeries && selected && series?.id===selected.id && series.metric===projectMetric ? series.data.points ?? series.data.data ?? series.data.values ?? []
    :network==='project' && projectMetric==='ndvi' && !selected && fullSample?currentData.ndvi:[]
  const recent=noaaSelected?.recent.filter(record=>record.element===element).sort((a,b)=>a.date.localeCompare(b.date)) ?? []
  const comparedIds=new Set(rows.map(row=>row.id))
  const observationsOnDate=new Map<string,number>()
  observations?.stations.filter(station=>comparedIds.has('noaa:'+station.id)).forEach(station=>{
    new Set(station.recent.filter(row=>row.element===element && Number.isFinite(row.value)).map(row=>row.date))
      .forEach(date=>observationsOnDate.set(date,(observationsOnDate.get(date) ?? 0)+1))
  })
  const dates=[...observationsOnDate.entries()].filter(([,count])=>count>=Math.min(2,rows.length)).map(([date])=>date).sort().reverse()
  const compareAt=dates.includes(comparisonDate)?comparisonDate:dates[0] ?? ''
  const compareRows=network==='project'?sample:rows.map(row=>{
    const station=observations!.stations.find(station=>'noaa:'+station.id===row.id)!
    const record=station.recent.find(record=>record.element===element && record.date===compareAt)
    return {...observationRow({...station,latest:record?{[element]:record}:{}},element,observationAt || Date.now()),source:observations!.source,time:compareAt || '无共同日期'}
  })
  const metric=network==='project'?meta.name:element==='PRCP'?'日降水量':'日均气温'
  const trendMetric=yearMetricFor(projectMetric)
  const unit=network==='project'?meta.unit:element==='PRCP'?'mm':'°C'
  const rankedComparison=compareRows.slice().sort((a,b)=>a.value==null?b.value==null?0:1:b.value==null?-1:b.value-a.value)
  const comparisonValues=rankedComparison.flatMap(row=>row.value==null?[]:[row.value])
  const comparisonMin=Math.min(0,...comparisonValues),comparisonMax=Math.max(0,...comparisonValues)
  const comparisonSpan=comparisonMax-comparisonMin || 1
  const latestDate=noaaSelected?.latest[element]?.date
  const calendar=latestDate?Array.from({length:35},(_,index)=>{
    const date=new Date(Date.parse(latestDate)-(34-index)*86_400_000).toISOString().slice(0,10)
    return {date,value:recent.find(row=>row.date===date)?.value ?? (date===latestDate?noaaSelected?.latest[element]?.value ?? null:null)}
  }):[]
  const dayValues=calendar.flatMap(row=>row.value==null?[]:[row.value])
  const dayMin=Math.min(...dayValues),daySpan=Math.max(...dayValues)-dayMin || 1
  const values=validRows.map(row=>row.value!)
  const min=Math.min(...values),max=Math.max(...values)
  const marks=useMemo<Record<string,StationMark>>(()=>{
    return Object.fromEntries(rows.map(row=>{
      const reading=fmt(row.value,digits)+(row.value===null?'':' '+row.unit)
      const color=network==='project' && row.value!==null
        ? stationColor(max===min ? .5:(row.value-min)/(max-min))
        : qualityColor[row.quality]
      return [row.id,{reading,color}]
    }))
  },[rows,min,max,digits,network])
  function changeNetwork(next:'project'|'noaa') {setNetwork(next);setPicked([]);setSearch('');setSelectedId(null);setZone('all');setQuality('all');setBbox('');setDrawing(false)}
  const choose=useCallback((station:Station)=>{setSelectedId(station.id);setFocusTick(tick=>tick+1)},[])
  function exportRows(){
    const header=['站点ID','站名','站网','经度','纬度','指标','数值','单位','原生时间','来源','质量状态','数据模式','快照时间',...(base?['对照年份','对照值','差值（本期减对照）','对照来源']:[])]
    const output=project?sample:(tab==='comparison'?compareRows:rows)
    const values=output.map(row=>{
      const pair=sample.find(r=>r.id===row.id)
      return [row.id,row.station.name,project?'项目站':'NOAA',row.station.lon,row.station.lat,metric,row.value,row.unit,row.time,row.source,
        monitoringQualityNames[row.quality],locked?'浏览器锁定快照':'跟随最新',locked?.at??status?.asOf??'未提供',
        ...(base?[base,pair?.old,pair?.delta,earlier?.source]:[])]
    })
    downloadText('金沙江-监测总览-'+(network==='project'?year:'NOAA')+'.csv','\uFEFF'+[header,...values].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  const unavailable=rows.filter(row=>row.quality==='missing').length
  const exportLabel=picked.length?'导出所选':!project&&tab==='comparison'?'导出同日':'导出明细'
  const delayed=rows.filter(row=>row.quality==='delayed'||row.quality==='failed').length
  const object=selected?.station.name??(project?(picked.length?'已选 '+activeIds.length+' 站':zone==='all'?(fullSample?'全流域研究站':'筛选的 '+rows.length+' 站'):zone):'请选择 NOAA 站点')
  return <section className="monitor-overview" aria-label="监测总览">
    <header className="monitor-context desk-title">
      <h2>{project?'研究站点':'气象观测'}</h2>
      <div className="monitor-selectors">
        <button type="button" aria-label={'筛选条件 · '+metric+' · '+(project?(base?base+' → ':'')+year:'NOAA')} aria-expanded={conditionsOpen} aria-controls="monitor-conditions"
          onClick={()=>{setConditionsOpen(!conditionsOpen);setListOpen(false)}}>
          <SlidersHorizontal size={16}/><span>{metric} · </span>{project?(base?base+' → ':'')+year:'NOAA'}<ChevronDown size={16}/>
        </button>
        <button type="button" className="station-list-toggle" aria-expanded={listOpen} aria-controls="monitor-stations"
          onClick={()=>{setListOpen(!listOpen);setConditionsOpen(false)}}>
          <MapPin size={16}/>{listOpen?'收起清单':'选择站点'} · {analysisIds.length}<ChevronDown size={16}/>
        </button>
      </div>
      <div className="monitor-context-actions">
        <button type="button" className={locked?'is-locked':'is-following'} aria-label={locked?'解锁当前快照':'跟随最新，点击锁定快照'} title={locked?'解锁当前快照':'跟随最新，点击锁定快照'} disabled={lockBusy||!!base&&referenceBusy} onClick={()=>locked?setLocked(null):setLocked({status:live.status,data,at:new Date().toISOString()})}>
          {locked?<LockKeyhole size={16}/>:<RefreshCw size={16}/>}<span>{locked?'已锁定当前快照':'跟随最新'}</span></button>
        <button type="button" className="monitor-download" title={exportLabel} aria-label={exportLabel} onClick={exportRows} disabled={busy||!analysisIds.length||!!base&&!earlier||!project&&tab==='comparison'&&!compareAt}><Download size={16}/><span>{exportLabel}</span></button>
        {project&&base&&<button type="button" className="desk-primary" disabled={!ready} onClick={()=>onCompare(year,base,assessmentScope,projectMetric)}>
          比较 {analysisIds.length} 站 <ArrowRight size={16}/></button>}
        <button type="button" onClick={()=>onAssess(selectedId,year,assessmentScope)}>生态评估</button>
      </div>
    </header>
    {base&&referenceError&&<div className="monitor-banner" role="status">对照年补充中，可继续查看本期。<button type="button" disabled={!!locked} onClick={()=>retryReads()}>重试对照年</button></div>}
    {locked && <div className="monitor-banner" role="status"><LockKeyhole size={16}/><span>{newVersion?'有新资料版本。当前仍显示锁定的浏览器快照。':'快照已冻结，解锁后可进入评估。'} 锁定于 {dateTime(locked.at)}</span><button type="button" onClick={()=>setLocked(null)}><UnlockKeyhole size={15}/>跟随最新</button></div>}
    {(error || live.error || live.offlineSnapshot) && <div className="monitor-banner" role="status">{live.offlineSnapshot ? '离线快照' : (error || live.error)}<button type="button" onClick={()=>{retryReads();live.refresh()}} disabled={Boolean(locked)}>重试读取</button></div>}
    <div className="monitor-filters" id="monitor-conditions" data-open={conditionsOpen}>
      <label>站网<select aria-label="站网" disabled={!!locked} value={network} onChange={event=>changeNetwork(event.target.value as 'project'|'noaa')}><option value="project">项目研究站 · {currentData.stations.length}</option><option value="noaa">NOAA 气象站 · {observations?.stations.length ?? (observationsBusy?'读取中':observationsError?'补充中':'暂无资料')}</option></select></label>
      <label>指标<select disabled={Boolean(locked)} value={network==='project'?projectMetric:element} onChange={event=>{if(network==='project')setProjectMetric(event.target.value as ProjectMetric);else setElement(event.target.value);setQuality('all')}}>{network==='project'?Object.entries(projectMetrics).map(([id,item])=><option key={id} value={id}>{item.name}</option>):<><option value="TAVG">日均气温</option><option value="PRCP">日降水量</option></>}</select></label>
      {network==='project'?<label>档案年份<select value={year} disabled={Boolean(locked)} onChange={event=>setYear(Number(event.target.value))}>{years.map(value=><option key={value} value={value}>{value} 年</option>)}</select></label>:<span className="monitor-time-note">各站各变量最新有效观测</span>}
      {comparable&&!!base&&<label>对照年<select aria-label="监测对照年" disabled={!!locked} value={base} onChange={e=>setBefore(Number(e.target.value))}>{candidates.map(y=><option key={y} value={y}>{y} 年</option>)}</select></label>}
        <label>研究范围<select value={zone} disabled={network==='noaa'} onChange={event=>{setZone(event.target.value);setSelectedId(null)}}><option value="all">全流域</option>{zones.map(value=><option key={value}>{value}</option>)}</select></label>
        <label>质量状态<select value={quality} onChange={event=>setQuality(event.target.value)}><option value="all">全部状态</option>{Object.entries(monitoringQualityNames).filter(([key])=>network==='project'?['archive','missing'].includes(key):key!=='archive').map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
    </div>
    <div className="monitor-filter-tags" aria-label="已启用的筛选">
      {picked.length>activeIds.length&&<span role="status">已勾选 {picked.length} 站，当前筛选内 {activeIds.length} 站。仅处理筛选内的已选站。<button type="button" onClick={()=>setPicked([])}>清空勾选</button></span>}
      {search && <button type="button" onClick={()=>setSearch('')}>站名 {search} <X size={12}/></button>}
      {zone!=='all' && <button type="button" onClick={()=>setZone('all')}>{zone} <X size={12}/></button>}
      {quality!=='all' && <button type="button" onClick={()=>setQuality('all')}>{monitoringQualityNames[quality as MonitoringQuality]} <X size={12}/></button>}
      {bbox && <button type="button" onClick={()=>setBbox('')}>地图框选 <X size={12}/></button>}
    </div>
    <div className="monitor-main">
      <aside id="monitor-stations" className="monitor-stations" data-open={listOpen} aria-label="筛选后的站点">
        <label className="monitor-search"><Search size={17}/><input aria-label="搜索监测站点" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索站名、站号或分区"/>{search && <button type="button" aria-label="清除站点搜索" onClick={()=>setSearch('')}><X size={14}/></button>}</label>
        {project&&<div className="station-order">
          {picked.length?<button type="button" onClick={()=>setPicked([])}>清空已选 · {picked.length} 站</button>:
            jump?.delta?<button type="button" onClick={()=>{choose(jump.station);setListOpen(false)}}>变化最大 · {jump.station.name}</button>:<span>{project&&layerBusy?'正在核对站点':project&&layerError?'补充中，请重试':validRows.length+' 站有效'}</span>}
          {base&&<select value={order} aria-label="站点排序" onChange={e=>setOrder(e.target.value as typeof order)}>
            <option value="map">沿江顺序</option><option value="drop">差值从小到大</option><option value="rise">差值从大到小</option>
          </select>}
        </div>}
        <div className="monitor-station-list">{sorted.map(row=><div className="sample-line" key={row.id} data-current={row.id===selected?.id}>
          {project&&<label><input type="checkbox" aria-label={'纳入'+row.station.name+'站'} checked={activeIds.includes(row.id)} onChange={()=>togglePick(row.id)}/></label>}
          <button type="button" aria-pressed={selected?.id===row.id} onClick={()=>{choose(row.station);setListOpen(false)}}>
            <span className="monitor-station-name"><b>{row.station.name}</b><small>{project?row.station.zone:row.time+' · '+monitoringQualityNames[row.quality]}</small></span>
            <span className="sample-value"><strong>{fmt(row.value,projectMetric==='ndvi'&&project?4:digits)}</strong>
              {base&&<small data-dir={Math.sign(row.delta??0)}>{earlier?row.delta==null?'缺测':deltaText(row.delta):'—'}</small>}</span>
          </button>
        </div>)}{!rows.length&&<p className="monitor-empty">没有匹配的站点。请调整上方筛选或清除框选。</p>}</div>
        <p className="monitor-station-foot">{base?'本期值 / 较 '+base+' 年差值':project?'项目站年度档案':'NOAA 独立观测'} · {unit}</p>
      </aside>
      <section className="monitor-evidence" aria-label="监测证据">
        <div className="monitor-reading">
          <div className="monitor-measure">
            <div><h3>{object}</h3>{selected&&<button type="button" aria-label="清除监测对象选择" onClick={()=>setSelectedId(null)}><X size={15}/></button>}</div>
            <span>{metric}{!selected&&project?' · 有效站点均值':''}{selected?' · '+selected.time+' · '+monitoringQualityNames[selected.quality]:project?' · '+year+' 年':' · 各站日期可能不同'}</span>
          </div>
          <div className="monitor-reading-value">{fmt(selected?selected.value:project?sampleMean:null,project&&projectMetric==='ndvi'?4:digits)}<small>{unit}</small></div>
          {!!base&&<div className="paired-sample">
            <span>{selected?'本站对照':'共同样本 · '+pairs.length+' 站'}</span>
            {earlier&&layerCurrent?<div>
              <span>{base} 年 <b>{fmt(pairedBefore,4)}</b></span>
              {!reading&&pairs.length!==usable.length&&<><ArrowRight size={14}/><span>{year} 年 <b>{fmt(pairedAfter,4)}</b></span></>}
              <strong data-dir={Math.sign(change??0)}>{change==null?'无法配对':'差值 '+deltaText(change)}</strong>
            </div>:<span role="status">{referenceError||layerError?'两期数据不全':'正在核对两期记录…'}</span>}
          </div>}
          <div className="reading-actions">
            {project?<>
              {selected&&trendMetric&&<button type="button" onClick={()=>onYears(selected.id,year,trendMetric)}>本站历年变化</button>}
              {selected&&<button type="button" disabled={!!locked} onClick={()=>onAssess(selected.id,year)}>评估选中站</button>}
              <button type="button" disabled={!analysisIds.length||!!locked||busy} onClick={()=>onAssess(null,year,assessmentScope)}>{picked.length?'评估所选站点':'评估当前范围'}</button>
            </>:<button type="button" onClick={()=>changeNetwork('project')}>切换到项目站评估</button>}
          </div>
        </div>
        <div className="monitor-evidence-heading">
          <div role="tablist" aria-label="监测证据视图">
            {evidenceTabs.map(([id,title],i)=><button key={id} type="button" role="tab" aria-selected={tab===id}
              tabIndex={tab===id?0:-1} aria-controls="monitor-view" id={'monitor-tab-'+id}
              onClick={()=>{setDrawing(false);setTab(id)}} onKeyDown={event=>{
                const last=evidenceTabs.length-1
                const index=({ArrowRight:i===last?0:i+1,ArrowLeft:i===0?last:i-1,Home:0,End:last} as Record<string,number>)[event.key]
                if(index==null)return
                event.preventDefault()
                const next=document.getElementById('monitor-tab-'+evidenceTabs[index][0])
                next?.focus()
                next?.click()
              }} aria-label={title}><span>{title}</span><span>{shortTabs[id]}</span></button>)}
          </div>
          {tab==='map'&&<button type="button" aria-pressed={drawing} onClick={()=>setDrawing(!drawing)} aria-label={drawing?'取消框选':'地图框选'}><Filter size={15}/><span>{drawing?'取消框选':'地图框选'}</span></button>}
        </div>
        <div className="monitor-evidence-body" data-tab={tab} role="tabpanel" id="monitor-view" aria-labelledby={'monitor-tab-'+tab}>
          {tab==='map'&&<section className="monitor-map" aria-label="联动地图">
            <div className="monitor-map-canvas"><Suspense fallback={<p className="monitor-empty">正在加载地理视图…</p>}><TerrainMap initialModel={model} onModelChange={setModel}
              initialView={mapCamera.zoom?{lon:Number(mapCamera.lon),lat:Number(mapCamera.lat),zoom:Number(mapCamera.zoom)}:null} onViewChange={rememberCamera}
              config={currentData.map} stations={mapStations} selected={selected?.station ?? null} scene="overview" relief rivers border={borders} expanded entire onSelect={choose} marks={marks} stationIds={mapStationIds} focusTick={focusTick} online={online} flat={flat} onFlatChange={setFlat} drawing={drawing} bbox={bbox || undefined} onBounds={value=>{setBbox(value);setSelectedId(null);setDrawing(false)}}/></Suspense></div>
            <div className="monitor-map-bottom"><div className="monitor-map-key">
              {project?values.length>0&&<span>
                {min!==max?<>{fmt(min,digits)}<i className="station-scale" style={{background:'linear-gradient(90deg,'+stationColor(0)+','+stationColor(1)+')'}}/>{fmt(max,digits)}</>:
                  <><i style={{background:stationColor(.5)}}/>{fmt(min,digits)}</>} {unit}
              </span>:<><span><i style={{background:qualityColor.fresh}}/>近三日</span><span><i style={{background:qualityColor.delayed}}/>延迟</span>
                {rows.some(row=>row.quality==='failed')&&<span><i style={{background:qualityColor.failed}}/>待核对</span>}</>}
              <span><i style={{background:qualityColor.missing}}/>缺测</span>
            </div><label><input type="checkbox" checked={borders} onChange={event=>setBorders(event.target.checked)}/>子流域</label><label><input type="checkbox" checked={online} onChange={event=>onOnline(event.target.checked)}/>在线增强</label></div>
          </section>}
        {tab==='comparison' && network==='noaa' && <p className="monitor-comparison-caption">对比和导出使用所选日期。站点清单和上方读数显示各站最新有效值。</p>}
        {tab==='trend' && <>{network==='project'?<div className="monitor-trend"><div><b>{selected?.station.name ?? (fullSample&&projectMetric==='ndvi'?'全流域项目站均值':object)} · {metric}</b><span>{selected?series?.id===selected.id && series.metric===projectMetric?series.data.source:'':projectMetric==='ndvi' && fullSample?'MODIS 年度档案 · 站点等权':'请选择一个站点，查看其独立年度证据'}</span></div>{selectedPoints.length?<TrendChart points={selectedPoints} year={year} color={trendMetric?metricColor[trendMetric]:metricColor.water} onSelect={value=>{if(!locked)setYear(value)}} label={metric} unit={unit}/>:<p className="monitor-empty">{!hasSeries?meta.note+' 本指标显示所选年份或固定背景，点击「同期对比」查看站间差异。':locked?'当前锁定快照未包含该站趋势；解锁后可读取。':selected?'正在读取本站年度证据，或该站暂无序列。':'请选择一个站点查看对应年度曲线，不以全流域曲线替代筛选范围。'}</p>}</div>:<div className="monitor-daily"><b>{selected?.station.name ?? '选择一个 NOAA 站点查看日观测'} · {metric}</b>{recent.length?<><div className="monitor-daily-values">{recent.slice(-12).map(record=><div key={record.date}><span>{record.date.slice(5)}</span><b>{fmt(record.value,1)}</b></div>)}</div><p>NOAA 原生日观测 · {unit} · 缺测日期不补零；完整记录可在数据管理核对。</p></>:<p className="monitor-empty">{selected?'所选变量暂无近期有效记录。':'地图、站点列表和明细表共享当前筛选。'}</p>}</div>}</>}
        {tab==='comparison' && <><div className="monitor-comparison-caption"><b>{network==='project'?(meta.kind==='固定背景'?'固定背景':year+' 年')+' · '+metric:'NOAA 同日观测'}</b>
          {network==='noaa' && <label>对比日期<select aria-label="NOAA 对比日期" value={compareAt} onChange={event=>setComparisonDate(event.target.value)}>
            {dates.map(date=><option key={date} value={date}>{date} · {observationsOnDate.get(date)}/{rows.length} 站</option>)}{!dates.length && <option value="">暂无共同日期</option>}
        </select></label>}<span>{project&&(layerBusy||referenceBusy)?'正在核对两期资料':project&&(layerError||referenceError)?'补充中，请重试':(activeIds.length?'已选 ':'')+comparisonValues.length+'/'+compareRows.length+' 站有效 · '+unit}</span></div>
          {network==='noaa' && !compareAt?<p className="monitor-empty">当前范围没有符合条件的同日记录。可查看单站观测，或调整站点筛选。</p>:
            <div className="monitor-comparison-grid">{rankedComparison.map(row=><button type="button" key={row.id} onClick={()=>choose(row.station)} aria-pressed={selected?.id===row.id}>
              <span>{row.station.name}</span><b>{row.value===null?'缺测':fmt(row.value,digits)}</b>
              {row.value!==null && <i className="monitor-value-bar" aria-hidden="true"><i style={{left:-comparisonMin/comparisonSpan*100+'%'}}/><em data-negative={row.value<0} style={{left:(Math.min(0,row.value)-comparisonMin)/comparisonSpan*100+'%',width:Math.abs(row.value)/comparisonSpan*100+'%'}}/></i>}
            </button>)}</div>}
        </>}
        {tab==='coverage' && (network==='project'?<>
          <p className="monitor-comparison-caption">年度 NDVI 档案 · {rows.length} 个筛选站点{locked?' · 快照年份已锁定':''}</p>
          {currentData.ndviHistory?<NdviHistory stations={rows.map(row=>row.station)} years={currentData.ndvi.map(row=>row.year)} history={currentData.ndviHistory}
            stationId={selected?.id} year={year} onPick={(station,value)=>{choose(station);if(!locked)setYear(value)}}/>:<p>当前服务版本缺少站点年度档案。</p>}
        </>:<>
          <p className="monitor-comparison-caption">{selected?.station.name ?? '请先选择一个 NOAA 站点'} · {metric} · 原生日期 {latestDate ?? '暂无'}</p>
          {calendar.length>0 && <><div className="monitor-calendar" aria-label="NOAA 观测日历">
            {calendar.map(row=><button type="button" key={row.date} title={row.date+' '+(row.value==null?'缺测':fmt(row.value,1)+' '+unit)}
              aria-label={row.date+' '+(row.value==null?'缺测':fmt(row.value,1)+' '+unit)} disabled={row.value==null || !dates.includes(row.date)}
              data-missing={row.value==null} style={{background:row.value==null?undefined:'hsl(172 50% '+(53+Math.max(0,(row.value-dayMin)/daySpan)*30)+'%)'}}
              onClick={()=>{setComparisonDate(row.date);setTab('comparison')}}>{row.date.slice(5)}<b>{fmt(row.value,1)}</b></button>)}
          </div><p className="monitor-comparison-caption">最近有效日起回看 35 天。带共同有效记录的日期可进入同日对比。</p></>}
          {selected && !calendar.length && <p>所选变量缺少有效日观测。</p>}
        </>)}
        {tab==='table' && <div className="monitor-table-scroll"><table><caption>{network==='project'?(meta.kind==='固定背景'?'固定背景':year+' 年')+' · '+metric:'各站最新有效值，观测日期可能不同'} · {picked.length?'明细与 CSV 均为勾选的 '+activeIds.length+' 站':'CSV 包含当前全部筛选对象'}</caption><thead><tr><th>站名 / 站号</th><th>{metric}</th><th>单位</th><th>原生时间</th><th>来源</th><th>质量</th></tr></thead><tbody>{(project?sample:rows).map(row=><tr key={row.id}><td><button type="button" onClick={()=>choose(row.station)}>{row.station.name}</button><small>{row.id}</small></td><td>{fmt(row.value,digits)}</td><td>{row.unit}</td><td>{row.time}</td><td>{row.source}</td><td>{monitoringQualityNames[row.quality]}</td></tr>)}</tbody></table>{!analysisIds.length && <p className="monitor-empty">当前筛选没有记录。</p>}</div>}
        </div>
      </section>
    </div>
    <details className="monitor-source-details">
      <summary>资料与质量 · <span className="monitor-mode-note">{snapshot?'静态发布快照':live.error?'连接中断':status?'本机服务':'正在核对'}</span>
        {unavailable>0&&' · 缺测 '+unavailable+' 站'}{delayed>0&&' · 延迟或待核 '+delayed}</summary>
      <p>{project?(base?pairs.length+' / '+sample.length+' 站两期可比':validRows.length+' / '+rows.length+' 站有效'):'NOAA 独立站网 · 最近观测 '+(latestDates.at(-1)??'暂无')} · {locked?'当前快照已锁定':'每 30 秒核对版本'}</p>
      <p>{project?layerCurrent?.source??selected?.source??(layerBusy?'正在读取来源':'来源补充中'):observations?.source??'NOAA GHCN Daily'} · {project?meta.note:selected?.detail}</p>
      <p>{project?'地图按本期筛选站点数值着色，灰色表示缺测。项目位置不代表联网设备，等权站点均值不代表流域面积。勾选决定比较、评估、明细和导出范围。地图保留全部筛选站点。':status?.sources.find(s=>s.id==='ghcn')?.detail}</p>
      <div className="monitor-sources">{status?.sources.filter(source=>['ghcn','forecast','sentinel2'].includes(source.id)).map(source=>
        <span key={source.id}>{source.label} · {freshnessNames[source.state]}</span>)}{!status && <p>资料状态尚未读取。</p>}
        <button type="button" onClick={onManage}>核对资料与管理数据</button>
      </div>
      <footer className="monitor-footer">{locked?'浏览器锁定快照':snapshot?'静态快照，更新需重新发布':live.error?'来源时效待核对':status?'本机服务采集 · 最新版本跟随':'正在核对资料来源'} · EEI 沿用项目经验模型</footer>
    </details>
  </section>
}
