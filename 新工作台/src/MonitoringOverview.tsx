import {metricColor} from './chart-palette.ts'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Database, Download, Filter, Layers3, Leaf, LockKeyhole, MapPin, RefreshCw, Search, SlidersHorizontal, UnlockKeyhole, X } from 'lucide-react'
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

const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
const fmt=(value:number|null|undefined,digits=3)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const statusVersion=(status:LiveStatus|null)=>status?.sources.map(source=>[source.id,source.contentHash,source.state].join(':')).join('|') ?? ''
const qualityColor:Record<MonitoringQuality,string>={archive:'#77d8b6',fresh:'#77d8b6',delayed:'#e8bc78',failed:'#ed9f95',missing:'#a8b7c4'}

async function readMonitoring<T>(url:string, signal:AbortSignal):Promise<T> {
  const response=await fetch(url,{signal})
  if(!response.ok)throw new Error('数据读取失败（'+response.status+'）')
  return response.json()
}

export type MonitoringScope={bbox:string;region:string;stationIds:string[]}

export function MonitoringOverview({data,live,onAssess,onManage,onContext,onYears,online,onOnline}:{
  data:Dashboard;live:ReturnType<typeof useLiveStatus>;onAssess:(stationId:string|null,year:number,scope?:MonitoringScope)=>void;onManage:()=>void
  onContext:(stationId:string|null,year:number,bbox:string,needsStation:boolean)=>void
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
  const busy=!locked && (network==='project'?layerBusy:observationsBusy)
  const lockBusy=!locked && (layerBusy || observationsBusy)
  const error=[observationsError,layerError && meta.name+layerError].filter(Boolean).join('；')
  const hasSeries=['ndvi','temperature','precipitation','evapotranspiration'].includes(projectMetric)
  const [retry,retryReads]=useReadRetry(!!error && !locked)
  useEffect(()=>{
    const url=writeMonitoringQuery({network,element,projectMetric,search,zone,quality,station:selectedId,year,tab,flat,borders,bbox,comparisonDate,model,...mapCamera},new URL(window.location.href))
    if(url.href!==window.location.href)window.history.replaceState(null,'',url)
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
  const assessmentScope={bbox,region:zone==='all'?'':zone,stationIds:mapStationIds}
  const needsStation=network==='project' && (zone!=='all' || rows.length!==allRows.length) && !selected && !bbox
  useEffect(()=>onContext(selected?.network==='project'?selected.id:null,year,network==='project'?bbox:'',needsStation),[onContext,selected?.id,network,year,bbox,needsStation])
  const validRows=useMemo(()=>rows.filter(row=>row.value!==null),[rows])
  const average=validRows.length?validRows.reduce((sum,row)=>sum+row.value!,0)/validRows.length:null
  const noaaSelected=observations?.stations.find(station=>'noaa:'+station.id===selected?.id)
  const latestDates=[...new Set(rows.map(row=>row.time).filter(time=>/^\d{4}-\d{2}-\d{2}$/.test(time)))].sort()
  const selectedPoints:Point[]=network==='project' && hasSeries && selected && series?.id===selected.id && series.metric===projectMetric ? series.data.points ?? series.data.data ?? series.data.values ?? []
    :network==='project' && projectMetric==='ndvi' && !selected && rows.length===currentData.stations.length?currentData.ndvi:[]
  const recent=noaaSelected?.recent.filter(record=>record.element===element).sort((a,b)=>a.date.localeCompare(b.date)) ?? []
  const comparedIds=new Set(rows.map(row=>row.id))
  const observationsOnDate=new Map<string,number>()
  observations?.stations.filter(station=>comparedIds.has('noaa:'+station.id)).forEach(station=>{
    new Set(station.recent.filter(row=>row.element===element && Number.isFinite(row.value)).map(row=>row.date))
      .forEach(date=>observationsOnDate.set(date,(observationsOnDate.get(date) ?? 0)+1))
  })
  const dates=[...observationsOnDate.entries()].filter(([,count])=>count>=Math.min(2,rows.length)).map(([date])=>date).sort().reverse()
  const compareAt=dates.includes(comparisonDate)?comparisonDate:dates[0] ?? ''
  const compareRows=network==='project'?rows:rows.map(row=>{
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
  const marks=useMemo<Record<string,StationMark>>(()=>{
    const values=validRows.map(row=>row.value!)
    const min=Math.min(...values),max=Math.max(...values)
    return Object.fromEntries(rows.map(row=>{
      const reading=fmt(row.value,digits)+(row.value===null?'':' '+row.unit)
      const color=network==='project' && row.value!==null
        ? 'hsl('+(31+131*(max===min ? .5 :(row.value-min)/(max-min)))+' 75% 65%)'
        : qualityColor[row.quality]
      return [row.id,{reading,color}]
    }))
  },[rows,validRows,digits,network])
  function changeNetwork(next:'project'|'noaa') {setNetwork(next);setSelectedId(null);setZone('all');setQuality('all');setBbox('');setDrawing(false)}
  const choose=useCallback((station:Station)=>{setSelectedId(station.id);setFocusTick(tick=>tick+1)},[])
  function exportRows() {
    const header=['站点ID','站名','站网','经度','纬度','指标','数值','单位','原生时间','来源','质量状态','数据模式','快照时间']
    const values=(tab==='comparison'?compareRows:rows).map(row=>[row.id,row.station.name,row.network==='project'?'项目站':'NOAA',row.station.lon,row.station.lat,metric,row.value,row.unit,row.time,row.source,monitoringQualityNames[row.quality],locked?'浏览器锁定快照':'跟随最新',locked?.at ?? status?.asOf ?? '未提供'])
    downloadText('金沙江-监测总览-'+(network==='project'?year:'NOAA')+'.csv','\uFEFF'+[header,...values].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  return <section className="monitor-overview" aria-label="监测总览">
    <header className="monitor-context">
      <div className="monitor-context-title"><h2>监测检索与指标对比</h2></div>
      <div className="monitor-context-actions"><button type="button" className={locked?'is-locked':'is-following'} disabled={lockBusy} onClick={()=>locked?setLocked(null):setLocked({status:live.status,data,at:new Date().toISOString()})}>{locked?<LockKeyhole size={16}/>:<RefreshCw size={16}/>} {locked?'已锁定当前快照':'跟随最新'}</button><button type="button" onClick={exportRows} disabled={busy || !rows.length}><Download size={16}/>导出明细</button></div>
    </header>
    <details className="monitor-source-details"><summary>资料状态与更新说明{live.error?' · 连接中断':snapshot?' · 发布快照':' · 历史档案与近期观测分开显示'}</summary><p>{status?.sources.find(source=>source.id==='ghcn')?.detail} 年度指标按实际资料年份展示，固定背景不随年份变化。</p></details>
    {locked && <div className="monitor-banner" role="status"><LockKeyhole size={16}/><span>{newVersion?'有新资料版本。当前仍显示锁定的浏览器快照。':'当前数据已冻结于本浏览器，刷新页面后需重新锁定。'} 锁定于 {dateTime(locked.at)}</span><button type="button" onClick={()=>setLocked(null)}><UnlockKeyhole size={15}/>跟随最新</button></div>}
    {(error || live.error) && <div className="monitor-banner monitor-error" role="alert">{error || live.error}<button type="button" onClick={()=>{retryReads();live.refresh()}} disabled={Boolean(locked)}>重试读取</button></div>}
    <div className="monitor-filters">
      <label>站网<select aria-label="站网" value={network} onChange={event=>changeNetwork(event.target.value as 'project'|'noaa')}><option value="project">项目研究站 · {currentData.stations.length}</option><option value="noaa">NOAA 气象站 · {observations?.stations.length ?? (observationsBusy?'读取中':observationsError?'暂不可用':'暂无资料')}</option></select></label>
      <label>研究范围<select value={zone} disabled={network==='noaa'} onChange={event=>{setZone(event.target.value);setSelectedId(null)}}><option value="all">全流域</option>{zones.map(value=><option key={value}>{value}</option>)}</select></label>
      <label>指标<select disabled={Boolean(locked)} value={network==='project'?projectMetric:element} onChange={event=>{if(network==='project')setProjectMetric(event.target.value as ProjectMetric);else setElement(event.target.value);setQuality('all')}}>{network==='project'?Object.entries(projectMetrics).map(([id,item])=><option key={id} value={id}>{item.name}</option>):<><option value="TAVG">日均气温</option><option value="PRCP">日降水量</option></>}</select></label>
      {network==='project'?<label>档案年份<select value={year} disabled={Boolean(locked)} onChange={event=>setYear(Number(event.target.value))}>{years.map(value=><option key={value} value={value}>{value} 年</option>)}</select></label>:<span className="monitor-time-note">各站各变量最新有效观测</span>}
      <label>质量状态<select value={quality} onChange={event=>setQuality(event.target.value)}><option value="all">全部状态</option>{Object.entries(monitoringQualityNames).filter(([key])=>network==='project'?['archive','missing'].includes(key):key!=='archive').map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
      <span className="monitor-mode-note"><Database size={15}/>{snapshot?'静态发布快照':live.error?'来源时效待核对':busy?'正在读取资料':'现有源 · 每 30 秒核对版本'}</span>
    </div>
    <div className="monitor-filter-tags" aria-label="已启用的筛选">
      {search && <button type="button" onClick={()=>setSearch('')}>站名 {search} <X size={12}/></button>}
      {zone!=='all' && <button type="button" onClick={()=>setZone('all')}>{zone} <X size={12}/></button>}
      {quality!=='all' && <button type="button" onClick={()=>setQuality('all')}>{monitoringQualityNames[quality as MonitoringQuality]} <X size={12}/></button>}
      {bbox && <button type="button" onClick={()=>setBbox('')}>地图框选 <X size={12}/></button>}
    </div>
    <p className="monitor-metric-note">{network==='project'?<><b>{meta.kind}</b> {meta.note} 地图按当前筛选的数值着色，颜色仅表示高低；缺测为灰色。</>:'NOAA 为独立站网；同期比较使用各站同日有效记录。'}</p>
    <div className="monitor-stats">
      <article><span>项目研究点</span><strong>{currentData.stations.length}<small>处</small></strong><p>研究台账与年度遥感档案</p></article>
      <article><span>独立气象站</span><strong>{observations?.stations.length ?? '—'}<small>站</small></strong><p>NOAA 公开地面日观测</p></article>
      <article><span>当前筛选有效数据</span><strong>{validRows.length}<small>/ {rows.length}</small></strong><p>{metric} · 保留缺测位置</p></article>
      <article><span>{network==='project'?'历史档案时段':'所选变量最近观测'}</span><strong className="monitor-date">{network==='project'?year:latestDates.at(-1) ?? '暂无观测'}</strong><p>{network==='project'?meta.kind+' · 非实时实测':'实际日期 · 非抓取时间'}</p></article>
    </div>
    <div className="monitor-main">
      <aside className="monitor-stations monitor-card" aria-label="筛选后的站点">
        <div className="monitor-card-title"><h3><MapPin size={17}/>站点与数据</h3><span>{rows.length} 个对象</span></div>
        <label className="monitor-search"><Search size={17}/><input aria-label="搜索监测站点" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索站名、站号或分区"/>{search && <button type="button" aria-label="清除站点搜索" onClick={()=>setSearch('')}><X size={14}/></button>}</label>
        <div className="monitor-station-list">{rows.map(row=><button key={row.id} type="button" aria-pressed={selected?.id===row.id} onClick={()=>choose(row.station)}><span className="monitor-station-symbol" data-network={row.network}><MapPin size={15}/></span><span className="monitor-station-name"><b>{row.station.name}</b><small>{row.time} · {monitoringQualityNames[row.quality]}</small></span><strong>{fmt(row.value,digits)}</strong></button>)}{!rows.length && <p className="monitor-empty">没有匹配的站点，请调整筛选或清除框选。</p>}</div>
        <p className="monitor-station-foot">{network==='project'?'项目位置不代表联网实测设备。':'NOAA 为独立站网，不替代项目站输入。'} 单位：{unit}</p>
      </aside>
      <section className="monitor-map monitor-card" aria-label="联动地图">
        <div className="monitor-card-title"><h3><Layers3 size={17}/>{bbox?'框选研究区域':zone==='all'?'金沙江流域':zone}</h3><div><button type="button" aria-pressed={drawing} onClick={()=>setDrawing(!drawing)}><Filter size={15}/>{drawing?'取消框选':'地图框选'}</button>{bbox && <button type="button" onClick={()=>setBbox('')}>清除范围</button>}</div></div>
        <div className="monitor-map-canvas"><Suspense fallback={<p className="monitor-empty">正在加载地理视图…</p>}><TerrainMap initialModel={initial.model} onModelChange={setModel}
          initialView={initial.zoom?{lon:Number(initial.lon),lat:Number(initial.lat),zoom:Number(initial.zoom)}:null} onViewChange={rememberCamera}
          config={currentData.map} stations={mapStations} selected={selected?.station ?? null} scene="overview" relief rivers border={borders} expanded entire onSelect={choose} marks={marks} stationIds={mapStationIds} focusTick={focusTick} online={online} flat={flat} onFlatChange={setFlat} drawing={drawing} bbox={bbox || undefined} onBounds={value=>{setBbox(value);setSelectedId(null);setDrawing(false)}}/></Suspense></div>
        <div className="monitor-map-bottom"><div className="monitor-map-key">{network==='project'?<><span><i style={{background:'hsl(31 82% 62%)'}}/>低值</span><span><i style={{background:'hsl(162 82% 62%)'}}/>高值</span></>:<><span><i style={{background:qualityColor.fresh}}/>近三日</span><span><i style={{background:qualityColor.delayed}}/>延迟</span></>}<span><i style={{background:qualityColor.missing}}/>缺测</span></div><label><input type="checkbox" checked={borders} onChange={event=>setBorders(event.target.checked)}/>子流域</label><label><input type="checkbox" checked={online} onChange={event=>onOnline(event.target.checked)}/>在线增强</label></div>
      </section>
      <aside className="monitor-insights">
        <section className="monitor-card monitor-reading"><div className="monitor-card-title"><h3><Leaf size={17}/>{selected?'选中对象':'当前范围'}</h3>{selected && <button type="button" aria-label="清除监测对象选择" onClick={()=>setSelectedId(null)}><X size={15}/></button>}</div><div className="monitor-reading-body"><span className="monitor-reading-label">{selected?.station.name ?? (zone==='all'?'全流域已筛选站点':zone)}</span><div className="monitor-reading-value">{fmt(selected?selected.value:network==='project'?average:null,digits)}<small>{unit}</small></div><b>{metric}{!selected && network==='project'?' · 站点等权均值':''}</b><p>{selected?selected.time:network==='project'?year+' 年 · '+validRows.length+' 个有效站点':'各站日期不同，请选择站点查看实际观测。'}</p><span className="monitor-quality" data-state={selected?.quality}>{selected?monitoringQualityNames[selected.quality]:network==='project'?meta.kind:'独立公开观测'}</span><p className="monitor-reading-source">{network==='project'?layerCurrent?.source ?? selected?.source ?? (layerBusy?'读取中':'暂不可用'):observations?.source ?? 'NOAA GHCN Daily'}<br/>{selected?.detail ?? (network==='project'?'站点均值不代表流域面积统计。':'不把各站最新值混成同期排名。')}</p>
          {network==='project'?<>
            <p>评估范围 · {zone==='all'?'全流域':zone}{bbox?' ∩ 框选':''}{search?' · 匹配站名':''}{quality!=='all'?' · '+monitoringQualityNames[quality as MonitoringQuality]:''} · {rows.length} 站</p>
            <button type="button" className="monitor-primary" disabled={!rows.length || (quality!=='all' && !layerCurrent)} onClick={()=>onAssess(null,year,assessmentScope)}>评估当前范围</button>
            <button type="button" className="monitor-text-button" disabled={!selected} onClick={()=>selected && onAssess(selected.id,year)}>评估选中站</button>
            {trendMetric&&<button type="button" className="monitor-text-button" disabled={!selected} onClick={()=>selected&&onYears(selected.id,year,trendMetric)}>本站历年变化</button>}
          </>:<button type="button" className="monitor-primary" onClick={()=>onAssess(null,year)}>返回全流域年度评估</button>}
        </div></section>
        <section className="monitor-card monitor-quality-card"><div className="monitor-card-title"><h3><SlidersHorizontal size={17}/>数据质量与来源</h3></div><div className="monitor-quality-summary"><span>变量缺测 <b>{rows.filter(row=>row.quality==='missing').length}</b></span><span>延迟 / 失败 <b>{rows.filter(row=>row.quality==='delayed' || row.quality==='failed').length}</b></span></div><div className="monitor-sources">{status?.sources.filter(source=>['ghcn','forecast','sentinel2'].includes(source.id)).map(source=><div key={source.id}><b>{source.label}</b><span data-state={source.state}>{freshnessNames[source.state]}</span></div>)}{!status && <p>资料状态尚未读取。</p>}</div><button type="button" className="monitor-text-button" onClick={onManage}>核对资料与管理数据</button></section>
      </aside>
    </div>
    <section className="monitor-evidence monitor-card" aria-label="监测证据">
      <div className="monitor-evidence-heading"><div role="tablist" aria-label="监测证据视图">{([['trend','指标时序'],['comparison','同期站点对比'],['coverage','覆盖'],['table','数据明细']] as const).map(([id,title])=><button key={id} type="button" role="tab" aria-selected={tab===id} aria-controls={'monitor-'+id} id={'monitor-tab-'+id} onClick={()=>setTab(id)}>{title}</button>)}</div><span>{metric} · {unit} · {rows.length} 个对象</span></div>
      <div className="monitor-evidence-body" role="tabpanel" id={'monitor-'+tab} aria-labelledby={'monitor-tab-'+tab}>
        {tab==='comparison' && network==='noaa' && <p className="monitor-comparison-caption">下方对比与导出使用所选同一日期；地图、站点列表和右侧详情仍显示各站最新有效值。</p>}
        {tab==='trend' && <>{network==='project'?<div className="monitor-trend"><div><b>{selected?.station.name ?? '全流域项目站均值'} · {metric}</b><span>{selected?series?.id===selected.id && series.metric===projectMetric?series.data.source:'':projectMetric==='ndvi' && rows.length===currentData.stations.length?'MODIS 年度档案 · 站点等权':'请选择一个站点，查看其独立年度证据'}</span></div>{selectedPoints.length?<TrendChart points={selectedPoints} year={year} color={trendMetric?metricColor[trendMetric]:metricColor.water} onSelect={value=>{if(!locked)setYear(value)}} label={metric} unit={unit}/>:<p className="monitor-empty">{!hasSeries?meta.note+' 本指标显示所选年份或固定背景，点击「同期站点对比」查看站间差异。':locked?'当前锁定快照未包含该站趋势；解锁后可读取。':selected?'正在读取本站年度证据，或该站暂无序列。':'请选择一个站点查看对应年度曲线，不以全流域曲线替代筛选范围。'}</p>}</div>:<div className="monitor-daily"><b>{selected?.station.name ?? '选择一个 NOAA 站点查看日观测'} · {metric}</b>{recent.length?<><div className="monitor-daily-values">{recent.slice(-12).map(record=><div key={record.date}><span>{record.date.slice(5)}</span><b>{fmt(record.value,1)}</b></div>)}</div><p>NOAA 原生日观测 · {unit} · 缺测日期不补零；完整记录可在数据管理核对。</p></>:<p className="monitor-empty">{selected?'所选变量暂无近期有效记录。':'地图、站点列表和明细表共享当前筛选。'}</p>}</div>}</>}
        {tab==='comparison' && <><div className="monitor-comparison-caption"><b>{network==='project'?(meta.kind==='固定背景'?'固定背景':year+' 年')+' · '+metric:'NOAA 同日观测'}</b>
          {network==='noaa' && <label>对比日期<select aria-label="NOAA 对比日期" value={compareAt} onChange={event=>setComparisonDate(event.target.value)}>
            {dates.map(date=><option key={date} value={date}>{date} · {observationsOnDate.get(date)}/{rows.length} 站</option>)}{!dates.length && <option value="">暂无共同日期</option>}
          </select></label>}<span>{comparisonValues.length}/{rows.length} 站有效 · {unit}</span></div>
          {network==='noaa' && !compareAt?<p className="monitor-empty">当前范围没有符合条件的同日记录。可查看单站观测，或调整站点筛选。</p>:
            <div className="monitor-comparison-grid">{rankedComparison.map(row=><button type="button" key={row.id} onClick={()=>choose(row.station)} aria-pressed={selected?.id===row.id}>
              <span>{row.station.name}</span><b>{fmt(row.value,digits)}</b><small>{row.value===null?'缺测':unit}</small>
              {row.value!==null && <i className="monitor-value-bar" aria-hidden="true"><em style={{left:(Math.min(0,row.value)-comparisonMin)/comparisonSpan*100+'%',width:Math.abs(row.value)/comparisonSpan*100+'%'}}/></i>}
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
              data-missing={row.value==null} style={{background:row.value==null?undefined:'hsl(172 50% '+(23+Math.max(0,(row.value-dayMin)/daySpan)*27)+'%)'}}
              onClick={()=>{setComparisonDate(row.date);setTab('comparison')}}>{row.date.slice(5)}<b>{fmt(row.value,1)}</b></button>)}
          </div><p className="monitor-comparison-caption">最近有效日起回看 35 天。带共同有效记录的日期可进入同日对比。</p></>}
          {selected && !calendar.length && <p>所选变量缺少有效日观测。</p>}
        </>)}
        {tab==='table' && <div className="monitor-table-scroll"><table><caption>{network==='project'?(meta.kind==='固定背景'?'固定背景':year+' 年')+' · '+metric:'各站最新有效值，观测日期可能不同'} · CSV 包含当前全部筛选对象</caption><thead><tr><th>站名 / 站号</th><th>{metric}</th><th>单位</th><th>原生时间</th><th>来源</th><th>质量</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td><button type="button" onClick={()=>choose(row.station)}>{row.station.name}</button><small>{row.id}</small></td><td>{fmt(row.value,digits)}</td><td>{row.unit}</td><td>{row.time}</td><td>{row.source}</td><td>{monitoringQualityNames[row.quality]}</td></tr>)}</tbody></table>{!rows.length && <p className="monitor-empty">当前筛选没有记录。</p>}</div>}
      </div>
    </section>
    <footer className="monitor-footer"><span><Check size={14}/>来源、原生时间与缺测一同呈现</span><span>{locked?'浏览器锁定快照':snapshot?'静态快照，更新需重新发布':live.error?'来源时效待核对':'本机服务采集 · 最新版本跟随'} · EEI 保持现有经验模型口径</span></footer>
  </section>
}
