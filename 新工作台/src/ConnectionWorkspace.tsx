import { lazy,Suspense,useEffect,useState } from 'react'
import { Download,RefreshCw,Satellite } from 'lucide-react'
import type { Dashboard } from './data'
import type { RemoteArea,RemoteResult,RemoteStatus } from '../server/remote-types'
import { dateTime } from './live-state'
import { downloadText } from './assessment-export'

const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
const fmt=(value:number|null|undefined,digits=3)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const artifact=(result:RemoteResult,name:string)=>'/api/remote-sensing/artifacts/'+result.artifactId+'/'+name
export function ConnectionWorkspace() {
  const [data,setData]=useState<Dashboard|null>(null),[state,setState]=useState<RemoteStatus|null>(null)
  const [stationId,setStationId]=useState('shigu'),[bounds,setBounds]=useState(''),[selectedId,setSelectedId]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[version,setVersion]=useState(0)
  const [sourceError,setSourceError]=useState('')
  const [areaSearch,setAreaSearch]=useState('')
  const [focusedJob,setFocusedJob]=useState('')
  const readOnly=document.documentElement.dataset.jinshaMode==='public'
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/dashboard',{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error('站点台账暂不可用');return response.json()}).then(setData).catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[])
  useEffect(()=>{
    if(readOnly)return
    const controller=new AbortController()
    const load=()=>fetch('/api/remote-sensing',{signal:controller.signal,cache:'no-store'}).then(response=>{if(!response.ok)throw new Error('遥感处理服务暂不可用');return response.json()}).then(value=>{if(!controller.signal.aborted){setState(value);setSourceError('')}}).catch(error=>{if(!controller.signal.aborted)setSourceError(error.message)})
    void load();const timer=window.setInterval(()=>void load(),3000)
    return ()=>{controller.abort();window.clearInterval(timer)}
  },[version,readOnly])
  const area=state?.areas.find(area=>area.id===selectedId) ?? state?.areas.at(-1)
  const check=area?.lastCheck
  const automaticEnabled=Boolean(state?.automaticUpdates && state.processor.available)
  const jobs=state?.jobs.slice().reverse() ?? []
  const visibleJobs=area?jobs.filter(job=>job.areaId===area.id):jobs
  const job=visibleJobs.find(item=>item.id===focusedJob) ?? visibleJobs[0]
  const historical=job?.id===focusedJob && job?.result?.quality==='valid'?job.result:undefined
  const result=historical ?? area?.result
  async function submit() {
    if(busy)return
    setBusy(true);setError('')
    try {
      const bbox=bounds.trim()?bounds.split(',').map(Number):undefined
      const response=await fetch('/api/remote-sensing/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({stationId,bbox,automatic:true})})
      const value=await response.json();if(!response.ok)throw new Error(value.error ?? '任务未能创建')
      setSelectedId(value.job.areaId);setVersion(v=>v+1)
    }catch(error){setError((error as Error).message)}finally{setBusy(false)}
  }
  async function automatic(area:RemoteArea) {
    try {
      const response=await fetch('/api/remote-sensing/areas/'+area.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automatic:!area.automatic})})
      const value=await response.json();if(!response.ok)throw new Error(value.error ?? '更新设置失败');setVersion(v=>v+1)
    }catch(error){setError((error as Error).message)}
  }
  function exportAoi() {
    const station=data?.stations.find(station=>station.id===stationId)
    const dx=station ? .045/Math.cos(station.lat*Math.PI/180) : 0
    const b=bounds.trim()?bounds.split(',').map(Number):(station?[station.lon-dx,station.lat-.045,station.lon+dx,station.lat+.045]:[])
    if(b.length!==4 || b.some(value=>!Number.isFinite(value)) || b[0]>=b[2] || b[1]>=b[3]){setError('请先选择有效范围');return}
    downloadText('金沙江-AOI.geojson',JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{name:bounds.trim()?'自定义 AOI':station?.name,crs:'EPSG:4326'},geometry:{type:'Polygon',coordinates:[[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]],[b[0],b[1]]]]}}]},null,2),'application/geo+json')
  }
  return <section className="sheet-card connection-workspace" aria-label="真实数据连接与遥感处理">
    <div className="management-section-title"><h3><Satellite size={20}/>Sentinel-2 真实增量处理</h3><span>{state?.areas.length?state.areas.length+' 个已配置 AOI':'开放 STAC + COG 区域波段读取'}</span></div>
    <p>选择项目站周边或输入小范围 WGS84 坐标。后台检索实际影像，读取 B04 / B08 / SCL，校正反射率并排除云、阴影与雪，再发布 NDVI 和覆盖率。已登记范围每 6 小时检查新影像。</p>
    {readOnly?<p className="research-notice">静态网页不能提交遥感处理，请打开本机服务。</p>:<div className="connection-form"><label>项目站<select aria-label="遥感项目站" value={stationId} onChange={event=>setStationId(event.target.value)}>{data?.stations.map(station=><option value={station.id} key={station.id}>{station.name}</option>)}</select></label>
      <label>自定义范围（可选）<input aria-label="遥感范围坐标" placeholder="西经度,南纬度,东经度,北纬度" value={bounds} onChange={event=>setBounds(event.target.value)}/></label>
      <button type="button" disabled={busy || !data || !state?.processor.available} onClick={()=>void submit()}><RefreshCw size={16}/>{busy?'正在提交':'检索并计算 NDVI'}</button><button type="button" onClick={exportAoi}><Download size={16}/>导出 AOI</button></div>}
    <p className="management-footnote">单任务最多 0.3° × 0.3°，处理网格 20 m。选站默认生成约 10 km 的周边矩形，均值按有效像元计算。低覆盖或失败时保留最后可用影像。</p>
    {state && !state.processor.available && <p className="research-notice" role="status">{state.processor.detail}</p>}
    {(error || sourceError) && <p className="research-error" role="alert">{error || sourceError}</p>}
    {Boolean(state?.areas.length) && <label className="source-filter">检索 AOI <input value={areaSearch} onChange={event=>setAreaSearch(event.target.value)} placeholder="区域、站点或任务范围"/></label>}
    <div className="remote-area-tabs">{state?.areas.filter(area=>[area.name,area.bbox.join(',')].some(text=>text.toLowerCase().includes(areaSearch.trim().toLowerCase()))).map(item=><button type="button" key={item.id} aria-pressed={item.id===area?.id} onClick={()=>{setSelectedId(item.id);setFocusedJob('')}}>{item.name} · {item.result?.quality==='valid'?'有可核查成果':'待处理 / 覆盖不足'}</button>)}</div>
    {area && <p className="remote-schedule">{area.automatic && automaticEnabled?'自动检查已开启':'自动检查已关闭'} · 最近检查 {dateTime(check?.at ?? area.lastCheckedAt)} · 下次检查 {area.automatic && automaticEnabled?dateTime(area.nextCheckAt):'未安排'} <button type="button" onClick={()=>void automatic(area)}>{area.automatic?'暂停此区域':'开启此区域自动检查'}</button></p>}
    {check && <p className="research-notice">最近检查 · {check.detail}{check.coverage!=null && `（有效覆盖 ${fmt(check.coverage*100,1)}%，观测时间 ${dateTime(check.observedAt)}）`}{check.status==='failed' || check.status==='insufficient_coverage' ? result?'。当前显示上次发布影像。':'。当前没有达到发布阈值的影像。':''}</p>}
    {area && <p className="management-footnote">AOI 西、南、东、北 · {area.bbox.map(value=>value.toFixed(5)).join('，')}</p>}
    {result && area && <>
      <div className="remote-summary"><div><span>{historical?'所选历史影像':'最近可用影像'}</span><b>{dateTime(result.observedAt)}</b></div><div><span>区域 NDVI 均值</span><b>{fmt(result.statistics.mean)}</b></div><div><span>有效覆盖</span><b>{fmt(result.statistics.coverage*100,1)}%</b></div><div><span>有效 / AOI 面积</span><b>{fmt(result.statistics.validAreaKm2,2)} / {fmt(result.statistics.aoiAreaKm2,2)} km²</b></div></div>
      {historical && <button type="button" onClick={()=>setFocusedJob('')}>回到最近可用影像</button>}
      <div className="remote-result"><div className="remote-map">{data?<Suspense fallback={<p>正在加载成果地图…</p>}><TerrainMap initialModel={false} key={result.artifactId} config={data.map} stations={data.stations} selected={null} scene="vegetation" relief rivers border={false} expanded={false} entire={false} onSelect={()=>{}} stationIds={[]}
          initialView={{lon:(result.bbox[0]+result.bbox[2])/2,lat:(result.bbox[1]+result.bbox[3])/2,zoom:11.8}} online={false} flat onFlatChange={()=>{}} drawing={false} bbox={area.bbox.join(',')} onBounds={()=>{}} raster={{url:artifact(result,'preview.png'),bounds:result.bbox}}/></Suspense>:<img src={artifact(result,'preview.png')} alt={area.name+'真实 NDVI 栅格，透明区域为排除或缺测像元'}/>}</div>
        <div className="remote-evidence"><h4>来源与可复核成果</h4><p>{result.itemId}</p><p>空间参考 {result.crs} · 输出网格 {result.resolutionM} m</p><p>计算版本 {result.method}</p><p>云与阴影排除 {fmt(result.statistics.cloudShadowPixels,0)} 像元，雪排除 {fmt(result.statistics.snowPixels,0)} 像元。</p><div className="remote-links"><a href={artifact(result,'result.json')} download>完整计算依据 JSON</a><a href={artifact(result,'ndvi.tif')} download>NDVI GeoTIFF</a><a href={result.sourceUrl} target="_blank" rel="noreferrer">源影像 STAC 记录</a></div><p className="remote-color-key">低 NDVI <i/> 高 NDVI · 透明为缺测</p>{result.notes.map(note=><p key={note}>{note}</p>)}</div></div>
    </>}
    {!readOnly && <section className="remote-jobs"><h4>遥感任务时间轴 · {visibleJobs.length} 次</h4>
      {job ? <>
        <label className="source-filter">检查记录 <select aria-label="遥感任务记录" value={job.id} onChange={event=>setFocusedJob(event.target.value)}>
          {visibleJobs.map(item=><option key={item.id} value={item.id}>{dateTime(item.createdAt)} · {item.name} · {{queued:'排队中',running:'处理中',succeeded:'处理完成',failed:'失败'}[item.status]}</option>)}
        </select></label>
        <ol className="task-timeline">{(job.events?.length?job.events:[{at:job.createdAt,stage:'创建任务'},{at:job.updatedAt,stage:job.stage}]).map((event,index)=>
          <li key={event.at+'-'+index}><time>{dateTime(event.at)}</time><b>{event.stage}</b></li>)}</ol>
        {job.error && <p className="research-error" role="alert">{job.error}</p>}
        {job.result && <div className="remote-coverage">
          <p>本次有效面积 {fmt(job.result.statistics.validAreaKm2,2)} / {fmt(job.result.statistics.aoiAreaKm2,2)} km² · 有效覆盖 {fmt(job.result.statistics.coverage*100,1)}% · 发布阈值 5%</p>
          <meter min={0} max={100} low={5} optimum={100} value={job.result.statistics.coverage*100} aria-label="遥感任务有效覆盖率"/>
        </div>}
      </>:<p>尚未提交任务。选择范围后可处理实际影像。</p>}
    </section>}
  </section>
}
