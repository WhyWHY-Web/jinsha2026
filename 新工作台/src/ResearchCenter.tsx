import {ForestSources,SavedForest} from './ForestArchive'
import {inStudyYear,windowLabel} from '../server/study-window.ts'
import { lazy,Suspense,useEffect,useRef,useState,type ReactNode } from 'react'
import { BrainCircuit,ChevronDown,Database,Download,FileCheck2,FolderOpen,History,Layers3,RefreshCw,Satellite,SlidersHorizontal,Upload } from 'lucide-react'
import type { LearningPrediction } from './learning'
import type { RemoteResult } from '../server/remote-types'
import type { AssessmentReport } from './ecology-types'
import type { Dashboard,MapConfig, Scene } from './data'
import type { AgentAction } from './ecology-types'
import type { LiveStatus,ObservationSnapshot } from '../server/live-types'
import { dateTime,freshnessNames,isPublishedSnapshot,useReadRetry } from './live-state'
import { assessmentComparisonCsv,assessmentComparisonNote,assessmentComparisonValues,assessmentCsv,assessmentMeans,assessmentRows,downloadText } from './assessment-export'
import { ClimateInputEvidence } from './ClimateInputEvidence'
import { AssessmentCoverage } from './AssessmentCoverage'
import { DataFreshnessNotice } from './DataFreshnessNotice'
import { version as productVersion } from '../package.json'
import { AssessmentPairChart } from './AssessmentVisual'
import { assessmentEvidence,assessmentEvidenceUrl,inSavedWindow,recoveryEvidence,removeRun,rseiEvidenceUrl,savedRuns,saveRun,verifySaved,type SavedRun } from './saved-runs'
import { forecastUsable } from '../server/forecast-model'
import { downloadForecastCsv,forecastNumber,forecastRows } from './forecast-export'
import './data-management.css'
import {InspectionQueue} from './InspectionQueue'
import {reviewCsv} from './station-comparison'
import './task-desk.css'
import './handoff.css'
const ConnectionWorkspace=lazy(()=>import('./ConnectionWorkspace').then(module=>({default:module.ConnectionWorkspace})))
const FieldDataPanel=lazy(()=>import('./FieldDataPanel').then(module=>({default:module.FieldDataPanel})))
const AlgorithmCenter=lazy(()=>import('./AlgorithmCenter').then(module=>({default:module.AlgorithmCenter})))
const ReferenceValidationPanel=lazy(()=>import('./ReferenceValidationPanel').then(module=>({default:module.ReferenceValidationPanel})))
const ClimateReconciliationPanel=lazy(()=>import('./ClimateReconciliationPanel').then(module=>({default:module.ClimateReconciliationPanel})))

const fmt=(value:number|null|undefined,digits=4)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const managementTabs=[{id:'sources',name:'来源与更新',description:'确认每份资料来自哪里、覆盖何时，以及是否需要更新。',icon:Database},{id:'algorithms',name:'算法与模型',description:'查看数据—模型—应用架构，运行机器学习 / 深度学习研究回测，核对模型接入状态。',icon:BrainCircuit},{id:'observations',name:'气象观测',description:'逐站核对 NOAA 气温、降水与各自的观测日期。',icon:Layers3},{id:'remote',name:'遥感处理',description:'选择小范围区域，计算真实 Sentinel-2 NDVI 并查看覆盖率。',icon:Satellite},{id:'field',name:'现场资料',description:'手动添加或批量导入真实传感器、无人机及其他来源资料。',icon:Upload},{id:'methods',name:'方法与专题',description:'读懂模型定义、适用范围，并查阅历史研究专题。',icon:FileCheck2},{id:'history',name:'采集记录',description:'检查资料更新的执行结果和失败原因。',icon:History}] as const
const observationFreshness=(date:string|undefined)=>{
  if(!date)return '缺测'
  const age=Date.now()-Date.parse(date)
  return !Number.isFinite(age) || age< -86_400_000?'时间待核查':age<72*3_600_000?'近三日有资料':'源端延迟'
}
function useSnapshotCheck(run:SavedRun|undefined){
  const [check,setCheck]=useState<{run:SavedRun;valid:boolean}>()
  useEffect(()=>{
    if(!run)return
    let active=true
    verifySaved(run).catch(()=>false).then(valid=>{if(active)setCheck({run,valid})})
    return ()=>{active=false}
  },[run])
  return check?.run===run?check?.valid:undefined
}

export function ResearchCenter({mode,status,error,report,map,mapView,mapControls,onNavigate,onRefresh,onRetryStatus,onCorrection,selectedTab,onTab,data,onRemote,onBacktest,onAssessment,onBacktestPreview,onTestSelect,selectedStation,researchScope,savedId,assessmentError,onRetry}: {
  researchScope:string;savedId:string;assessmentError:string;onRetry:()=>void
  onBacktestPreview:(rows:LearningPrediction[])=>void;onTestSelect:(id:string)=>void;selectedStation:string|null;
  onAssessment:(task?:'current'|'change')=>void;onRemote:(id:string,result:RemoteResult)=>void;onBacktest:(station:string,year:number)=>void;
  mode:'methods'|'results';status:LiveStatus|null;error:string;report:AssessmentReport|null;
  map?:MapConfig;mapView?:ReactNode;mapControls?:ReactNode;
  onNavigate:(scene:Scene)=>void;onRefresh:()=>Promise<void>;onRetryStatus:()=>void;onCorrection?:()=>void
  selectedTab?:AgentAction['tab'];onTab?:(tab:AgentAction['tab'])=>void;data?:Dashboard|null
}) {
  const [managementTab,setTab]=useState<(typeof managementTabs)[number]['id']>(()=>managementTabs.find(tab=>tab.id===selectedTab)?.id ?? 'sources')
  const modelToggle=useRef<HTMLButtonElement>(null)
  const [modelOpen,setModelOpen]=useState(false)
  const [pinned,setPinned]=useState(false)
  // A collapsed phone panel should not initialize WebGL or request terrain.
  const [collapsedLayout,setCollapsedLayout]=useState(()=>matchMedia('(max-width:800px)').matches)
  useEffect(()=>{
    const small=matchMedia('(max-width:800px)')
    const sync=()=>setCollapsedLayout(small.matches)
    small.addEventListener('change',sync)
    sync()
    return ()=>small.removeEventListener('change',sync)
  },[])
  const spatial=mode==='methods' && (managementTab==='remote'||managementTab==='algorithms')
  const withModel=spatial||pinned||collapsedLayout
  const [fromQueue,selectFromQueue]=useState<{id:string;year:number}|null>(null)
  function revealModel() {
    const toggle=modelToggle.current
    if(!toggle?.offsetWidth)return
    setModelOpen(true)
    toggle.focus({preventScroll:true})
    toggle.scrollIntoView({block:'start'})
  }
  function setManagementTab(tab:(typeof managementTabs)[number]['id']) {setTab(tab);onTab?.(tab);const url=new URL(window.location.href);url.searchParams.set('dataTab',tab);window.history.replaceState(null,'',url)}
  useEffect(()=>{const tab=managementTabs.find(tab=>tab.id===selectedTab);if(tab)setTab(tab.id)},[selectedTab])
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[runs,setRuns]=useState<SavedRun[]>([])
  const [selectedId,setSelectedId]=useState(savedId),[observations,setObservations]=useState<ObservationSnapshot|null>(null)
  const snapshot=isPublishedSnapshot(status)
  const modeLabel=snapshot?'发布快照':status?'本机服务':error?'暂不可用':'读取中'
  const [observationError,setObservationError]=useState('')
  const [observationsBusy,setObservationsBusy]=useState(true)
  const [observationRetry,retryObservations]=useReadRetry(managementTab==='observations' && !!observationError)
  const [sourceId,setSourceId]=useState('')
  const [historySource,setHistorySource]=useState('')
  const [auditOrigin]=useState(()=>{
    const query=new URLSearchParams(window.location.search),year=Number(query.get('year'))
    return query.get('climateAudit')==='1'&&inStudyYear(year)&&query.get('station')?
      {year,id:query.get('station')!}:null
  })
  const [climateAudit,setClimateAudit]=useState(!!auditOrigin)
  const source=status?.sources.find(row=>row.id===sourceId) ?? status?.sources[0]
  const history=status?.history.filter(entry=>!historySource || entry.source===historySource) ?? []
  const [loadingRuns,setLoadingRuns]=useState(mode==='results')
  const [search,setSearch]=useState(''),[kind,setKind]=useState(''),[savedYear,setSavedYear]=useState(''),[savedDate,setSavedDate]=useState('')
  const [compareId,setCompareId]=useState('')
  function clearFilters() {setSearch('');setKind('');setSavedYear('');setSavedDate('')}
  const detail=useRef<HTMLDivElement>(null)
  const runYear=(run:SavedRun)=>run.kind==='assessment'?String(run.report.year ?? '台账基准')
    :run.kind==='recovery'?run.packet.info.event.start.slice(0,4):run.kind==='rsei'?String(run.pair.endYear):run.snapshot.validFrom.slice(0,4)
  const keyword=search.trim().toLowerCase()
  const visibleRuns=runs.filter(run=>(!kind || run.kind===kind) && (!savedYear || runYear(run)===savedYear)
    && (!savedDate || new Date(run.savedAt).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})===savedDate)
    && ((run.title+' '+run.id).toLowerCase().includes(keyword)
      || (run.kind==='assessment' && run.report.stations?.some(row=>(row.name+' '+row.id).toLowerCase().includes(keyword)))
      || (run.kind==='forecast' && run.snapshot.stations.some(row=>(row.name+' '+row.id).toLowerCase().includes(keyword)))))
  const selected=selectedId==='preview'?undefined:visibleRuns.find(run=>run.id===selectedId) ?? visibleRuns[0]
  const verified=useSnapshotCheck(mode==='results'?selected:undefined)
  const savedAssessment=selected?.kind==='assessment' ? selected.report : null
  const savedMeans=savedAssessment ? assessmentMeans(savedAssessment) : null
  const comparisonRuns=runs.filter(run=>run.kind==='assessment' && run.id!==selected?.id)
  const against=comparisonRuns.find(run=>run.id===compareId)
  const againstVerified=useSnapshotCheck(against)
  useEffect(()=>{
    if(mode!=='results')return
    let active=true
    savedRuns().then(value=>{if(active)setRuns(value)}).catch(error=>{if(active)setMessage(String(error.message))})
      .finally(()=>{if(active)setLoadingRuns(false)})
    return ()=>{active=false}
  },[mode])
  const lastSuccess=status?.sources.find(source=>source.id==='ghcn')?.lastSuccessAt
  useEffect(()=>{
    if(mode!=='methods' || managementTab!=='observations')return
    const controller=new AbortController()
    setObservationsBusy(true)
    setObservationError('')
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
    fetch('/api/live/observations',{signal}).then(async response=>{
      if(!response.ok)throw new Error('近期观测暂不可读取')
      const value=await response.json()
      if(!controller.signal.aborted)setObservations(value.snapshot)
    }).catch(()=>{
      if(!controller.signal.aborted)setObservationError('近期观测暂不可读取')
    }).finally(()=>{if(!controller.signal.aborted)setObservationsBusy(false)})
    return ()=>controller.abort()
  },[mode,managementTab,lastSuccess,observationRetry])
  async function refresh() {
    if(snapshot){setMessage('这是公开快照，资料由站点发布时更新。');return}
    if(busy)return
    setBusy(true);setMessage('')
    try{await onRefresh();setMessage('已提交资料检查，可在采集记录查看进度。')}
    catch(error){setMessage(String((error as Error).message))}finally{setBusy(false)}
  }
  async function importRun(file?:File) {
    if(!file)return
    try {
      if(file.size>8_000_000)throw new Error('证据文件超过 8 MB')
      const decoded=JSON.parse(await file.text())
      const value:SavedRun=decoded?.info&&decoded?.digest?recoveryEvidence(decoded):decoded
      if(value?.schema==='jinsha-evidence-v1'&&!inSavedWindow(value))throw new Error('证据年份缺失或超出 '+windowLabel+' 年研究范围，未导入。')
      if(!Number.isFinite(Date.parse(value?.savedAt))||!await verifySaved(value))throw new Error('证据格式或 SHA-256 校验未通过')
      await saveRun(value);setRuns(await savedRuns());clearFilters();setSelectedId(value.id);setCompareId('');setMessage('证据完整性校验通过，已导入原始快照。')
    }catch(error){setMessage(String((error as Error).message))}
  }
  async function archive(){
    if(!report||busy)return
    setBusy(true)
    try{
      const run=assessmentEvidence(report,window.location.href)
      await saveRun(run)
      setRuns(await savedRuns())
      clearFilters();setSelectedId(run.id);setCompareId('')
      setMessage('已保存评估。校验通过后可下载证据包。')
    }catch(error){setMessage(String((error as Error).message))}
    finally{setBusy(false)}
  }
  async function pack(run:SavedRun){
    if(!verified||busy)return
    setBusy(true);setMessage('')
    try{
      const {downloadEvidencePackage}=await import('./evidence-package')
      await downloadEvidencePackage(run)
      setMessage('证据包已生成。解压后可导入 evidence.json 复核快照。')
    }catch(error){setMessage(String((error as Error).message))}
    finally{setBusy(false)}
  }
  async function deleteRun(id:string) {
    if(!window.confirm('移除这份本地副本？如需保留，请先下载完整证据。'))return
    try {await removeRun(id);setRuns(await savedRuns());setSelectedId('')}
    catch(error){setMessage(String((error as Error).message))}
  }
  async function pdf(run:SavedRun) {
    if(!detail.current || busy)return
    setBusy(true)
    try{
      const {exportPdf}=await import('./export-view')
      if(run.kind==='assessment')await exportPdf({element:detail.current,topic:'已保存生态评估',station:run.report.scope.name,year:run.report.year ?? '台账基准',metric:run.report.scenario.name,
        rows:assessmentRows(run.report),method:run.report.method+'；'+run.report.modelCard.eeiRange,source:'已保存输入快照；SHA-256 '+run.id,url:run.viewUrl,run:run.report})
      else if(run.kind==='forecast' && run.analysis) {
        const scope=run.selection.scopeName ?? run.selection.scope
        await exportPdf({element:detail.current,topic:'已保存气象预报',station:scope,year:run.analysis.day || '全部剩余时段',metric:'气象驱动',
          rows:forecastRows(run.snapshot,scope,run.analysis),method:run.analysis.windowNote,source:'Open-Meteo · SHA-256 '+run.id,url:run.viewUrl})
      }
      setMessage('原始成果 PDF 已导出')
    }catch(error){setMessage(String((error as Error).message))}finally{setBusy(false)}
  }
  const retry=<div className="research-notice" role="status">{assessmentError?
    <><p>{assessmentError}</p><button type="button" onClick={onRetry}>重新计算</button></>:'正在核对当前评估输入…'}</div>
  const modelSwitch=!spatial&&!collapsedLayout&&mapView&&<button type="button" aria-pressed={pinned} onClick={()=>setPinned(!pinned)}>
    <Layers3 size={16}/>{pinned?'收起地图':'查看地图'}</button>
  return <section className="research-workspace-shell handoff-workspace" data-model={withModel} aria-label={mode==='methods'?'数据管理':'成果中心'}>
    {mapView && withModel && <aside className="research-model-context" aria-label="当前三维模型上下文">
      <header><div><h2>当前三维模型</h2></div><span>{mode==='methods'?'资料与图层':'成果与证据'}</span></header>
      <button type="button" className="research-model-toggle" ref={modelToggle} aria-expanded={modelOpen} aria-controls="research-model-canvas" onClick={()=>setModelOpen(!modelOpen)}>
        <Layers3 size={18}/>{modelOpen?'收起':'展开'}三维模型<ChevronDown size={18}/>
      </button>
      <div id="research-model-canvas" className="research-model-canvas">{(!collapsedLayout||modelOpen)&&mapView}</div>
      {mapControls}
      <p>当前选区、研究站点和图层与其他工作区同步。点选模型中的站点后，可返回态势、监测或生态评估继续分析。</p>
    </aside>}
    <section className={'workspace-sheet'+(mode==='methods'?' data-management':' handoff-center')}>
    <header className="desk-title"><div><h2>{mode==='methods'?'数据来源与核查':'研究成果与证据包'}</h2>
      <p>{mode==='methods'?managementTab==='sources'?'逐站核对年度输入、独立资料与换源影响。':managementTabs.find(tab=>tab.id===managementTab)?.description:
        '供课题组复核的只读快照。先校验，再导出或按原条件复算。'}</p></div>
      {mode==='methods'?<div className="management-actions">{modelSwitch}
        <button type="button" onClick={()=>onCorrection?onCorrection():onNavigate('ecology')}><SlidersHorizontal size={16}/>区域修正与复核</button>
        {error?<button type="button" onClick={onRetryStatus}><RefreshCw size={16}/>重新核对状态</button>:
          !snapshot&&<button type="button" onClick={()=>void refresh()} disabled={busy||!status||status.collecting}><RefreshCw size={16}/>{status?.collecting?'后台采集中…':'检查资料更新'}</button>}
        {managementTab==='sources'&&<button type="button" className="desk-primary" disabled={!report?.quality.review?.year} onClick={()=>{
          if(report)downloadText('金沙江-逐站复核-'+report.run.id+'.csv',reviewCsv(report),'text/csv;charset=utf-8')
        }}><Download size={16}/>导出复核清单</button>}
      </div>:<div className="handoff-actions">{modelSwitch}
        <label className="button-label"><Upload size={16}/>导入证据 JSON<input aria-label="导入证据 JSON" type="file" accept="application/json,.json" onChange={event=>{void importRun(event.target.files?.[0]);event.target.value=''}}/></label>
        {selected&&<button type="button" className="desk-primary" disabled={busy||!verified} onClick={()=>void pack(selected)}><Download size={16}/>下载证据包</button>}
      </div>}
    </header>
    {message && <p className="research-notice" role="status">{message}</p>}
    {mode==='methods'?<>
      <nav className="management-tabs" aria-label="数据管理内容">{managementTabs.map(tab=><button key={tab.id} type="button" aria-pressed={managementTab===tab.id} onClick={()=>setManagementTab(tab.id)}><tab.icon size={17}/>{tab.name}{tab.id==='history' && <span>{status?.history.length ?? '—'}</span>}</button>)}</nav>
      {managementTab!=='sources'&&<DataFreshnessNotice status={status} version={productVersion} error={error ?? undefined} onRefresh={()=>void refresh()}/>}
      {managementTab==='remote' && <Suspense fallback={<p role="status">正在读取遥感处理工具…</p>}><ConnectionWorkspace onLocate={(id,result)=>{onRemote(id,result);revealModel()}} dashboard={data}/></Suspense>}
      {managementTab==='field' && <Suspense fallback={<p role="status">正在读取现场资料工具…</p>}><FieldDataPanel map={map} stations={data?.stations}/></Suspense>}
      {managementTab==='algorithms' && <Suspense fallback={<p role="status">正在加载算法与模型…</p>}><AlgorithmCenter data={data ?? null} researchScope={researchScope} eligible={report?.summary.eligibleStationIds} scopeName={report?.scope.name} onData={setManagementTab} onAssess={onAssessment} onLocate={(station,year)=>{onBacktest(station,year);revealModel()}} onPreview={onBacktestPreview} onTestSelect={onTestSelect} selectedStation={selectedStation}/></Suspense>}
      {managementTab==='sources' && <>
      <div className="source-mode-line"><strong className="summary-mode">{modeLabel}</strong>
        {error?'来源时效待核对':status?<span>已登记 {status.sources.length} 类来源 · {status.sources.filter(row=>['delayed','failed','invalid','missing'].includes(row.state)).length} 类有延迟或缺口</span>:null}
        <a href="#source-ledger" onClick={event=>{event.preventDefault();document.getElementById('source-ledger')?.scrollIntoView()}}>查看来源表</a>
      </div>
      {report?<InspectionQueue report={report} key={report.run.id} station={fromQueue?.id??selectedStation} onAssessment={onAssessment}
        onAudit={origin=>{selectFromQueue(origin);setClimateAudit(true);setManagementTab('methods')}}/>:retry}
      <DataFreshnessNotice status={status} version={productVersion} error={error ?? undefined} onRefresh={()=>void refresh()}/>
      <div id="source-ledger" className="management-section-title"><h3>现有资料来源</h3><span>连接状态与资料时效分别显示</span></div>
      {status && <div className="research-table source-matrix"><table aria-label="数据源状态矩阵">
        <thead><tr><th>数据源</th><th>状态</th><th>资料期次</th><th>最近尝试</th><th>最近成功</th><th>覆盖</th><th>下次检查</th></tr></thead>
        <tbody>{status.sources.map(row=><tr key={row.id}>
          <th scope="row"><button type="button" aria-pressed={row.id===source?.id} onClick={()=>setSourceId(row.id)}>{row.label}</button></th>
          <td>{freshnessNames[row.state]}</td><td>{row.observedAt ?? (row.validTo?dateTime(row.validTo):'—')}</td>
          <td>{dateTime(row.lastAttemptAt)}</td><td>{dateTime(row.lastSuccessAt)}</td>
          <td>{row.coverage?row.coverage.valid+'/'+row.coverage.total+' '+row.coverage.unit:'—'}</td>
          <td>{status.mode==='snapshot'?'随静态站点发布':dateTime(row.nextCheckAt)}</td>
        </tr>)}</tbody></table></div>}
      {source && <article className="sheet-card source-detail">
        <h3>{source.label} · {source.version}</h3><p>{source.detail}</p>
        {source.validTo && <p>预报有效期 {dateTime(source.validFrom)} 至 {dateTime(source.validTo)} · 抓取 {dateTime(source.retrievedAt)}</p>}
        <div className="research-actions"><a href={source.sourceUrl} target="_blank" rel="noreferrer">来源与说明</a>
          <button type="button" onClick={()=>{setHistorySource(source.id);setManagementTab(source.id==='sentinel2'?'remote':'history')}}>{source.id==='sentinel2'?'查看遥感任务':'查看此来源的采集记录'}</button></div>
      </article>}
      {!status && <p className="research-notice" role="status">{error?'来源状态暂不可用，恢复连接后可重新核对。':'正在读取资料来源与更新状态…'}</p>}
      <ForestSources/>
      <article className="sheet-card algorithm-entry"><div><h3><BrainCircuit size={20}/>机器学习 · 深度学习 · 生态过程</h3><p>查看多源资料如何进入模型，运行真实 NDVI 回测，核对每种算法的训练与接入状态。</p></div><button type="button" onClick={()=>setManagementTab('algorithms')}>进入算法与模型 →</button></article>
      <p className="research-notice">{snapshot?'本网站展示发布时的资料快照。刷新网页不会更新源数据。':'采集由本机 Node 服务执行，关闭网页后继续；退出工作台服务或关闭电脑后停止。需要全天更新时须部署常驻采集节点。'} 实际传感器、水位、水质实时站网：未接入。</p>
      </>}
      {managementTab==='observations' && <>
      <article className="sheet-card"><h3>近期观测 · NOAA 逐站逐变量</h3><p>观测站与二十个研究站为不同站网。无自动空间映射；不据邻站数据改写研究站输入。</p>
        <p>下表显示各变量自己的最新有效日期，各站日期可能不同；不能作为同期排名。采集失败时保留已有值。</p>
        {observationError && <p role="alert">{observationError}。{observations?'下方保留上次取得的观测。':''}<button type="button" onClick={retryObservations}>重试读取</button></p>}
        {observations?<div className="research-table"><table><thead><tr><th>NOAA 站号 / 名称</th><th>最近日均温</th><th>最近降水</th><th>站内最新日期</th><th>采集 / 质量</th></tr></thead><tbody>{observations.stations.map(station=><tr key={station.id}>
          <td>{station.id}<small>{station.name} · {fmt(station.elevation)} m</small></td>
          {(['TAVG','PRCP'] as const).map(element=>{
            const reading=station.latest[element]
            const target=new URLSearchParams({scene:'overview',monitorNetwork:'noaa',monitorStation:'noaa:'+station.id,monitorElement:element,monitorTab:'coverage'})
            return <td key={element}>{reading?<a href={'?'+target} aria-label={station.name+' '+reading.date+' '+(element==='PRCP'?'日降水':'日均温')}>
              {fmt(reading.value)} {reading.unit}</a>:'缺测'}<small>{reading?.date ?? '—'} · {observationFreshness(reading?.date)}</small></td>
          })}<td>{station.observedAt ?? '缺测'}<small>站内所有变量</small></td>
          <td>{station.error?'采集失败，保留旧值':'已获取资料'}<small>近期质量排除 {station.qualityRejected} 项</small><small>抓取 {dateTime(station.retrievedAt)}</small></td>
        </tr>)}</tbody></table></div>:!observationError && <p>{observationsBusy?'正在读取近期观测…':snapshot?'此版本暂无近期观测。':'尚无近期采集快照。后台首次获取后可在这里核对。'}</p>}
      </article>
      <button type="button" onClick={()=>onCorrection?onCorrection():onNavigate('ecology')}><SlidersHorizontal size={16}/>进入年度输入修正与影响预览</button><p className="management-footnote">当前修正工具支持项目站年度气温与降水；NOAA 日观测作为独立核查资料。</p>
      </>}
      {managementTab==='methods' && <>
      <article className="sheet-card"><h3>气候来源核查</h3><p>补充来源与解释，按记录查看核查历史。批注不自动改变采用值，已保存成果仍展示保存时依据。</p>
        <button type="button" aria-expanded={climateAudit} onClick={()=>setClimateAudit(!climateAudit)}>{climateAudit?'收起气候核查台账':'打开气候核查台账'}</button>
        {fromQueue?<button type="button" onClick={()=>setManagementTab('sources')}>返回复核清单</button>:
          auditOrigin&&<button type="button" onClick={()=>onNavigate('dashboard')}>返回历年变化</button>}
        {climateAudit && <Suspense fallback={<p role="status">正在读取核查台账…</p>}><ClimateReconciliationPanel origin={fromQueue??auditOrigin}/></Suspense>}
      </article>
      {report && <AssessmentCoverage report={report}/>}
      <Suspense fallback={<p role="status">正在准备参照验证工具…</p>}><ReferenceValidationPanel/></Suspense>
      <div className="method-columns"><article className="sheet-card"><h3>生态评估模型卡</h3>
        {report ? <><p><b>{report.modelCard.version}</b> · {report.modelCard.purpose}</p><p>{report.modelCard.eeiRange}</p><code className="formula">{report.modelCard.formula}</code>
          <p>{report.modelCard.gradeBasis}</p><dl>{Object.entries(report.modelCard.inputs).map(([key,value])=><div key={key}><dt>{{annual:'年度输入',fixed:'固定背景',validation:'校验与资料'}[key]}</dt><dd>{value}</dd></div>)}</dl>
          <p>{report.modelCard.domain}</p><p>{report.modelCard.validation}</p><p>{report.modelCard.standard}</p></>:<p>返回生态评估生成结果后查看完整方法卡。</p>}
      </article><article className="sheet-card"><h3>历史背景与解释资料</h3><p>年度气候与 NDVI 截至档案实际年份；RSEI 比较默认共同覆盖，无法覆盖的面积不参与改善结论。WorldCover 为 2021 年背景。</p>
        <p>CHIRPS v2 为已有降水档案，尚未接入 v3，不能将不同版本直接拼接为趋势。</p>
        <div className="research-module-links">{([['data','原始数据目录'],['water','生态水分 · 历史径流'],['engineering','工程影响资料'],['dispatch','公开调度事实'],['quality','水质报告'],['flood','历史洪水案例'],['emergency','白格历史案例'],['warning','研究核查优先级']] as [Scene,string][]).map(([scene,label])=><button key={scene} onClick={()=>onNavigate(scene)} type="button">{label}</button>)}</div>
      </article></div>
      {report && <details className="sheet-card"><summary>十八项指标的输入与解释</summary><div className="research-table"><table><thead><tr><th>指标 / 单位</th><th>输入变化类型</th><th>定义及限制</th></tr></thead><tbody>{report.metricDefinitions.map(metric=><tr key={metric.id}><td>{metric.name} · {metric.unit}</td><td>{metric.inputRole}</td><td>{metric.description}</td></tr>)}</tbody></table></div></details>}
      </>}
      {managementTab==='history' && <article className="sheet-card"><h3>采集时间轴{status?' · '+history.length+' 次':''}</h3>
        <label className="source-filter">按来源查看 <select value={historySource} onChange={event=>setHistorySource(event.target.value)}><option value="">全部来源</option>
          {status?.sources.filter(row=>row.id!=='sentinel2').map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
        <div className="collection-history">{history.map((entry,index)=><article key={entry.at+'-'+index} data-ok={entry.ok}><div>
          <b>{status?.sources.find(row=>row.id===entry.source)?.label ?? entry.source}</b><span>{entry.ok?'检查完成':'失败 / 部分失败'}</span><time>{dateTime(entry.at)}</time>
        </div><p>{entry.detail}</p></article>)}</div>
        {!status?<p>{error?'暂时无法核对采集记录。':'正在读取采集记录…'}</p>:!history.length && <p>当前来源暂无采集事件。</p>}
      </article>}
    </>:<div className="results-layout"><aside className="saved-run-list" aria-label="已保存成果">
      <button type="button" className="draft-selector" aria-pressed={!selected&&(!runs.length||selectedId==='preview')} onClick={()=>{setSelectedId('preview');setCompareId('')}}>
        <FileCheck2 size={18}/><span><b>当前评估预览</b><small>{report?.scope.name??'读取中'} · {report?.year??'台账基准'}</small></span>
      </button>
      <h3>已归档 · {runs.length}</h3>
      {!!runs.length&&<div className="result-filters">
        <input type="search" aria-label="检索保存成果" value={search} onChange={event=>setSearch(event.target.value)} placeholder="对象、站名或运行 ID"/>
        <label>任务<select aria-label="筛选成果任务" value={kind} onChange={event=>setKind(event.target.value)}><option value="">全部</option><option value="assessment">生态评估</option><option value="rsei">遥感 RSEI</option><option value="recovery">森林恢复</option><option value="forecast">气象预报</option></select></label>
        <label>年份<select aria-label="筛选成果年份" value={savedYear} onChange={event=>setSavedYear(event.target.value)}><option value="">全部</option>{[...new Set(runs.map(runYear))].sort().reverse().map(year=><option key={year}>{year}</option>)}</select></label>
        <label>保存日（北京）<input type="date" value={savedDate} onChange={event=>setSavedDate(event.target.value)}/></label>
      </div>}
      {visibleRuns.map(run=><button type="button" key={run.id} aria-pressed={selected?.id===run.id} onClick={()=>{setSelectedId(run.id);setCompareId('')}}><FolderOpen size={18}/><span><b>{run.title}</b>
        {run.kind==='assessment'&&run.report.scope?.id==='stations'&&!!run.report.stations?.length&&<small>
          {run.report.stations.slice(0,3).map(row=>row.name).join('、')}{run.report.stations.length>3?' 等 '+run.report.stations.length+' 站':''}
        </small>}
        <small>{dateTime(run.savedAt)}</small></span></button>)}
      {runs.length>0 && !visibleRuns.length && <div><p role="status">没有符合筛选条件的成果。</p><button type="button" onClick={clearFilters}>清除筛选条件</button></div>}
      {loadingRuns && <p role="status">正在读取保存的成果…</p>}
      {!loadingRuns && !runs.length && <p>这里保留已保存的结果。可从当前评估归档，或导入同事发来的 evidence.json。</p>}
      <p className="archive-note">{document.documentElement.dataset.jinshaMode==='public'?'仅保存在当前浏览器。':'保存在本机用户状态库。'}分享前请确认站点位置和修订记录允许披露。</p>
    </aside>
    {!selected&&!loadingRuns&&(!runs.length||selectedId==='preview')&&(report?<article className="sheet-card handoff-preview draft-preview">
      <span className="paper-label">当前评估预览 · 随条件更新</span>
      <h3>{report.scope.name} · {report.comparison?report.comparison.year+' → ':''}{report.year??'台账基准'} · {report.scenario.name}</h3>
      <p>{report.summary.count}/{report.summary.eligible} 站有效。{assessmentComparisonNote(report)}。{report.quality.review?.year?`有 ${report.quality.review.flagged} 站触发复核提示。`:''}</p>
      <div className="handoff-actions">
        <button className="desk-primary" type="button" disabled={busy||!report.summary.count} onClick={()=>void archive()}>保存当前评估</button>
        <button type="button" onClick={()=>onAssessment()}>调整分析条件</button>
        {!report.comparison&&<button type="button" onClick={()=>onAssessment('change')}>开始两期变化分析</button>}
      </div>
      <p>证据包包含快照 JSON、逐站 CSV、复核说明和文件校验清单。有共同站点时附两期对照明细。</p>
      {report.comparison?<AssessmentPairChart report={report}/>:<div className="research-table">
        <table aria-label="评估归档预览"><thead><tr><th>站点</th><th>EEI（分）</th><th>NDVI</th><th>年降水（mm）</th><th>年均温（°C）</th></tr></thead>
        <tbody>{report.stations.map(row=><tr key={row.id}><th scope="row">{row.name}</th><td>{fmt(row.metrics.eei)}</td><td>{fmt(row.ndvi)}</td>
          <td>{fmt(row.inputs.precip)}</td><td>{fmt(row.inputs.temp)}</td></tr>)}</tbody></table>
      </div>}
    </article>:retry)}
    {!selected&&!!runs.length&&selectedId!=='preview'&&<p>请调整左侧筛选条件，或查看当前评估预览。</p>}
    {selected && <div key={selected.id} ref={detail} className="sheet-card result-detail handoff-preview">
      <span className="paper-label">{{assessment:'生态评估快照',recovery:'森林恢复快照',forecast:'气象预报快照',rsei:'遥感 RSEI 快照'}[selected.kind]} · 只读 · {dateTime(selected.savedAt)}</span>
      <h3>{selected.title}</h3>
      <div className="paper-check">
        <strong role="status">{verified!==undefined?(verified?'完整性校验通过':'完整性校验失败，请重新导入完整证据。'):'正在校验此成果…'}</strong>
        <details><summary>SHA-256 · {selected.id.slice(0,12)}…</summary><code>{selected.id}</code></details>
      </div>
      {verified&&<>
      {selected.kind==='recovery'?<SavedForest run={selected}/>:selected.kind==='assessment'?<><p>{selected.report.summary.spatialSupport}。有效 {selected.report.summary.count}/{selected.report.summary.eligible} 站。{selected.report.modelCard.eeiRange}</p>
        <p>{assessmentComparisonNote(selected.report)}。{selected.report.comparison && selected.report.summary.means && `本期全部有效站 EEI ${fmt(selected.report.summary.means.eei)} 分。`}</p>
        <div className="saved-key-metrics">{selected.report.metricDefinitions.filter(metric=>['eei','risk','carbon','water'].includes(metric.id)).map(metric=><article key={metric.id}><span>{metric.name}</span><strong>{fmt(savedMeans?.[metric.id],1)}<small>{metric.unit}</small></strong><p>{metric.description}</p></article>)}</div>
        {selected.report.comparison && <details open className="saved-metric-details"><summary>查看保存的两期图表</summary><AssessmentPairChart key={selected.id} report={selected.report} exportable/></details>}
        <details className="saved-metric-details">
          <summary>保存的分析条件与来源</summary>
          <p>运行 {selected.report.run.id} · {selected.report.scope.name} · {selected.report.year ?? '台账基准'} · {selected.report.scenario.name}</p>
          <p>模型 {selected.report.method} · 年度气候 {climateVersions(selected.report)}</p>
          <p>{selected.report.run.hashVersion===2 ? '校验版本 2 · 覆盖报告、分析参数与派生运行 ID' : '旧版校验覆盖报告内容，链接参数未纳入哈希。'}</p>
          {selected.report.run.parameters.bbox && <p>范围坐标 {selected.report.run.parameters.bbox.join('，')}</p>}
          <AssessmentCoverage report={selected.report}/>
        </details>
        <p className="metric-reading-note">指标根据气候、地形和土地覆盖估算，仅用于站点比较。物种数量、实际碳储量或灾害概率需另行实测和验证。</p>
        {comparisonRuns.length>0 && <details className="saved-metric-details"><summary>比较另一份成果</summary>
          <label className="source-filter">对照成果 <select aria-label="对照成果" value={compareId} onChange={event=>setCompareId(event.target.value)}>
            <option value="">选择成果</option>{comparisonRuns.map(run=><option key={run.id} value={run.id}>{run.title} · {run.id.slice(0,8)}</option>)}
          </select></label>
          {against?.kind==='assessment' && (againstVerified
            ?<RunComparison key={against.id} current={selected.report} earlier={against.report}/>
            :<p role="status">{againstVerified===false?'对照成果完整性校验失败，无法计算差值。':'正在校验对照成果…'}</p>)}
        </details>}
        <details className="saved-metric-details"><summary>全部 {selected.report.metricDefinitions.length} 项指标 · 定义与数值</summary><div className="research-table"><table><thead><tr><th>指标</th><th>{selected.report.comparison ? '本期共同样本' : '本期值'}</th>{selected.report.comparison && <><th>对照值</th><th>差值</th></>}<th>它表示什么</th><th>输入类型</th></tr></thead><tbody>{selected.report.metricDefinitions.map(metric=><tr key={metric.id}><td>{metric.name}</td><td>{fmt(savedMeans?.[metric.id])} {metric.unit}</td>{selected.report.comparison && <><td>{fmt(selected.report.comparison.means?.[metric.id])}</td><td>{fmt(selected.report.comparison.delta?.[metric.id])}</td></>}<td>{metric.description}</td><td>{metric.inputRole ?? '参见模型卡'}</td></tr>)}</tbody></table></div></details>
        {Boolean(selected.report.stations.length) && <details className="saved-metric-details" key={selected.id}>
          <summary>保存时的气候输入 · {selected.report.stations.length} 站</summary>
          {selected.report.stations.map(station=><details key={station.id}><summary>{station.name} · {station.id}</summary>
            <ClimateInputEvidence climate={station.inputs.climate}/>
            {selected.report.comparison?.stations?.find(pair=>pair.id===station.id)?.inputs?.climate && <details><summary>对照年气候输入</summary>
              <ClimateInputEvidence climate={selected.report.comparison.stations.find(pair=>pair.id===station.id)?.inputs?.climate}/>
            </details>}
          </details>)}
        </details>}
      </>:selected.kind==='rsei'?<SavedRseiDetail run={selected}/>:<SavedForecastDetail run={selected}/>}
      <div className="research-actions"><button type="button" onClick={()=>downloadText('金沙江-完整证据-'+selected.id.slice(0,12)+'.json',JSON.stringify(selected,null,2))}><Download size={15}/>完整证据 JSON</button>
        {selected.kind==='assessment' && <><button type="button" onClick={()=>downloadText('金沙江-站点-'+selected.id.slice(0,12)+'.csv',assessmentCsv(selected.report),'text/csv;charset=UTF-8')}>本期站点 CSV</button>
          {Boolean(selected.report.comparison?.stations?.length) && <button type="button" onClick={()=>downloadText('金沙江-共同样本-'+selected.id.slice(0,12)+'.csv',assessmentComparisonCsv(selected.report),'text/csv;charset=UTF-8')}>两期共同样本 CSV</button>}
          <button type="button" disabled={busy} onClick={()=>void pdf(selected)}>PDF 简报</button></>}
        {selected.kind==='forecast' && selected.analysis && <><button type="button" onClick={()=>selected.analysis && downloadForecastCsv(selected.snapshot,selected.selection.scopeName ?? selected.selection.scope,selected.analysis)}>逐日 CSV</button><button type="button" disabled={busy} onClick={()=>void pdf(selected)}>PDF 简报</button></>}
        {selected.kind==='rsei'&&<button type="button" onClick={()=>{
          window.location.search=rseiEvidenceUrl(selected.pair,selected.areaId,window.location.href).search
        }}>重开两期遥感对照</button>}
        {(selected.kind==='assessment'||selected.kind==='forecast') && <button type="button" onClick={()=>{
          const view=new URL(selected.viewUrl,window.location.href)
          window.location.search=(selected.kind==='assessment'?assessmentEvidenceUrl(selected.report,view.href):view).search
        }}>{selected.kind==='forecast'?'打开预报分析条件':'按原条件重新计算'}</button>}
      </div></>}
      <div className="paper-footer">
        <span>下载前请核对来源和复核提示。文件校验无法证明数据真实。</span>
        <button type="button" onClick={()=>void deleteRun(selected.id)}>移除本地副本</button>
      </div>
    </div>}</div>}
    </section>
  </section>
}

function SavedRseiDetail({run}:{run:Extract<SavedRun,{kind:'rsei'}>}) {
  const {pair,sensors}=run,area=pair.areas[run.areaId]
  return <>
    <p>{pair.source} · {pair.method} · {pair.mask==='pair'?'两期共同有效覆盖':'各期独立有效覆盖'} · 面积 {fmt(area.areaKm2,1)} km²</p>
    <div className="research-table"><table aria-label="保存的 RSEI 双期统计">
      <thead><tr><th>影像期次</th><th>传感器</th><th>RSEI 均值</th><th>有效面积 / 边界面积 km²</th><th>有效像元</th></tr></thead>
      <tbody>{(['start','end'] as const).map(key=>{
        const row=area[key]
        return <tr key={key}><th scope="row">{key==='start'?pair.startYear:pair.endYear}</th><td>{sensors[key]}</td>
          <td>{fmt(row.value,6)}</td><td>{fmt(row.coverageKm2,1)} / {fmt(area.areaKm2,1)}（{fmt(area.areaKm2>0?row.coverageKm2/area.areaKm2*100:null,1)}%）</td><td>{fmt(row.validPixels,0)}</td></tr>
      })}</tbody></table></div>
    {pair.mask==='pair' && <p>两期共同像元 RSEI 差值 {fmt(area.pairedDelta,6)}</p>}
    {area.commonCheck&&<p>{area.commonCheck.years.join('、')} 年共同像元差值 {fmt(area.commonCheck.delta,6)}，
      覆盖 {fmt(area.commonCheck.coverageKm2,2)} km²。{area.commonCheck.opposite&&'改变覆盖范围后方向相反，暂不判断改善或退化。'}</p>}
    <details open className="saved-metric-details"><summary>归档文件与校验值</summary>
      <p className="run-hash">子流域边界 SHA-256 {pair.boundarySha256}</p>
      {(pair.commonSources?.length?pair.commonSources:pair.rasterSources).map(file=><p className="run-hash" key={file.year}>{file.year} · {file.file} · SHA-256 {file.sha256}</p>)}
    </details>
  </>
}

function climateVersions(report:AssessmentReport) {
  const versions=report.stations.flatMap(station=>Object.values(station.inputs.climate ?? {})).map(trace=>
    trace.source+(trace.inputVersion?' · '+trace.inputVersion:'')+(trace.correction?' · 修订 #'+trace.correction.id:''))
  return [...new Set(versions)].sort().join('、') || '见原始输入快照'
}

function RunComparison({current,earlier}:{current:AssessmentReport;earlier:AssessmentReport}) {
  const [mode,setMode]=useState<'current'|'change'>(current.comparison && earlier.comparison?'change':'current')
  const comparingChange=mode==='change' && Boolean(current.comparison && earlier.comparison)
  const supports=(report:AssessmentReport)=>(report.comparison?report.comparison.stations ?? []:report.stations).map(row=>row.id).sort().join(',')
  const scope=(report:AssessmentReport)=>[report.scope.id,report.run.parameters.bbox?.join(','),report.run.parameters.region,
    report.run.parameters.stationIds?.slice().sort().join(',')].filter(Boolean).join(' · ')
  const rows=[
    ['范围',scope(earlier),scope(current)],
    ['参与站点',supports(earlier) || '无逐站记录',supports(current) || '无逐站记录'],
    ['本期年份',String(earlier.year ?? '台账基准'),String(current.year ?? '台账基准')],
    ['基期年份',String(earlier.comparison?.year ?? '无'),String(current.comparison?.year ?? '无')],
    ['本期 EEI',fmt(assessmentMeans(earlier)?.eei),fmt(assessmentMeans(current)?.eei)],
    ['基期 EEI',fmt(earlier.comparison?.means?.eei),fmt(current.comparison?.means?.eei)],
    ['区间 EEI 变化',fmt(earlier.comparison?.delta?.eei),fmt(current.comparison?.delta?.eei)],
    ['时段口径',earlier.comparison?'两期共同样本':'本期有效样本',current.comparison?'两期共同样本':'本期有效样本'],
    ['情景',earlier.scenario.name,current.scenario.name],
    ['方法',earlier.method,current.method],
    ['气候来源与修订',climateVersions(earlier),climateVersions(current)],
  ]
  const compatible=Boolean(supports(current)) && supports(current)===supports(earlier) && scope(current)===scope(earlier)
    && current.method===earlier.method && current.scenario.id===earlier.scenario.id
    && Boolean(current.comparison)===Boolean(earlier.comparison) && (current.year===null)===(earlier.year===null)
  const a=assessmentComparisonValues(earlier,comparingChange?'change':'current'),b=assessmentComparisonValues(current,comparingChange?'change':'current')
  return <div className="research-table"><table aria-label="成果条件差异"><thead><tr><th>核对项</th><th>对照成果</th><th>当前成果</th></tr></thead><tbody>
    {rows.map(([label,left,right])=><tr key={label} className={left!==right?'run-condition-changed':undefined}><th scope="row">{label}</th><td>{left}</td><td>{right}</td></tr>)}
  </tbody></table><label>比较内容 <select aria-label="成果比较内容" value={comparingChange?'change':'current'} onChange={event=>setMode(event.target.value as 'current'|'change')}><option value="current">比较本期水平</option><option value="change" disabled={!current.comparison || !earlier.comparison}>比较区间变化</option></select></label>
  {comparingChange && current.comparison?.year!==earlier.comparison?.year && <p>两份成果的基期不同，下面分别比较各自区间的变化；差值不代表同一时段的趋势。</p>}
  {compatible?<table aria-label="同口径成果差值"><thead><tr><th>指标</th><th>对照{comparingChange?` · ${earlier.comparison!.year}→${earlier.year}`:''}</th><th>当前{comparingChange?` · ${current.comparison!.year}→${current.year}`:''}</th><th>{comparingChange?'区间变化之差':'本期水平之差'}</th></tr></thead><tbody>
    {current.metricDefinitions.filter(metric=>['eei','risk','carbon','water'].includes(metric.id)).map(item=>{
      const left=a?.[item.id],right=b?.[item.id],delta=right==null || left==null?null:right-left
      return <tr key={item.id}><th scope="row">{item.name} · {item.unit}</th><td>{fmt(left)}</td><td>{fmt(right)}</td><td>{delta!=null && delta>0?'+':''}{fmt(delta)}</td></tr>
    })}
  </tbody></table>:<p>两份成果需要匹配的空间范围、参与站点、时段口径、情景与方法才能计算差值。</p>}</div>
}

function SavedForecastDetail({run}:{run:Extract<SavedRun,{kind:'forecast'}>}) {
  const {snapshot,selection,analysis}=run
  const station=snapshot.stations.find(row=>row.id===analysis?.stationId)
  const days=analysis?.days.filter(row=>!analysis.day || row.date===analysis.day) ?? []
  return <>
    <p>批次 <code>{snapshot.id}</code> · 抓取 {dateTime(snapshot.retrievedAt)} · 源起报时间未提供。</p>
    <p>有效至 {dateTime(snapshot.validTo)} · {forecastUsable(snapshot)?'有效时段内':'历史批次已失效'}</p>
    <p>分析范围 {selection.scopeName ?? selection.scope}{analysis?' · '+analysis.stationIds.length+' 个研究格点':''} · {selection.day || '全部剩余时段'}</p>
    {selection.bbox && <p>范围坐标 <code>{selection.bbox}</code></p>}
    {analysis ? <>
      <p>只读回看 · 查看格点 {station?.name ?? analysis.stationId} · 计算于 {dateTime(analysis.asOf)}</p>
      <p>{analysis.windowNote}</p>
      <h4>所选时段</h4>
      <p>累计降水 {forecastNumber(analysis.period.precipitation)} mm · 参考蒸散 {forecastNumber(analysis.period.et0)} mm · P−ET₀ {forecastNumber(analysis.period.balance)} mm · 最高温 {forecastNumber(analysis.period.maxTemperature)} °C</p>
      <h4>逐日驱动证据</h4><div className="research-table"><table><thead><tr><th>北京时间</th><th>累计小时</th><th>降水 mm</th><th>ET₀ mm</th><th>P−ET₀ mm</th><th>最高温 °C</th><th>气温采样</th></tr></thead><tbody>
        {days.map(row=><tr key={row.date}><td>{row.date}</td><td>{row.hours}</td><td>{forecastNumber(row.precipitation)}</td><td>{forecastNumber(row.et0)}</td><td>{forecastNumber(row.balance)}</td><td>{forecastNumber(row.maxTemperature)}</td><td>{row.temperatureCount}/{row.instantCount}</td></tr>)}
      </tbody></table></div>
      <h4>范围内格点对比</h4><div className="research-table"><table><thead><tr><th>研究格点</th><th>共同累计小时</th><th>降水 mm</th><th>ET₀ mm</th><th>P−ET₀ mm</th><th>最高温 °C</th><th>气温采样</th></tr></thead><tbody>
        {analysis.comparison.map(row=><tr key={row.id}><td>{row.name}<small>{row.id}</small></td><td>{row.hours}</td><td>{forecastNumber(row.precipitation)}</td><td>{forecastNumber(row.et0)}</td><td>{forecastNumber(row.balance)}</td><td>{forecastNumber(row.maxTemperature)}</td><td>{row.temperatureCount}/{row.instantCount}</td></tr>)}
      </tbody></table></div>
      <details><summary>共同时间窗 · {analysis.intervalEnds.length} 个累计小时 · {analysis.sampleTimes.length} 个瞬时采样</summary><p>累计区间结束时刻（UTC）</p><p>{analysis.intervalEnds.join(' · ') || '无'}</p><p>瞬时采样时刻（UTC）</p><p>{analysis.sampleTimes.join(' · ') || '无'}</p></details>
    </>:<p>旧版证据只保存批次原始输入和分析条件，完整证据 JSON 可查阅 {snapshot.stations.length} 个原始格点。</p>}
    <ul>{snapshot.notes.map(note=><li key={note}>{note}</li>)}</ul>
  </>
}
