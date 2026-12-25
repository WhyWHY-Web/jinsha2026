import {studyWindow,inStudyYear} from '../server/study-window.ts'
import { lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentProps,type ReactNode } from 'react'
import { ArrowRight,ChartNoAxesCombined,Database,Download,Expand,FileCheck2,Leaf,Maximize2,Minimize2,Save,Table2,RefreshCw,ShieldAlert,X } from 'lucide-react'
import type { Dashboard,Station } from './data'
import type { AssessmentReport,EcologyOptions } from './ecology-types'
import type { useLiveStatus } from './live-state'
import { freshnessNames } from './live-state'
import { pairedChange,rankStationRisk,summarizeStations,type AnnualLayer } from './monitoring-data'
import { dashboardCharts,radarDimensions,riskPalette } from './dashboard-charts'
import type { DashboardView,CameraView } from './view-query'
import { dashboardLevels } from './view-query'
import { NdviHistory } from './NdviHistory'
import './dashboard.css'
import { assessmentCsv,downloadText } from './assessment-export'
import { assessmentEvidence,saveRun } from './saved-runs'
import { useTheme } from './theme'
import { getChartPalette } from './chart-palette'


const DashboardChart=lazy(()=>import('./DashboardChart').then(module=>({default:module.DashboardChart})))
const fmt=(value:number|null|undefined,digits=1)=>typeof value==='number' && Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:digits}):'—'
function ChartData({ready,chart,columns,rows}:{
  ready:boolean;chart:ComponentProps<typeof DashboardChart>;columns:string[];rows:ReactNode[][]
}) {
  const [table,setTable]=useState(false)
  const dialog=useRef<HTMLDialogElement>(null)
  const toggle=useRef<HTMLButtonElement>(null)
  const [expanded,setExpanded]=useState(false)
  const series=chart.option.series
  const hasData=Array.isArray(series) && series.some(item=>
    'data' in item && Array.isArray(item.data) && item.data.some(point=>{
      const value=point && typeof point==='object' && 'value' in point?point.value:point
      return Array.isArray(value)?value.some(Number.isFinite):Number.isFinite(value)
    }))
  function toggleSize(){
    const frame=dialog.current!
    frame.close()
    if(expanded)frame.show()
    else frame.showModal()
    setExpanded(!expanded)
    toggle.current?.focus({preventScroll:true})
  }
  return <dialog ref={dialog} open className="board-figure" aria-label={chart.label}
    onCancel={event=>{event.preventDefault();toggleSize()}}>
    <div className="board-chart-tools">
      {expanded && <strong>{chart.label}</strong>}
      <button type="button" aria-pressed={table} onClick={()=>setTable(!table)}>
        {table?<ChartNoAxesCombined size={16}/>:<Table2 size={16}/>}{table?'显示图表':'查看数据表'}
      </button>
      <button ref={toggle} type="button" onClick={toggleSize} aria-label={(expanded?'还原':'放大')+chart.label}>
        {expanded?<Minimize2 size={16}/>:<Maximize2 size={16}/>}{expanded?'还原':'放大'}
      </button>
    </div>
    {table?<div className="board-risk-table"><table aria-label={chart.label}><thead><tr>{columns.map(column=><th key={column}>{column}</th>)}</tr></thead>
      <tbody>{rows.map((row,index)=><tr key={index}>{row.map((value,cell)=><td key={cell}>{value}</td>)}</tr>)}</tbody></table></div>
      :ready && !hasData?<p className="board-chart-empty" role="status">当前范围或年份暂无可绘制的数据</p>
      :ready?<Suspense fallback={<div className="dashboard-echart">正在加载图表…</div>}><DashboardChart {...chart}/></Suspense>
      :<div className="dashboard-echart" role="status">正在准备图表…</div>}
  </dialog>
}
type AnnualResult<T>={url:string;year:number;retry:number;value:T|null}
function useAnnualResult<T>(url:string|null,year:number,retry:number) {
  const [result,setResult]=useState<AnnualResult<T>|null>(null)
  useEffect(()=>{
    if(!url)return
    const controller=new AbortController()
    const deadline=window.setTimeout(()=>controller.abort(),10_000)
    let active=true
    fetch(url,{signal:controller.signal}).then(response=>{
      if(!response.ok)throw new Error('资料暂不可读取')
      return response.json() as Promise<T>
    }).then(value=>{if(active)setResult({url,year,retry,value})})
      .catch(()=>{if(active)setResult({url,year,retry,value:null})})
      .finally(()=>window.clearTimeout(deadline))
    return ()=>{active=false;controller.abort();window.clearTimeout(deadline)}
  },[url,year,retry])
  return result?.url===url && result.year===year && result.retry===retry?result:null
}

export function EcologicalDashboard({data:sourceData,live,year,onYear,onStationCount,selected,onSelect,onAssess,onManage,board,onBoard,dataVersion=0,scope,onScope,compareYear,onCompareYear,bbox,expectedRun,onRun,stationIds,regionId}:{
  onStationCount:(count:number|null)=>void
  onData?:(tab:'field'|'remote'|'algorithms'|'methods')=>void
  data:Dashboard;live:ReturnType<typeof useLiveStatus>;year:number;onYear:(year:number)=>void;selected:Station|null;onSelect:(station:Station|null)=>void
  onAssess:(station:string|null,year:number)=>void;onMonitor?:()=>void;onManage:()=>void;onResults?:()=>void
  board:DashboardView;onBoard:(value:DashboardView)=>void;online?:boolean;onOnline?:(value:boolean)=>void
  dataVersion?:number;scope:string;onScope:(scope:string)=>void;compareYear:string;onCompareYear:(year:string)=>void;bbox:string;onBbox?:(bbox:string)=>void
  camera?:CameraView|null;onCamera?:(value:CameraView)=>void;flat?:boolean;onFlat?:(value:boolean)=>void;model?:boolean;onModel?:(value:boolean)=>void
  expectedRun:string;onRun:(value:string)=>void;stationIds:string;regionId:string
}) {
  const theme=useTheme()
  const themeRiskPalette=getChartPalette(theme).riskPalette
  const [scopeRetry,setScopeRetry]=useState(0)
  const options=useAnnualResult<EcologyOptions>('/api/ecology/options',0,dataVersion+scopeRetry)
  const region=options?.value?.regions.find(region=>region.id===scope)
  const scopedStations=useMemo(()=>{
    const bounds=bbox.split(',').map(Number)
    return sourceData.stations.filter(station=>{
    if(scope==='basin')return true
    if(scope==='stations')return stationIds.split(',').includes(station.id)
    if(scope==='bbox')return bounds.length===4 && bounds.every(Number.isFinite) && station.lon>=bounds[0] && station.lon<=bounds[2] && station.lat>=bounds[1] && station.lat<=bounds[3]
    if(scope.startsWith('station:'))return station.id===scope.slice(8)
    if(scope.startsWith('zone:'))return station.zone===scope.slice(5)
    return region?.stationIds?.includes(station.id) ?? false
    })
  },[sourceData.stations,scope,bbox,region,stationIds])
  const data=useMemo(()=>({...sourceData,stations:scopedStations,ndvi:sourceData.ndvi.map(row=>{
    const values=scopedStations.flatMap(station=>{const value=sourceData.ndviHistory?.[station.id]?.find(point=>point.year===row.year)?.value;return typeof value==='number' && Number.isFinite(value)?[value]:[]})
    return {...row,value:values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null}
  })}),[sourceData,scopedStations])
  useEffect(()=>{if(selected && options?.value && !data.stations.some(station=>station.id===selected.id))onSelect(null)},[scope,bbox,region,stationIds,options])
  const years=[...new Set([...data.ndvi,...data.climate].map(row=>row.year))].sort((a,b)=>a-b),activeYear=year
  const {level}=board
  const [reportRetry,setReportRetry]=useState(0),[currentRetry,setCurrentRetry]=useState(0),[previousRetry,setPreviousRetry]=useState(0)
  const current=useAnnualResult<AnnualLayer>('/api/monitoring/annual?metric=ndvi&year='+activeYear,activeYear,currentRetry)
  const comparisonYear=compareYear?Number(compareYear):Math.max(studyWindow.from,activeYear-1)
  const previous=useAnnualResult<AnnualLayer>(!inStudyYear(comparisonYear) || comparisonYear===activeYear?null:'/api/monitoring/annual?metric=ndvi&year='+comparisonYear,activeYear,previousRetry)
  const query=new URLSearchParams({scope,scenario:'baseline',year:String(activeYear)})
  if(compareYear)query.set('compareYear',compareYear)
  if(scope==='bbox' || scope==='stations' && bbox)query.set('bbox',bbox)
  if(scope==='stations'){query.set('stationIds',stationIds);if(regionId)query.set('region',regionId)}
  const needsBounds=scope==='bbox' && !bbox.trim()
  const stationCount=needsBounds || !options?.value?null:scopedStations.length
  useLayoutEffect(()=>{
    onStationCount(stationCount)
    return ()=>onStationCount(null)
  },[onStationCount,stationCount])
  const assessment=useAnnualResult<AssessmentReport>(needsBounds?null:'/api/ecology/assess?'+query,activeYear,reportRetry+dataVersion)

  const report=assessment?.value ?? null
  const assessmentStatus=report?'年度评估已取得':needsBounds?'当前范围为自定义坐标，请切换为全流域或站点':assessment?'年度评估读取失败':'年度评估加载中…'
  const [chartsReady,setChartsReady]=useState(false)
  const [full,setFull]=useState(false),[notice,setNotice]=useState('')
  const ndviMode=board.ndvi ?? 'station'
  const setNdviMode=(ndvi:NonNullable<DashboardView['ndvi']>)=>onBoard({...board,ndvi})
  const [review,setReview]=useState(false),[reviewFilter,setReviewFilter]=useState('all')
  const [profile,setProfile]=useState<'radar'|'cover'|'drivers'>('radar'),[distribution,setDistribution]=useState<'risk'|'eei'>('risk'),[rankMode,setRankMode]=useState<'table'|'chart'>('table')
  const root=useRef<HTMLElement>(null)
  useEffect(()=>{const changed=()=>setFull(Boolean(document.fullscreenElement));document.addEventListener('fullscreenchange',changed);return ()=>document.removeEventListener('fullscreenchange',changed)},[])
  useEffect(()=>{
    const id=window.setTimeout(()=>setChartsReady(true),current?.value || report?0:1200)
    return ()=>window.clearTimeout(id)
  },[current,report])
  const summary=useMemo(()=>summarizeStations(data.stations,current?.value?.values ?? {}),[data.stations,current])
  const change=pairedChange(data.stations,current?.value?.values ?? {},previous?.value?.values ?? {})
  const ranked=useMemo(()=>rankStationRisk(data.stations,report),[data.stations,report]),visible=ranked.filter(row=>level==='全部' || row.level===level)
  const selectedRisk=ranked.find(row=>row.station.id===selected?.id)
  const reviewRows=report?visible.flatMap(row=>{
    const issues=Array.from(new Set(report.quality.anomalies.filter(item=>item.stationId===row.station.id).map(item=>item.name)))
    const delta=typeof current?.value?.values[row.station.id]==='number' && typeof previous?.value?.values[row.station.id]==='number'?current.value.values[row.station.id]!-previous.value.values[row.station.id]!:null
    const reasons=[...(delta!==null && delta<0?['NDVI 较对照下降 '+fmt(delta,3)]:[]),...(row.level==='高'?['高敏感性']:[]),...(row.score===null?['缺少评估输入']:[]),
      ...(current?.value && current.value.values[row.station.id]==null?['NDVI 缺测']:[]),...issues.map(name=>name+'待复核')]
    const included=reviewFilter==='all' || reviewFilter==='high' && row.level==='高' || reviewFilter==='change' && delta!==null && delta<0 || reviewFilter==='gap' && (row.score===null || current?.value?.values[row.station.id]==null)
    return reasons.length && included?[{...row,reasons}]:[]
  }):[]
  const charts=useMemo(()=>dashboardCharts(data,report,selected,activeYear,level,current?.value?.values ?? {},theme),[data,report,selected,activeYear,level,current,theme])
  function pickYear(value:number) {
    onYear(value)
    if(value===Number(compareYear))onCompareYear('')
    onRun('')
  }
  const setLevel=(value:string)=>onBoard({...board,level:value})
  function choose(station:Station) {if(board.remote)onBoard({...board,remote:undefined});onSelect(station)}
  function chooseName(name:string) {const station=data.stations.find(row=>row.name===name);if(station)choose(station)}
  function chooseScope(value:string) {
    onScope(value);onRun('')
    const station=value.startsWith('station:')?sourceData.stations.find(row=>row.id===value.slice(8)):null
    if(board.remote)onBoard({...board,remote:undefined})
    onSelect(station ?? null)
  }
  function chooseZone(zone:string) {chooseScope('zone:'+zone)}
  async function fullscreen() {try {if(document.fullscreenElement)await document.exitFullscreen();else await root.current?.requestFullscreen()}catch {setNotice('当前窗口不支持全屏，可使用浏览器全屏查看。')}}
  return <section ref={root} className="eco-dashboard" aria-label="态势图表大屏">
    <header className="board-heading board-scope-controls">
      <label>分析范围<select aria-label="大屏分析范围" value={scope} onChange={event=>chooseScope(event.target.value)}>
        <option value="basin">全流域研究站 · {sourceData.stations.length} 站</option>{scope==='stations' && <option value="stations">已选监测站点集合</option>}
        <optgroup label={'项目研究站 · '+sourceData.stations.length+' 站'}>{sourceData.stations.map(station=><option value={'station:'+station.id} key={station.id}>{station.name} · {station.zone}</option>)}</optgroup>
        <optgroup label="项目分区">{options?.value?.regions.filter(region=>region.kind==='section' || region.kind==='zone').map(region=><option value={region.id} key={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
        <optgroup label="水文子流域">{options?.value?.regions.filter(region=>region.kind==='subbasin').map(region=><option value={region.id} key={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
      </select></label>
      <label>对照年份<select aria-label="大屏对照年份" value={compareYear} onChange={event=>{onCompareYear(event.target.value);onRun('')}}><option value="">上年 NDVI</option>{years.filter(value=>value!==activeYear).map(value=><option key={value}>{value}</option>)}</select></label>
      <span>{report?report.scope.name+' · '+report.summary.count+'/'+data.stations.length+' 有效站 · '+report.summary.sampledBasins+'/'+report.summary.totalBasins+' 有站子流域':assessmentStatus}</span>
      {report?.comparison && <span>共同有效 {report.comparison.count} 站 · EEI Δ {fmt(report.comparison.delta?.eei)} 分</span>}
      <div className="board-actions"><label>年份<select value={activeYear} onChange={event=>pickYear(Number(event.target.value))}>{!years.includes(activeYear) && <option value={activeYear}>{activeYear} · 无档案</option>}{years.slice().reverse().map(value=><option key={value}>{value}</option>)}</select></label>{report && <><button type="button" onClick={()=>downloadText('金沙江-本次评估.csv',assessmentCsv(report),'text/csv;charset=UTF-8')}><Download size={14}/>导出 CSV</button><button type="button" className="board-primary" onClick={()=>void saveRun(assessmentEvidence(report,window.location.href)).then(()=>{onRun(report.run.sha256);setNotice('本次评估已保存到成果归档')}).catch(error=>setNotice(error.message))}><Save size={14}/>保存成果</button></>}<button type="button" onClick={()=>void fullscreen()}><Expand size={14}/>{full?'退出全屏':'全屏'}</button></div>
    </header>
    {expectedRun && report && expectedRun!==report.run.sha256 && <p role="alert">分享运行与当前资料版本有差异，请导入原证据核对。</p>}
    <div className="board-context"><span className="board-selection-label">{selected?<><b>{selected.name}</b><span>· 站点画像与排行已联动</span><button type="button" aria-label="清除大屏站点选择" onClick={()=>onSelect(null)}><X size={13}/></button></>:<><b>{region?.name ?? '全流域研究站点'}</b><span>· 点选柱体或右侧排行联动站点画像</span></>}</span><details className="board-methods"><summary>数据与计算口径</summary><div><p>EEI 与风险为同年基准经验模型；均值是站点等权统计。NDVI 年际变化仅使用共同有效站点。固定地形、覆盖背景不随年份变化。</p><p>雷达图各维度为原模型的 0–1 指数，低干扰 = 1−干扰指数；这些代理指标用于相对核查，不代表实测物种、固碳量或灾害概率。</p>{live.status?.sources.map(source=><button type="button" key={source.id} onClick={onManage}><Database size={13}/>{source.label} · {freshnessNames[source.state]}</button>)}<button type="button" onClick={onManage}>打开数据来源与对照 <ArrowRight size={13}/></button></div></details></div>
    {(live.error || notice) && <div className="dashboard-notice" role="alert">{live.error || notice}<button type="button" onClick={()=>{live.refresh();setNotice('')}}><RefreshCw size={14}/>重试读取</button></div>}
    <div className="board-layout">
      <div className={'board-main'+(ndviMode==='history'?' board-main-history':'')}>
        <div className="board-kpis" aria-label="计算指标摘要" aria-live="polite">
          <article><span>生态综合指数 EEI</span><strong>{fmt(report?.summary.means?.eei)}<small>经验分</small></strong><p>{report?'站点等权，'+report.summary.count+' 站，覆盖 '+report.summary.sampledBasins+'/'+report.summary.totalBasins+' 子流域':assessment?<button type="button" onClick={()=>setReportRetry(n=>n+1)}>评估读取失败 · 重试</button>:'读取年度评估中'}</p></article>
          <article><span>年度植被指数 NDVI</span><strong>{fmt(summary.mean,3)}</strong><p>{current?.value?summary.valid.length+' 个有效研究站点':current?<button type="button" onClick={()=>setCurrentRetry(n=>n+1)}>本年 NDVI 读取失败 · 重试</button>:'读取本年 NDVI 中'}</p></article>
          <article><span>NDVI 较{comparisonYear}年变化</span><strong className={change.delta!==null && change.delta<0?'is-negative':''}>{change.delta!==null && change.delta>0?'+':''}{fmt(change.delta,3)}</strong><p>{previous?.value?current?.value?'两期共同有效 '+change.count+' 站':current?'等待本年 NDVI 重试':'读取本年 NDVI 中':previous?<button type="button" onClick={()=>setPreviousRetry(n=>n+1)}>上年 NDVI 读取失败 · 重试</button>:'读取上年 NDVI 中'}</p></article>
          <article><span>优先复核 · 高敏感性</span><strong className="risk-high">{report?ranked.filter(row=>row.level==='高').length:'—'}<small>站</small></strong><p>{report?'风险敏感性 ≥58 分':assessment?<button type="button" onClick={()=>setReportRetry(n=>n+1)}>风险读取失败 · 重试</button>:'读取年度评估中'}</p></article>
        </div>
        <>
          <section className={'board-panel board-vegetation'+(ndviMode==='history'?' board-history':'')}>
            <header><h3><Leaf size={15}/>植被指数 NDVI</h3><div role="group" aria-label="植被图表视图">
              {([['station','本期分布'],['history','历年热图'],['annual','年度趋势']] as const).map(([id,label])=>
                <button type="button" key={id} aria-pressed={ndviMode===id} onClick={()=>setNdviMode(id)}>{label}</button>)}
            </div></header>
            {ndviMode==='history' ? <>
              {data.ndviHistory?<NdviHistory stations={data.stations} years={data.ndvi.map(row=>row.year)} history={data.ndviHistory}
                stationId={selected?.id} year={activeYear} onPick={(station,value)=>{choose(station);pickYear(value)}}/>:<p>当前服务版本缺少站点年度档案。</p>}
              {selected && <footer className="board-history-selection"><span>{selected.name} · {activeYear} 年 · NDVI {fmt(data.ndviHistory?.[selected.id]?.find(point=>point.year===activeYear)?.value,3)}</span>
                <button type="button" onClick={()=>onAssess(selected.id,activeYear)}>查看评估依据 <ArrowRight size={12}/></button></footer>}
            </>:<>
              <ChartData ready={chartsReady} chart={{option:ndviMode==='station'?charts.stationNdvi:charts.ndvi,label:ndviMode==='station'?activeYear+' 年各站 NDVI':'年度 NDVI',onPick:ndviMode==='station'?chooseName:undefined,onAxisPick:ndviMode==='annual'?index=>pickYear(data.ndvi[index].year):undefined}}
                columns={[ndviMode==='station'?'站点':'年份','NDVI（无量纲）']} rows={ndviMode==='station'?data.stations.map(station=>[<button type="button" onClick={()=>choose(station)}>{station.name}</button>,fmt(current?.value?.values[station.id],3)]):data.ndvi.map(row=>[<button type="button" onClick={()=>pickYear(row.year)}>{row.year}</button>,fmt(row.value,3)])}/>
              <p>{ndviMode==='station'?'MODIS · 点击柱体联动画像与排行':'站点均值 · 两期增减使用共同有效站'} · 无量纲</p>
            </>}
          </section>
          <section className="board-panel board-zones"><header><h3><ChartNoAxesCombined size={15}/>分区生态综合指数</h3><select aria-label="选择项目分区" value={scope.startsWith('zone:')?scope.slice(5):''} onChange={event=>event.target.value?chooseZone(event.target.value):chooseScope('basin')}><option value="">{scope.startsWith('zone:')?'全部分区':'选择分区'}</option>{[...new Set(sourceData.stations.map(row=>row.zone))].map(zone=><option key={zone}>{zone}</option>)}</select></header><ChartData ready={chartsReady} chart={{option:charts.zone,label:'分区生态综合指数',onPick:chooseZone}} columns={['分区','EEI（经验分）','有效站数']} rows={charts.zones.map(row=>[<button type="button" onClick={()=>chooseZone(row.zone)}>{row.zone}</button>,fmt(row.value),row.count])}/><p>同年模型均值 · EEI 无固定上限 · 点选分析整个分区</p></section>
          <section className="board-panel board-climate"><header><h3><ChartNoAxesCombined size={15}/>年度气候演变</h3><span>点击年份切换</span></header><ChartData ready={chartsReady} chart={{option:charts.climate,label:'年度气候演变 · 流域面平均',onAxisPick:index=>pickYear(data.climate[index].year)}}
            columns={['年份','降水（mm）','气温（°C）']} rows={data.climate.map(row=>[<button type="button" onClick={()=>pickYear(row.year)}>{row.year}</button>,fmt(row.precip),fmt(row.temp)])}/><p>NASA POWER · 流域面平均，非站点均值</p></section>
          <section className="board-panel board-profile"><header><h3><FileCheck2 size={15}/>{selected?.name ?? '站点均值'} · 生态画像</h3></header><div className="board-profile-tabs" role="group" aria-label="生态画像图表"><button type="button" aria-pressed={profile==='radar'} onClick={()=>setProfile('radar')}>功能雷达</button><button type="button" aria-pressed={profile==='cover'} onClick={()=>setProfile('cover')}>覆盖组成</button><button type="button" aria-pressed={profile==='drivers'} onClick={()=>setProfile('drivers')}>风险分量</button></div><ChartData ready={chartsReady} chart={{option:profile==='radar'?charts.radar:profile==='cover'?charts.land:charts.drivers,label:(selected?.name ?? '站点均值')+' · '+({radar:'功能雷达',cover:'覆盖组成',drivers:'风险分量'}[profile])}}
            columns={profile==='radar'?['维度',...(charts.radarSeries.length?charts.radarSeries.map(series=>series.name):['指数（0–1）'])]:['指标',profile==='cover'?'占比（%）':'经验分']}
            rows={profile==='radar'?radarDimensions.map((item,index)=>[item.name,...(charts.radarSeries.length?charts.radarSeries.map(series=>fmt(series.value[index],3)):['—'])]):profile==='cover'?charts.cover.map(row=>[row.name,fmt(row.value*100)]):charts.driverValues.map(row=>[row.name,fmt(row.value)])}/><p>{profile!=='cover' && (!report?assessmentStatus+'。 ':selected && selectedRisk?.score==null?'本站在该年度暂无有效评估资料。 ':'')}{profile==='radar'?'六维原始指数 0–1；低干扰 = 1−干扰。代理值不是实测生态功能。':profile==='cover'?'固定背景 · 土地覆盖站点均值或选中站点组成，非流域面积占比':'同年基准的经验敏感性分量；高值用于安排复核，非事件概率'}</p></section>
        </>
      </div>
      <aside className="board-side">
        <section className="board-panel board-distribution"><header><h3><ShieldAlert size={15}/>{distribution==='risk'?'风险等级分布':'EEI 筛查分组'}</h3><div role="group" aria-label="等级分布图表"><button type="button" aria-pressed={distribution==='risk'} onClick={()=>setDistribution('risk')}>风险</button><button type="button" aria-pressed={distribution==='eei'} onClick={()=>setDistribution('eei')}>EEI</button></div></header><ChartData ready={chartsReady} chart={{option:distribution==='risk'?charts.risk:charts.eeiPie,label:distribution==='risk'?'风险等级分布':'EEI 筛查分组',onPick:name=>{if(distribution==='risk' && Object.hasOwn(riskPalette,name))setLevel(level===name?'全部':name)}}}
            columns={['等级','站数']} rows={distribution==='risk'?charts.distribution.map(row=>[<button type="button" aria-pressed={level===row.name} onClick={()=>setLevel(level===row.name?'全部':row.name)}>{row.name}</button>,report?row.value:'—']):['A','B','C','D'].map(name=>[name,report?.summary.grades[name] ?? '—'])}/><p>{distribution==='risk'?'高 ≥58 · 中 45–58（不含58）· 低 <45；缺测独列':'A/B/C/D 是项目经验分组，不宣称符合国家行政区生态质量标准'}</p></section>
        <section className="board-panel board-risk">
          <header><h3><ShieldAlert size={15}/>{review?'站点复核队列':'逐站风险排行'}</h3><div>
            <button type="button" aria-pressed={review} onClick={()=>setReview(!review)}>{review?'返回排行':'复核队列'}</button>
            {!review && <button type="button" onClick={()=>setRankMode(rankMode==='table'?'chart':'table')}>{rankMode==='table'?'条形图':'完整表格'}</button>}
          </div></header>
          {review && <label className="board-review-filter">复核原因<select aria-label="复核原因" value={reviewFilter} onChange={event=>setReviewFilter(event.target.value)}><option value="all">全部复核原因</option><option value="high">高敏感性</option><option value="change">NDVI 较对照下降</option><option value="gap">资料缺口</option></select></label>}
          <div className="risk-level-filter" role="group" aria-label="风险等级筛选">{dashboardLevels.map(value=><button type="button" key={value} disabled={!report} aria-pressed={level===value} onClick={()=>setLevel(value)}>{value}<b>{report?(value==='全部'?ranked.length:ranked.filter(row=>row.level===value).length):'—'}</b></button>)}</div>
          {!report?<p role="status" className="board-assessment-status">{assessmentStatus}{assessment && <button type="button" onClick={()=>setReportRetry(n=>n+1)}>重试年度评估</button>}</p>:review?<div className="board-risk-table"><table aria-label="复核队列"><thead><tr><th>站点</th><th>复核原因</th><th>依据</th></tr></thead><tbody>{reviewRows.map(row=>
            <tr key={row.station.id} aria-selected={selected?.id===row.station.id}>
              <td><button type="button" onClick={()=>choose(row.station)}>{row.station.name}</button></td><td>{row.reasons.join('、')}</td>
              <td><button type="button" onClick={()=>onAssess(row.station.id,activeYear)} aria-label={'复核'+row.station.name}>打开</button></td>
            </tr>)}</tbody></table>{!reviewRows.length && <p>{report?'当前筛选没有待复核站。':assessment?'本年评估未能读取。':'正在计算本站资料完整性…'}</p>}</div>
          :rankMode==='chart'?<ChartData ready={chartsReady} chart={{option:charts.riskBars,label:"当前筛选风险最高的八站",onPick:chooseName}} columns={["站点","敏感性（经验分）","等级"]} rows={charts.top.map(row=>[<button type="button" onClick={()=>choose(row.station)}>{row.station.name}</button>,fmt(row.score),row.level])}/>:<div className="board-risk-table"><table><thead><tr><th>排名 / 站点</th><th>敏感性（分）</th><th>等级</th></tr></thead><tbody>{visible.map((row,index)=><tr key={row.station.id} aria-selected={selected?.id===row.station.id}><td><button type="button" onClick={()=>choose(row.station)}><span>{index+1}</span>{row.station.name}</button></td><td>{fmt(row.score)}</td><td style={{color:riskPalette[row.level]}}>{row.level}</td></tr>)}</tbody></table>{!visible.length && <p>当前等级没有站点。</p>}</div>}
          <p className="board-filter-note">等级筛选作用于地图站点与名单，范围统计使用全部范围内站点。</p><footer><span>{review?'待复核 '+reviewRows.length+' 站':'按经验分降序'} · {activeYear} 年</span><button type="button" disabled={!selected} onClick={()=>onAssess(selected?.id ?? null,activeYear)}>本站依据 <ArrowRight size={12}/></button></footer>
        </section>
      </aside>
    </div>
  </section>
}
