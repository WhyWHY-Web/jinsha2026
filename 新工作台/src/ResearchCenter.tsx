import {ForestSources,SavedForest} from './ForestArchive'
import {inStudyYear,windowLabel} from '../server/study-window.ts'
import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {BrainCircuit,CheckCircle2,ChevronDown,Download,FileCheck2,FolderOpen,Layers3,RefreshCw,ShieldCheck,SlidersHorizontal,Upload} from 'lucide-react'
import type {LearningPrediction} from './learning'
import type {RemoteResult} from '../server/remote-types'
import type {AssessmentReport} from './ecology-types'
import type {Dashboard,MapConfig,Scene} from './data'
import type {AgentAction} from './ecology-types'
import type {LiveStatus,ObservationSnapshot} from '../server/live-types'
import {dateTime,freshnessNames,isPublishedSnapshot,useReadRetry} from './live-state'
import {assessmentComparisonCsv,assessmentCsv,assessmentRows,downloadText} from './assessment-export'
import {AssessmentCoverage} from './AssessmentCoverage'
import {DataFreshnessNotice} from './DataFreshnessNotice'
import {version as productVersion} from '../package.json'
import {assessmentEvidence,assessmentEvidenceUrl,inSavedWindow,recoveryEvidence,removeRun,rseiEvidenceUrl,savedRuns,saveRun,verifySaved,type SavedRun} from './saved-runs'
import {downloadForecastCsv,forecastRows} from './forecast-export'
import {DraftPreview,SavedAssessment,SavedRseiDetail,SavedForecastDetail,useSnapshotCheck,resultNumber} from './ResultPreview'
import './data-management.css'
import {InspectionQueue} from './InspectionQueue'
import {reviewCsv} from './station-comparison'
import eeiCrosscheck from './data/eei-crosscheck.json'
import aiEvalReport from './data/ai-eval-report.json'
import {TrialRecordsPanel} from './TrialRecordsPanel'
import './task-desk.css'
import './handoff.css'
const ConnectionWorkspace=lazy(()=>import('./ConnectionWorkspace').then(module=>({default:module.ConnectionWorkspace})))
import { isPublicBuild } from './public-mode'
const FieldDataPanel=lazy(()=>import('./FieldDataPanel').then(module=>({default:module.FieldDataPanel})))
const AlgorithmCenter=lazy(()=>import('./AlgorithmCenter').then(module=>({default:module.AlgorithmCenter})))
const ReferenceValidationPanel=lazy(()=>import('./ReferenceValidationPanel').then(module=>({default:module.ReferenceValidationPanel})))
const ClimateReconciliationPanel=lazy(()=>import('./ClimateReconciliationPanel').then(module=>({default:module.ClimateReconciliationPanel})))
const ComplianceCenter=lazy(()=>import('./ComplianceCenter'))

const managementTabs=[
  {id:'sources',name:'数据来源'}, {id:'review',name:'复核提示'},
] as const
type PrimaryTab=(typeof managementTabs)[number]['id']
type ManagementTab=PrimaryTab|'ledger'|'observations'|'remote'|'field'|'algorithms'|'methods'|'compliance'|'history'
function normalizeTab(selected?:AgentAction['tab']):ManagementTab{
  if(!selected||selected==='sources')return 'sources'
  if(selected==='methods')return 'review'
  return selected
}
const observationFreshness=(date:string|undefined)=>{
  if(!date)return '缺测'
  const age=Date.now()-Date.parse(date)
  return !Number.isFinite(age) || age< -86_400_000?'时间待核查':age<72*3_600_000?'近三日有资料':'源端延迟'
}
export function ResearchCenter({mode,status,error,report,map,mapView,mapControls,onNavigate,onRefresh,onRetryStatus,onCorrection,selectedTab,onTab,data,onRemote,onBacktest,onAssessment,onBacktestPreview,onTestSelect,selectedStation,researchScope,savedId,assessmentError,onRetry,onOpenMeeting,onStartDemo}: {
  onOpenMeeting?:()=>void;onStartDemo?:()=>void
  researchScope:string;savedId:string;assessmentError:string;onRetry:()=>void
  onBacktestPreview:(rows:LearningPrediction[])=>void;onTestSelect:(id:string)=>void;selectedStation:string|null;
  onAssessment:(task?:'current'|'change')=>void;onRemote:(id:string,result:RemoteResult)=>void;onBacktest:(station:string,year:number)=>void;
  mode:'methods'|'results';status:LiveStatus|null;error:string;report:AssessmentReport|null;
  map?:MapConfig;mapView?:ReactNode;mapControls?:ReactNode;
  onNavigate:(scene:Scene)=>void;onRefresh:()=>Promise<void>;onRetryStatus:()=>void;onCorrection?:()=>void
  selectedTab?:AgentAction['tab'];onTab?:(tab:AgentAction['tab'])=>void;data?:Dashboard|null
}) {
  const publicBuild=isPublicBuild()
  const [managementTab,setTab]=useState<ManagementTab>(()=>normalizeTab(selectedTab))
  const activeMainTab:PrimaryTab=managementTab==='review'||managementTab==='methods'?'review':'sources'
  const queue=activeMainTab==='review'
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
  const withModel=collapsedLayout?modelOpen:spatial||pinned
  const [fromQueue,selectFromQueue]=useState<{id:string;year:number}|null>(null)
  function revealModel() {
    if(!collapsedLayout)return
    setModelOpen(true)
    requestAnimationFrame(()=>{
      modelToggle.current?.focus({preventScroll:true})
      modelToggle.current?.scrollIntoView({block:'start'})
    })
  }
  function setManagementTab(tab:ManagementTab) {
    const safeTab=publicBuild&&tab==='compliance'?'sources':tab
    const key=safeTab==='review'?'methods':safeTab
    setTab(safeTab)
    onTab?.(key as AgentAction['tab'])
    const url=new URL(window.location.href)
    url.searchParams.set('dataTab',key)
    url.searchParams.delete('sourceView')
    if(safeTab!=='methods'&&safeTab!=='review')url.searchParams.delete('climateAudit')
    window.history.replaceState(window.history.state,'',url)
  }
  useEffect(()=>{
    if(selectedTab)setTab(normalizeTab(selectedTab))
  },[selectedTab,publicBuild])
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[runs,setRuns]=useState<SavedRun[]>([])
  const [selectedId,setSelectedId]=useState(savedId),[observations,setObservations]=useState<ObservationSnapshot|null>(null)
  useEffect(()=>{if(savedId)setSelectedId(savedId)},[savedId])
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
  const [libraryOpen,setLibraryOpen]=useState(false)
  function chooseResult(id:string) {
    setSelectedId(id)
    setLibraryOpen(false)
  }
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
  useEffect(()=>{
    savedRuns().then(value=>setRuns(value)).catch(()=>{})
  },[])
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
      await saveRun(value);setRuns(await savedRuns());clearFilters();chooseResult(value.id);setMessage('证据完整性校验通过，已导入原始快照。')
    }catch(error){setMessage(String((error as Error).message))}
  }
  async function archive(){
    if(!report||busy)return
    setBusy(true)
    try{
      const run=assessmentEvidence(report,window.location.href)
      await saveRun(run)
      setRuns(await savedRuns())
      clearFilters();chooseResult(run.id)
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
  const [showRfBacktest,setShowRfBacktest]=useState(false)
  const [showArchiveCenter,setShowArchiveCenter]=useState(mode==='results')
  const [showEvalCases,setShowEvalCases]=useState(false)
  const retry=<div className="research-notice" role="status">{assessmentError?
    <><p>{assessmentError}</p><button type="button" onClick={onRetry}>重新计算</button></>:'正在核对当前评估输入…'}</div>
  const modelSwitch=mapView&&(collapsedLayout?
    <button type="button" aria-expanded={modelOpen} onClick={()=>modelOpen?setModelOpen(false):revealModel()}><Layers3 size={16}/>{modelOpen?'收起地图':'地图'}</button>:
    !spatial&&<button type="button" aria-pressed={pinned} onClick={()=>setPinned(!pinned)}>
      <Layers3 size={16}/>{pinned?'收起地图':'查看地图'}</button>)
  return <section className="research-workspace-shell handoff-workspace" data-model={withModel} aria-label="数据与复核">
    {mapView && withModel && <aside className="research-model-context" aria-label="当前三维模型上下文">
      <header><div><h2>当前三维模型</h2></div><span>{mode==='methods'?'资料与图层':'成果与证据'}</span></header>
      <button type="button" className="research-model-toggle" ref={modelToggle} aria-expanded={modelOpen} aria-controls="research-model-canvas" onClick={()=>setModelOpen(!modelOpen)}>
        <Layers3 size={18}/>{modelOpen?'收起':'展开'}三维模型<ChevronDown size={18}/>
      </button>
      <div id="research-model-canvas" className="research-model-canvas">{mapView}</div>
      {mapControls}
      <p>当前选区、研究站点和图层与其他工作区同步。点选模型中的站点后，可返回态势、监测或生态评估继续分析。</p>
    </aside>}
    <section className={'workspace-sheet'+(mode==='methods'?' data-management':' handoff-center')} data-queue={mode==='methods'&&queue}>
    <header className="desk-title">
      <div className="research-title">
        <h2>{mode==='results'?'成果归档':'数据与复核'}</h2>
        <div className="research-mode-switch" role="group" aria-label="数据与复核主工作区">
          <button type="button" aria-pressed={mode==='methods'&&activeMainTab==='sources'} onClick={()=>{if(mode!=='methods')onNavigate('methods');setManagementTab('sources')}}>数据来源</button>
          <button type="button" aria-pressed={mode==='methods'&&activeMainTab==='review'} onClick={()=>{if(mode!=='methods')onNavigate('methods');setManagementTab('review')}}>复核提示</button>
          {mode==='results'&&<button type="button" aria-pressed={true} onClick={()=>onNavigate('results')}>成果归档 · <span className="library-count">{runs.length} 份</span></button>}
        </div>
        {mode==='methods'&&<div className="source-mode-line">
          <strong className="summary-mode">{modeLabel}</strong>
          {error?<span>来源时效待核对</span>:status?.sources.some(source=>['delayed','failed','invalid','missing'].includes(source.state))&&
            <button type="button" onClick={()=>setManagementTab('sources')}>来源有延迟或缺口</button>}
        </div>}
      </div>
      {mode==='methods'?<div className="management-actions">{modelSwitch}
        <button type="button" onClick={()=>onCorrection?onCorrection():onNavigate('ecology')}><SlidersHorizontal size={16}/>{collapsedLayout?'区域修正':'区域修正与复核'}</button>
        {error?<button type="button" onClick={onRetryStatus}><RefreshCw size={16}/>重新核对状态</button>:
          !snapshot&&!queue&&<button type="button" onClick={()=>void refresh()} disabled={busy||!status||status.collecting}><RefreshCw size={16}/>{status?.collecting?'后台采集中…':'检查资料更新'}</button>}
        <button type="button" onClick={()=>{if(mode==='methods')onNavigate('results')}}><FolderOpen size={16}/>成果归档</button>
        {activeMainTab==='review'&&<button type="button" className="desk-primary" disabled={!report?.quality.review?.year} onClick={()=>{
          if(report)downloadText('金沙江-逐站复核-'+report.run.id+'.csv',reviewCsv(report),'text/csv;charset=utf-8')
        }}><Download size={16}/>{collapsedLayout?'导出清单':'导出复核清单'}</button>}
      </div>:<div className="handoff-actions">{modelSwitch}
        <label className="button-label"><Upload size={16}/>导入证据 JSON<input aria-label="导入证据 JSON" type="file" accept="application/json,.json" onChange={event=>{void importRun(event.target.files?.[0]);event.target.value=''}}/></label>
        {selected&&<button type="button" className="desk-primary" disabled={busy||!verified} onClick={()=>void pack(selected)}><Download size={16}/>下载证据包</button>}
      </div>}
    </header>
    {mode==='results'&&<p className="research-notice">这里保存研究结果归档。会审版本、任务和逐句意见请在 <a href="?board=study&mode=recovery&pane=meeting">森林会审</a> 查看。</p>}
    {message && <p className="research-notice" role="status">{message}</p>}
    {mode==='methods'?<>
      {!publicBuild && managementTab==='compliance' && <Suspense fallback={<p role="status">正在读取赛项合规与权威指标核对…</p>}><ComplianceCenter data={data ?? null} report={report} onOpenMeeting={()=>onOpenMeeting?onOpenMeeting():onNavigate('dashboard')} onStartDemo={()=>onStartDemo?.()}/></Suspense>}
      {managementTab==='remote' && <Suspense fallback={<p role="status">正在读取遥感处理工具…</p>}><ConnectionWorkspace onLocate={(id,result)=>{onRemote(id,result);revealModel()}} dashboard={data}/></Suspense>}
      {managementTab==='field' && <Suspense fallback={<p role="status">正在读取现场资料工具…</p>}><FieldDataPanel map={map} stations={data?.stations}/></Suspense>}
      {managementTab==='algorithms' && <Suspense fallback={<p role="status">正在加载随机森林模型…</p>}><AlgorithmCenter data={data ?? null} researchScope={researchScope} eligible={report?.summary.eligibleStationIds} scopeName={report?.scope.name} onData={setManagementTab} onAssess={onAssessment} onLocate={(station,year)=>{onBacktest(station,year);revealModel()}} onPreview={onBacktestPreview} onTestSelect={onTestSelect} selectedStation={selectedStation}/></Suspense>}

      <div hidden={activeMainTab!=='review'||['algorithms','remote','field','compliance'].includes(managementTab)}>
        <article className="sheet-card">
          <div className="management-section-title">
            <h3>站级复核提示清单</h3>
            <span>{report?.quality.review?.before?`${report.quality.review.before} → ${report.quality.review.year}：${report.quality.review.records.length} 站参与核查，${report.quality.review.flagged} 站需复核`:'正在核对复核口径'}</span>
          </div>
          {report?<div className="inspection-pane">
            <InspectionQueue report={report} key={report.run.id} station={fromQueue?.id??selectedStation} onAssessment={onAssessment}
            onAudit={origin=>{selectFromQueue(origin);setClimateAudit(true)}}/>
          </div>:retry}
        </article>
        <article className="sheet-card"><h3>气候来源核查与外部参照验证</h3><p>补充来源与解释，按记录查看核查历史。批注不自动改变采用值，已保存成果仍展示保存时依据。</p>
          <button type="button" aria-expanded={climateAudit} onClick={()=>setClimateAudit(!climateAudit)}>{climateAudit?'收起气候核查台账':'打开气候核查台账'}</button>
          {auditOrigin&&<button type="button" onClick={()=>onNavigate('dashboard')}>返回历年变化</button>}
          {climateAudit && <Suspense fallback={<p role="status">正在读取核查台账…</p>}><ClimateReconciliationPanel origin={fromQueue??auditOrigin}/></Suspense>}
        </article>
        {report && <AssessmentCoverage report={report}/>}
        <Suspense fallback={<p role="status">正在准备参照验证工具…</p>}><ReferenceValidationPanel/></Suspense>
      </div>

      {(managementTab==='sources'||managementTab==='ledger'||managementTab==='observations'||managementTab==='history')&&<>
        <DataFreshnessNotice status={status} version={productVersion} error={error ?? undefined} onRefresh={()=>void refresh()}/>
        <div id="source-ledger" className="management-section-title"><h3>一、现有资料来源与版本矩阵</h3><span>连接状态与资料时效分别显示</span></div>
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
          <div className="research-actions"><a href={source.sourceUrl} target="_blank" rel="noreferrer">来源与说明</a></div>
        </article>}
        {!status && <p className="research-notice" role="status">{error?'来源状态暂不可用，恢复连接后可重新核对。':'正在读取资料来源与更新状态…'}</p>}
        <ForestSources/>

        <article className="sheet-card">
          <div className="management-section-title">
            <h3>二、EEI 生态筛查指数与公开数据 / 遥感对照</h3>
            <span>真实年度档案计算 · 非独立地面校准</span>
          </div>
          <p className="eco-note">{eeiCrosscheck.note}（站点缓冲区 ≠ 森林小格，两套指标不构成因果关系）。</p>
          <div className="research-table">
            <table aria-label="EEI 与公开遥感数据对照表">
              <thead><tr><th>对照维度</th><th>范围与样本</th><th>样本数 n</th><th>皮尔逊相关 r</th><th>决定系数 R²</th><th>口径说明</th></tr></thead>
              <tbody>{eeiCrosscheck.comparisons.map(item=><tr key={item.id}>
                <td>{item.label}</td><td>{item.scope}</td><td>{item.n}</td>
                <td><strong>{item.r ?? '—'}</strong></td><td><strong>{item.r2 ?? '—'}</strong></td><td>{item.interpretation}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </article>

        <article className="sheet-card ai-eval-card">
          <div className="management-section-title">
            <h3><ShieldCheck size={18}/> 三、AI 核查质量评测集（{aiEvalReport.totalQuestions} 题实跑验证）</h3>
            <span>{aiEvalReport.mode}</span>
          </div>
          <div className="ai-eval-kpis">
            <div><span>总准确率</span><strong>{aiEvalReport.metrics.accuracyPct}%</strong><small>{aiEvalReport.metrics.passedCount} / {aiEvalReport.totalQuestions} 题通过</small></div>
            <div><span>引用命中率</span><strong>{aiEvalReport.metrics.citationHitRatePct}%</strong><small>{aiEvalReport.metrics.citationHits} / {aiEvalReport.metrics.citationNeeded} 题附有效溯源</small></div>
            <div><span>越界与诱导拒答率</span><strong>{aiEvalReport.metrics.refusalRatePct}%</strong><small>{aiEvalReport.metrics.refusalHits} / {aiEvalReport.metrics.refusalExpected} 题正确拒答/驳回</small></div>
          </div>
          <div className="research-table">
            <table aria-label="AI 评测集分类统计">
              <thead><tr><th>题型类别</th><th>题数</th><th>通过数</th><th>类别准确率</th></tr></thead>
              <tbody>{aiEvalReport.byCategory.map(cat=><tr key={cat.category}>
                <td>{cat.category}</td><td>{cat.total}</td><td>{cat.passed}</td><td><strong>{cat.accuracyPct}%</strong></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="research-actions">
            <button type="button" onClick={()=>setShowEvalCases(v=>!v)}>{showEvalCases?'收起 40 题逐题明细':'展开查看 40 题逐题明细'}</button>
            <button type="button" onClick={()=>downloadText('金沙江-AI核查40题评测报告.json',JSON.stringify(aiEvalReport,null,2))}><Download size={14}/> 导出完整评测 JSON</button>
          </div>
          {showEvalCases && <div className="research-table" style={{marginTop:10}}>
            <table aria-label="40 题评测逐题结果">
              <thead><tr><th>编号</th><th>类别</th><th>题目</th><th>结果</th><th>摘要输出</th></tr></thead>
              <tbody>{aiEvalReport.cases.map(c=><tr key={c.id}>
                <td>{c.id}</td><td>{c.category}</td><td>{c.prompt}</td>
                <td>{c.passed?'通过':'未过'}{c.hasCitation?' · 有依据':''}</td><td>{c.detail}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </article>

        <TrialRecordsPanel/>

        <article className="sheet-card">
          <div className="management-section-title">
            <h3><BrainCircuit size={18}/> 四、单模型验证：随机森林（RF）NDVI 回测</h3>
            <span>仅保留随机森林单模型，无多模型堆砌与未校准过程耦合</span>
          </div>
          <p className="eco-note">使用站点前三年真实 MOD13Q1 NDVI 预测下一年，与上一年保持基线及前三年均值比较；结果独立于 EEI 筛查指数。</p>
          <div className="research-actions">
            <button type="button" onClick={()=>setShowRfBacktest(v=>!v)}>{showRfBacktest?'收起随机森林回测面板':'打开随机森林（RF）NDVI 回测'}</button>
            <button type="button" onClick={()=>setShowArchiveCenter(v=>!v)}>{showArchiveCenter?'收起成果归档':'快速导出成果与证据包'}</button>
          </div>
          {showRfBacktest && <Suspense fallback={<p role="status">正在加载随机森林回测模块…</p>}>
            <AlgorithmCenter data={data ?? null} researchScope={researchScope} eligible={report?.summary.eligibleStationIds} scopeName={report?.scope.name} onData={setManagementTab} onAssess={onAssessment} onLocate={(station,year)=>{onBacktest(station,year);revealModel()}} onPreview={onBacktestPreview} onTestSelect={onTestSelect} selectedStation={selectedStation}/>
          </Suspense>}
        </article>
        {showArchiveCenter && <div className="results-layout" data-library={runs.length>0}>
          <article className="sheet-card">
            <div className="management-section-title"><h3>已归档成果与证据导出</h3><span>共 {runs.length} 份 · 可前往成果归档管理完整包</span></div>
            <button type="button" className="desk-primary" onClick={()=>onNavigate('results')}>打开成果归档工作区</button>
          </article>
        </div>}
      </>}
    </>:<div className="results-layout" data-library={runs.length>0}>
    {!!runs.length&&<>
    <button type="button" className="library-toggle" aria-controls="saved-library" aria-expanded={libraryOpen}
      onClick={()=>setLibraryOpen(!libraryOpen)}><FolderOpen size={16}/>{libraryOpen?'收起目录':'选择成果'} · {visibleRuns.length}/{runs.length}<ChevronDown size={16}/></button>
    <aside id="saved-library" className="saved-run-list" aria-label="已保存成果" hidden={collapsedLayout&&!libraryOpen}>
      <button type="button" className="draft-selector" aria-pressed={!selected&&(!runs.length||selectedId==='preview')} onClick={()=>{chooseResult('preview')}}>
        <FileCheck2 size={18}/><span><b>当前评估预览</b><small>{report?.scope.name??'读取中'} · {report?.year??'台账基准'}</small></span>
      </button>
      <h3>归档目录 <small>{visibleRuns.length} 份</small></h3>
      <div className="result-filters">
        <input type="search" aria-label="检索保存成果" value={search} onChange={event=>setSearch(event.target.value)} placeholder="对象、站名或运行 ID"/>
        <details className="library-filters"><summary>筛选{(kind||savedYear||savedDate)?' · 已启用':''}</summary>
        <label>任务<select aria-label="筛选成果任务" value={kind} onChange={event=>setKind(event.target.value)}><option value="">全部</option><option value="assessment">生态评估</option><option value="rsei">遥感 RSEI</option><option value="recovery">森林恢复</option><option value="forecast">气象预报</option></select></label>
        <label>年份<select aria-label="筛选成果年份" value={savedYear} onChange={event=>setSavedYear(event.target.value)}><option value="">全部</option>{[...new Set(runs.map(runYear))].sort().reverse().map(year=><option key={year}>{year}</option>)}</select></label>
        <label>保存日（北京）<input type="date" value={savedDate} onChange={event=>setSavedDate(event.target.value)}/></label>
        {(kind||savedYear||savedDate)&&<button type="button" onClick={clearFilters}>清除筛选</button>}
        </details>
      </div>
      {visibleRuns.map(run=><button type="button" key={run.id} aria-pressed={selected?.id===run.id} onClick={()=>{chooseResult(run.id)}}><FolderOpen size={18}/><span><b>{run.title}</b>
        {run.kind==='assessment'&&run.report.scope?.id==='stations'&&!!run.report.stations?.length&&<small>
          {run.report.stations.slice(0,3).map(row=>row.name).join('、')}{run.report.stations.length>3?' 等 '+run.report.stations.length+' 站':''}
        </small>}
        <small>{dateTime(run.savedAt)}</small></span></button>)}
      {runs.length>0 && !visibleRuns.length && <div><p role="status">没有符合筛选条件的成果。</p><button type="button" onClick={clearFilters}>清除筛选条件</button></div>}
      <p className="archive-note">{document.documentElement.dataset.jinshaMode==='public'?'仅保存在当前浏览器。':'保存在本机用户状态库。'}分享前请确认站点位置和修订记录允许披露。</p>
    </aside>
    </>}
    {loadingRuns&&<p role="status">正在读取保存的成果…</p>}
    {!selected&&!loadingRuns&&(!runs.length||selectedId==='preview')&&(report?<DraftPreview report={report} onAssessment={onAssessment} onSave={()=>void archive()} busy={busy}/>:retry)}
    {!selected&&!!runs.length&&selectedId!=='preview'&&<p>请调整目录筛选条件，或查看当前评估预览。</p>}
    {selected && <div key={selected.id} ref={detail} className="sheet-card result-detail handoff-preview">
      <span className="paper-label">{{assessment:'生态评估快照',recovery:'森林恢复快照',forecast:'气象预报快照',rsei:'遥感 RSEI 快照'}[selected.kind]} · 只读 · {dateTime(selected.savedAt)}</span>
      <h3>{selected.title}</h3>
      <div className="paper-check" data-invalid={verified===false}>
        <strong role="status">{verified!==undefined?(verified?'完整性校验通过':'完整性校验失败，请重新导入完整证据。'):'正在校验此成果…'}</strong>
        <details><summary>SHA-256 · {selected.id.slice(0,12)}…</summary><code>{selected.id}</code></details>
      </div>
      {verified&&<>
      <details className="archive-options"><summary>{selected.kind==='recovery'?'单独导出':'单独导出与复算'}</summary>
      <div className="research-actions archive-downloads" aria-label="校验后的成果操作"><button type="button" onClick={()=>downloadText('金沙江-完整证据-'+selected.id.slice(0,12)+'.json',JSON.stringify(selected,null,2))}><Download size={15}/>完整证据 JSON</button>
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
      </div></details>
      {selected.kind==='recovery'?<SavedForest run={selected}/>:selected.kind==='assessment'?<SavedAssessment selected={selected} runs={runs}/>:selected.kind==='rsei'?<SavedRseiDetail run={selected}/>:<SavedForecastDetail run={selected}/>}
      </>}
      <div className="paper-footer">
        <span>下载前请核对来源和复核提示。文件校验无法证明数据真实。</span>
        <button type="button" onClick={()=>void deleteRun(selected.id)}>移除本地副本</button>
      </div>
    </div>}</div>}
    </section>
  </section>
}
