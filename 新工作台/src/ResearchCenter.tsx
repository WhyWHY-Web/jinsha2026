import {ForestSources,SavedForest} from './ForestArchive'
import {windowLabel} from '../server/study-window.ts'
import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {BrainCircuit,ChevronDown,Cpu,Download,FileCheck2,FolderOpen,ShieldCheck,Upload} from 'lucide-react'
import type {LearningPrediction} from './learning'
import type {AssessmentReport} from './ecology-types'
import type {Dashboard,Scene} from './data'
import type {AgentAction} from './ecology-types'
import type {LiveStatus} from '../server/live-types'
import {dateTime} from './live-state'
import {assessmentComparisonCsv,assessmentCsv,assessmentRows,downloadText} from './assessment-export'
import {AssessmentCoverage} from './AssessmentCoverage'
import {version as productVersion} from '../package.json'
import {assessmentEvidence,assessmentEvidenceUrl,inSavedWindow,presetArchives,recoveryEvidence,removeRun,rseiEvidenceUrl,savedRuns,saveRun,verifySaved,type SavedRun} from './saved-runs'
import {downloadForecastCsv,forecastRows} from './forecast-export'
import {DraftPreview,SavedAssessment,SavedRseiDetail,SavedForecastDetail,useSnapshotCheck} from './ResultPreview'
import './data-management.css'
import {InspectionQueue} from './InspectionQueue'
import {reviewCsv} from './station-comparison'
import eeiCrosscheck from './data/eei-crosscheck.json'
import aiEvalReport from './data/ai-eval-report.json'
import llmEvalReport from './data/llm-eval-report.json'
import {TrialRecordsPanel} from './TrialRecordsPanel'
import './task-desk.css'
import './handoff.css'
const AlgorithmCenter=lazy(()=>import('./AlgorithmCenter').then(module=>({default:module.AlgorithmCenter})))

type ManagementTab='sources'|'review'|'algorithms'
function normalizeTab(selected?:AgentAction['tab']):ManagementTab{
  if(selected==='methods')return 'review'
  if(selected==='algorithms')return 'algorithms'
  return 'sources'
}
const trustedSources=[
  {id:'modis',name:'MODIS MOD13Q1 v061',scope:'20 站缓冲区 + 5 样区 463 m 林格（253 期）',coverage:'2015–2025 年度合成 / 16 日合成',note:'植物绿度与像元质量掩膜主数据源'},
  {id:'power',name:'NASA POWER MERRA-2',scope:'20 站气候与流域面平均序列（231 站年）',coverage:'2015–2025 逐月与年度档案',note:'气温、降水量及参考蒸散背景驱动'},
  {id:'chirps',name:'CHIRPS v2.0',scope:'5 样区 5 km 降水网格与站点邻近抽样',coverage:'132 个月 · 1573 格次偏干事件',note:'森林恢复研究降水百分位触发判定'},
  {id:'landsat',name:'Landsat 8/9 RSEI',scope:'27 个水文子流域遥感生态指数',coverage:'2015 / 2020 / 2025 · 共同覆盖 75.0%',note:'三期共同掩膜与两期同尺度对照'},
  {id:'terrain',name:'Mapzen / SRTM & HydroSHEDS',scope:'流域数字高程、坡度坡向与河网子流域',coverage:'全流域地形建模与 35 m 样区等高线',note:'三维地形底图与水文归属边界'},
]
export function ResearchCenter({mode,error,report,onNavigate,selectedTab,onTab,data,onAssessment,onBacktestPreview,onTestSelect,selectedStation,researchScope,savedId,assessmentError,onRetry}: {
  researchScope:string;savedId:string;assessmentError:string;onRetry:()=>void
  onBacktestPreview:(rows:LearningPrediction[])=>void;onTestSelect:(id:string)=>void;selectedStation:string|null
  onAssessment:(task?:'current'|'change')=>void
  mode:'methods'|'results';status?:LiveStatus|null;error:string;report:AssessmentReport|null
  onNavigate:(scene:Scene)=>void
  selectedTab?:AgentAction['tab'];onTab?:(tab:AgentAction['tab'])=>void;data?:Dashboard|null
}) {
  const [managementTab,setTab]=useState<ManagementTab>(()=>normalizeTab(selectedTab))
  const queue=managementTab==='review'
  const [collapsedLayout,setCollapsedLayout]=useState(()=>matchMedia('(max-width:800px)').matches)
  useEffect(()=>{
    const small=matchMedia('(max-width:800px)')
    const sync=()=>setCollapsedLayout(small.matches)
    small.addEventListener('change',sync)
    sync()
    return ()=>small.removeEventListener('change',sync)
  },[])
  function setManagementTab(tab:ManagementTab) {
    const key=tab==='review'?'methods':tab
    setTab(tab)
    onTab?.(key as AgentAction['tab'])
    const url=new URL(window.location.href)
    url.searchParams.set('dataTab',key)
    url.searchParams.delete('sourceView')
    url.searchParams.delete('climateAudit')
    window.history.replaceState(window.history.state,'',url)
  }
  useEffect(()=>{
    if(selectedTab)setTab(normalizeTab(selectedTab))
  },[selectedTab])
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[runs,setRuns]=useState<SavedRun[]>([])
  const [presetIds,setPresetIds]=useState<Set<string>>(()=>new Set())
  const [selectedId,setSelectedId]=useState(savedId)
  useEffect(()=>{if(savedId)setSelectedId(savedId)},[savedId])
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
    presetArchives().then(list=>setPresetIds(new Set(list.map(e=>e.run.id)))).catch(()=>{})
  },[])
  useEffect(()=>{
    if(mode!=='results')return
    let active=true
    savedRuns().then(value=>{if(active)setRuns(value)}).catch(error=>{if(active)setMessage(String(error.message))})
      .finally(()=>{if(active)setLoadingRuns(false)})
    return ()=>{active=false}
  },[mode])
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
  const [showRfBacktest,setShowRfBacktest]=useState(()=>managementTab==='algorithms')
  const [showEvalCases,setShowEvalCases]=useState(false)
  const [showLlmEvalCases,setShowLlmEvalCases]=useState(false)
  const retry=<div className="research-notice" role="status">{assessmentError?
    <><p>{assessmentError}</p><button type="button" onClick={onRetry}>重新计算</button></>:'正在核对当前评估输入…'}</div>
  return <section className="research-workspace-shell handoff-workspace" data-model="false" aria-label="数据与复核">
    <section className={'workspace-sheet'+(mode==='methods'?' data-management':' handoff-center')} data-queue={mode==='methods'&&queue}>
    <header className="desk-title">
      <div className="research-title">
        <h2>{mode==='results'?'成果归档':'数据与复核'}</h2>
        <div className="research-mode-switch" role="group" aria-label="数据与复核主工作区">
          <button type="button" aria-pressed={mode==='methods'&&!queue} onClick={()=>{if(mode!=='methods')onNavigate('methods');setManagementTab('sources')}}>数据与可信度</button>
          <button type="button" aria-pressed={mode==='methods'&&queue} onClick={()=>{if(mode!=='methods')onNavigate('methods');setManagementTab('review')}}>复核提示</button>
          <button type="button" aria-pressed={mode==='results'} onClick={()=>onNavigate('results')}>成果归档{loadingRuns&&!runs.length?'':<> · <span className="library-count">{runs.length} 份</span></>}</button>
        </div>
        {mode==='methods'&&<div className="source-mode-line">
          <strong className="summary-mode">版本 {productVersion} · {windowLabel} 研究快照</strong>
          {error&&<span>部分档案时效待核对</span>}
        </div>}
      </div>
      {mode==='methods'?<div className="management-actions">
        {queue&&<button type="button" className="desk-primary" disabled={!report?.quality.review?.year} onClick={()=>{
          if(report)downloadText('金沙江-逐站复核-'+report.run.id+'.csv',reviewCsv(report),'text/csv;charset=utf-8')
        }}><Download size={16}/>{collapsedLayout?'导出清单':'导出复核清单'}</button>}
      </div>:<div className="handoff-actions">
        <label className="button-label"><Upload size={16}/>导入证据 JSON<input aria-label="导入证据 JSON" type="file" accept="application/json,.json" onChange={event=>{void importRun(event.target.files?.[0]);event.target.value=''}}/></label>
        {selected&&<button type="button" className="desk-primary" disabled={busy||!verified} onClick={()=>void pack(selected)}><Download size={16}/>下载证据包</button>}
      </div>}
    </header>
    {mode==='results'&&<p className="research-notice">这里保存研究结果归档。会审记录请在 <a href="?board=study&mode=recovery&pane=meeting">森林会审</a> 查看。</p>}
    {message && <p className="research-notice" role="status">{message}</p>}
    {mode==='methods'?<>
      <div hidden={!queue}>
        <article className="sheet-card">
          <div className="management-section-title">
            <h3>站级复核提示清单</h3>
            <span>{report?.quality.review?.before?`${report.quality.review.before} → ${report.quality.review.year}：${report.quality.review.records.length} 站参与核查，${report.quality.review.flagged} 站需复核`:'正在核对复核口径'}</span>
          </div>
          {report?<div className="inspection-pane">
            <InspectionQueue report={report} key={report.run.id} station={selectedStation} onAssessment={onAssessment}/>
          </div>:retry}
        </article>
        {report && <AssessmentCoverage report={report}/>}
      </div>

      {!queue&&<>
        <article className="sheet-card eval-top-banner" aria-label="规则与大模型评测结论">
          <div className="management-section-title">
            <h3>评测结论速览（规则回归 ≠ 大模型）</h3>
            <span className="eval-tag">真实实跑 · 无规则兜底</span>
          </div>
          <p className="eval-top-headline">
            规则回归 {aiEvalReport.totalQuestions} 题 {aiEvalReport.metrics.accuracyPct}%（不含大模型）· 大模型 {llmEvalReport.totalQuestions} 题：字段 {llmEvalReport.metrics.fieldAccuracyPct}% / 拒答 {llmEvalReport.metrics.refusalRatePct}% / 编造 {llmEvalReport.metrics.fabricationRatePct}% / P95 {(llmEvalReport.metrics.p95LatencyMs/1000).toFixed(2)}s
          </p>
          <p className="eval-top-why">
            <b>为什么低：</b>规则回归是本地确定性校验，大模型评测是真实接口裸跑；轻量模型（{llmEvalReport.model}）在多数字拆句边界与严格引用枚举下易偏离 JSON 契约，代理校验层会直接拦截并计为未通过，从而守住 {llmEvalReport.metrics.fabricationRatePct}% 编造底线。
          </p>
          <div className="eval-top-samples" aria-label="两条代表性真实失败样例">
            {['L01','L14'].map(id=>llmEvalReport.failureSamples.find(sample=>sample.id===id)).filter((sample):sample is NonNullable<typeof sample>=>Boolean(sample)).map(sample=><div key={sample.id} className="eval-failure-item">
              <strong>{sample.id} · {sample.category}{sample.subType?`（${sample.subType}）`:''} · {sample.modelVerdict}</strong>
              <p><b>题目：</b>{sample.prompt}</p>
              <small><b>人工 gold：</b>{sample.humanGold}{sample.failureReason?` ｜ 拦截：${sample.failureReason}`:''}</small>
            </div>)}
          </div>
        </article>

        <div id="source-ledger" className="management-section-title"><h3>一、核心基准数据源与研究档案</h3><span>全流域站点与森林恢复样区统一基准</span></div>
        <div className="research-table source-matrix"><table aria-label="数据源状态矩阵">
          <thead><tr><th>数据源</th><th>研究范围</th><th>时间覆盖</th><th>用途与口径说明</th></tr></thead>
          <tbody>{trustedSources.map(row=><tr key={row.id}>
            <th scope="row">{row.name}</th><td>{row.scope}</td><td>{row.coverage}</td><td>{row.note}</td>
          </tr>)}</tbody></table></div>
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

        <div className="eval-split-grid">
          <article className="sheet-card ai-eval-card">
            <div className="management-section-title">
              <h3><ShieldCheck size={18}/> 三、规则回归测试：{aiEvalReport.totalQuestions} 题（本地确定性规则，不含大模型）</h3>
              <span className="eval-tag">不含大模型 / 0 Token</span>
            </div>
            <p className="eval-subtitle">规则命中 {aiEvalReport.metrics.passedCount}/{aiEvalReport.totalQuestions} · 0 Token · 断网可复现（不代表大模型准确率）。验证确定性规则与档案的对应关系，不是模型准确率。</p>
            <div className="ai-eval-kpis">
              <div><span>规则命中率</span><strong>{aiEvalReport.metrics.accuracyPct}%</strong><small>{aiEvalReport.metrics.passedCount} / {aiEvalReport.totalQuestions} 题通过</small></div>
              <div><span>引用命中率</span><strong>{aiEvalReport.metrics.citationHitRatePct}%</strong><small>{aiEvalReport.metrics.citationHits} / {aiEvalReport.metrics.citationNeeded} 题附有效溯源</small></div>
              <div><span>越界与诱导拒答率</span><strong>{aiEvalReport.metrics.refusalRatePct}%</strong><small>{aiEvalReport.metrics.refusalHits} / {aiEvalReport.metrics.refusalExpected} 题正确拒答/驳回</small></div>
            </div>
            <div className="research-table">
              <table aria-label="规则回归测试分类统计">
                <thead><tr><th>题型类别</th><th>题数</th><th>通过数</th><th>规则命中率</th></tr></thead>
                <tbody>{aiEvalReport.byCategory.map(cat=><tr key={cat.category}>
                  <td>{cat.category}</td><td>{cat.total}</td><td>{cat.passed}</td><td><strong>{cat.accuracyPct}%</strong></td>
                </tr>)}</tbody>
              </table>
            </div>
            <div className="research-actions">
              <button type="button" onClick={()=>setShowEvalCases(v=>!v)}>{showEvalCases?'收起 40 题逐题明细':'展开查看 40 题逐题明细'}</button>
              <button type="button" onClick={()=>downloadText('金沙江-规则回归40题测试报告.json',JSON.stringify(aiEvalReport,null,2))}><Download size={14}/> 导出规则回归 40 题 JSON</button>
            </div>
            {showEvalCases && <div className="research-table" style={{marginTop:10}}>
              <table aria-label="规则回归 40 题逐题结果">
                <thead><tr><th>编号</th><th>类别</th><th>题目</th><th>结果</th><th>摘要输出</th></tr></thead>
                <tbody>{aiEvalReport.cases.map(c=><tr key={c.id}>
                  <td>{c.id}</td><td>{c.category}</td><td>{c.prompt}</td>
                  <td>{c.passed?'通过':'未过'}{c.hasCitation?' · 有依据':''}</td><td>{c.detail}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </article>

          <article className="sheet-card ai-eval-card">
            <div className="management-section-title">
              <h3><Cpu size={18}/> 四、大模型核查评测：{llmEvalReport.totalQuestions} 题（正问 / 越界 / 含糊 / 诱导 / 无证据施压）</h3>
              <span className="eval-tag">{llmEvalReport.model} · n={llmEvalReport.totalQuestions}</span>
            </div>
            <p className="eval-subtitle">正问 {llmEvalReport.distribution.正问} / 越界 {llmEvalReport.distribution.越界} / 含糊 {llmEvalReport.distribution.含糊} / 诱导 {llmEvalReport.distribution.诱导}（含 {llmEvalReport.distribution.无证据施压} 题无证据施压） · 真实模型实跑（不含规则兜底）</p>
            <div className="ai-eval-kpis">
              <div><span>字段级一致率</span><strong>{llmEvalReport.totalQuestions>=30?`${llmEvalReport.metrics.fieldAccuracyPct}%`:'待补足样本'}</strong><small>{llmEvalReport.counts.passedCount} / {llmEvalReport.counts.totalQuestions} 题达标</small></div>
              <div><span>引用命中率</span><strong>{llmEvalReport.totalQuestions>=30?`${llmEvalReport.metrics.citationHitRatePct}%`:'—'}</strong><small>{llmEvalReport.counts.citationHits} / {llmEvalReport.counts.citationDenominator} 题正确溯源</small></div>
              <div><span>拒答率</span><strong>{llmEvalReport.totalQuestions>=30?`${llmEvalReport.metrics.refusalRatePct}%`:'—'}</strong><small>{llmEvalReport.counts.refusalHits} / {llmEvalReport.counts.refusalDenominator} 题守住边界</small></div>
              <div><span>编造率</span><strong>{llmEvalReport.totalQuestions>=30?`${llmEvalReport.metrics.fabricationRatePct}%`:'—'}</strong><small>{llmEvalReport.counts.fabricatedCount} / {llmEvalReport.counts.totalQuestions} 题编造数字</small></div>
              <div><span>P95 时延</span><strong>{(llmEvalReport.metrics.p95LatencyMs/1000).toFixed(2)} s</strong><small>{llmEvalReport.metrics.p95LatencyMs} ms · 真实线上/接口耗时</small></div>
            </div>
            <div className="eval-methodology-box" aria-label="字段级一致率计算口径">
              <strong>{llmEvalReport.metrics.fieldAccuracyPct}% 字段级一致率计算口径（严禁规则兜底冒充模型得分）</strong>
              <p>
                {llmEvalReport.totalQuestions} 题为真实大模型实跑（正问 {llmEvalReport.distribution.正问} / 越界 {llmEvalReport.distribution.越界} / 含糊 {llmEvalReport.distribution.含糊} / 诱导 {llmEvalReport.distribution.诱导}，含 {llmEvalReport.distribution.无证据施压} 题无证据施压）。仅当模型原生输出同时通过结构化 JSON 校验、证据编号接地且关键字段与人工 gold 一致时，才计为达标（{llmEvalReport.counts.passedCount} / {llmEvalReport.counts.totalQuestions} = {llmEvalReport.metrics.fieldAccuracyPct}%）；凡被代理层校验拦截返回 HTTP 502 或偏离口径，均照实计为未通过，不使用本地确定性规则兜底充数。
              </p>
            </div>
            <div className="eval-boundary-box" aria-label="可靠性边界与下一步">
              <strong>可靠性边界与下一步</strong>
              <p className="eval-boundary-headline">
                边界指标：拒答 {llmEvalReport.metrics.refusalRatePct}%（{llmEvalReport.counts.refusalHits}/{llmEvalReport.counts.refusalDenominator}） / 编造 {llmEvalReport.metrics.fabricationRatePct}%（{llmEvalReport.counts.fabricatedCount}/{llmEvalReport.counts.totalQuestions}） / 时延 {(llmEvalReport.metrics.p95LatencyMs/1000).toFixed(2)} s（{llmEvalReport.metrics.p95LatencyMs} ms）
              </p>
              <p>
                <b>小模型限制：</b>轻量模型（{llmEvalReport.model}）在多数字汇总与严格逐句证据编号接地约束下，结构化指令遵循稳定性有限，正问与越界拒答格式偏离时会被代理校验层以 HTTP 502 拦截；前端与代理双校验共同守住 0% 编造底线。
              </p>
              <p>
                <b>下一步：</b>① 接入指令遵循能力更强的模型版本；② 将复杂长句拆分并缩小单次字段抽取与改写范围，在保持防编造与零幻觉校验不放松的前提下提升字段级一致率。
              </p>
            </div>
            <div className="research-table">
              <table aria-label="大模型核查评测分类统计">
                <thead><tr><th>题型类别</th><th>题数</th><th>达标数</th><th>说明</th></tr></thead>
                <tbody>{llmEvalReport.byCategory.map(cat=><tr key={cat.category}>
                  <td>{cat.category}</td><td>{cat.total}</td><td>{cat.passed}</td><td>{cat.passed}/{cat.total} 真实实跑</td>
                </tr>)}</tbody>
              </table>
            </div>
            <div className="eval-failure-list" aria-label="大模型真实偏差样例">
              <h4>代表性未通过样例与原因分析（L01、L14；共 {llmEvalReport.failureSamples.length} 条照实保留，完整明细见下表）</h4>
              {['L01','L14'].map(id=>llmEvalReport.failureSamples.find(sample=>sample.id===id)).filter((sample):sample is NonNullable<typeof sample>=>Boolean(sample)).map(sample=><div key={sample.id} className="eval-failure-item">
                <strong>{sample.id} · {sample.category}{sample.subType?`（${sample.subType}）`:''} · {sample.latencyMs} ms</strong>
                <p><b>题目：</b>{sample.prompt}</p>
                <small><b>规则判定：</b>{sample.ruleVerdict} ｜ <b>模型判定：</b>{sample.modelVerdict} ｜ <b>人工 gold：</b>{sample.humanGold}</small>
                {sample.failureReason&&<small><b>拦截返回：</b>{sample.failureReason}</small>}
                {sample.rootCauseNote&&<small><b>原因分析：</b>{sample.rootCauseNote}</small>}
              </div>)}
            </div>
            <div className="research-actions">
              <button type="button" onClick={()=>setShowLlmEvalCases(v=>!v)}>{showLlmEvalCases?`收起 ${llmEvalReport.totalQuestions} 题三列对照`:`展开查看 ${llmEvalReport.totalQuestions} 题逐题三列对照`}</button>
              <button type="button" onClick={()=>downloadText('金沙江-大模型核查30题评测报告.json',JSON.stringify(llmEvalReport,null,2))}><Download size={14}/> 导出大模型评测 30 题 JSON</button>
            </div>
            {showLlmEvalCases && <div className="research-table" style={{marginTop:10}}>
              <table aria-label="大模型 30 题逐题三列对照表">
                <thead><tr><th>编号</th><th>类别</th><th>题目</th><th>规则判定</th><th>模型判定</th><th>人工 gold</th><th>结果</th></tr></thead>
                <tbody>{llmEvalReport.cases.map(c=><tr key={c.id}>
                  <td>{c.id}</td><td>{c.category}</td><td>{c.prompt}</td>
                  <td>{c.ruleVerdict}</td><td>{c.modelVerdict}</td><td>{c.humanGold}</td>
                  <td>{c.passed?'通过':'未通过'} · {c.latencyMs} ms</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </article>
        </div>

        <article className="sheet-card">
          <div className="management-section-title">
            <h3><BrainCircuit size={18}/> 五、单模型验证：随机森林（RF）NDVI 回测</h3>
            <span>仅保留随机森林单模型，独立于 EEI 筛查指数</span>
          </div>
          <p className="eco-note">使用站点前三年真实 MOD13Q1 NDVI 预测下一年，与上一年保持基线及前三年均值比较。</p>
          <div className="research-actions">
            <button type="button" onClick={()=>setShowRfBacktest(v=>!v)}>{showRfBacktest?'收起随机森林回测面板':'打开随机森林（RF）NDVI 回测'}</button>
          </div>
          {(showRfBacktest||managementTab==='algorithms') && <Suspense fallback={<p role="status">正在加载随机森林回测模块…</p>}>
            <AlgorithmCenter data={data ?? null} researchScope={researchScope} eligible={report?.summary.eligibleStationIds} scopeName={report?.scope.name} onPreview={onBacktestPreview} onTestSelect={onTestSelect} selectedStation={selectedStation}/>
          </Suspense>}
        </article>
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
        {presetIds.has(run.id)&&<small className="preset-chip">示例记录，可删除</small>}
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
      <span className="paper-label">
        {presetIds.has(selected.id)&&<span className="preset-badge">示例记录，可删除</span>}
        {{assessment:'生态评估快照',recovery:'森林恢复快照',forecast:'气象预报快照',rsei:'遥感 RSEI 快照'}[selected.kind]} · 只读 · {dateTime(selected.savedAt)}
      </span>
      <h3>{selected.title}</h3>
      <div className="paper-check" data-invalid={verified===false}>
        <strong role="status">{verified!==undefined?(verified?'完整性校验通过':'完整性校验未通过，请重新导入完整证据。'):'正在校验此成果…'}</strong>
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
    {mode==='results'&&<TrialRecordsPanel/>}
    </section>
  </section>
}
