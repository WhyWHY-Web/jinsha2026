import { lazy,Suspense,useEffect,useRef,useState } from 'react'
import { Database,Download,FileCheck2,FolderOpen,History,Layers3,RefreshCw,Satellite,SlidersHorizontal,Upload } from 'lucide-react'
import type { AssessmentReport } from './ecology-types'
import type { Scene } from './data'
import type { LiveStatus,ObservationSnapshot } from '../server/live-types'
import { dateTime,freshnessNames } from './live-state'
import { assessmentComparisonCsv,assessmentComparisonNote,assessmentCsv,assessmentMeans,assessmentRows,downloadText } from './assessment-export'
import { ClimateInputEvidence } from './ClimateInputEvidence'
import { assessmentEvidenceUrl,removeRun,savedRuns,saveRun,verifySaved,type SavedRun } from './saved-runs'
import { forecastUsable } from '../server/forecast-model'
import { downloadForecastCsv,forecastNumber,forecastRows } from './forecast-export'
import './data-management.css'
const ConnectionWorkspace=lazy(()=>import('./ConnectionWorkspace').then(module=>({default:module.ConnectionWorkspace})))
const FieldDataPanel=lazy(()=>import('./FieldDataPanel').then(module=>({default:module.FieldDataPanel})))

const fmt=(value:number|null|undefined,digits=4)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const managementTabs=[{id:'sources',name:'来源与更新',description:'确认每份资料来自哪里、覆盖何时，以及是否需要更新。',icon:Database},{id:'observations',name:'气象观测',description:'逐站核对 NOAA 气温、降水与各自的观测日期。',icon:Layers3},{id:'remote',name:'遥感处理',description:'选择小范围区域，计算真实 Sentinel-2 NDVI 并查看覆盖率。',icon:Satellite},{id:'field',name:'现场资料',description:'下载模板、预览并导入真实传感器或无人机统计资料。',icon:Upload},{id:'methods',name:'方法与专题',description:'读懂模型定义、适用范围，并查阅历史研究专题。',icon:FileCheck2},{id:'history',name:'采集记录',description:'检查资料更新的执行结果和失败原因。',icon:History}] as const
const observationFreshness=(date:string|undefined)=>{
  if(!date)return '缺测'
  const age=Date.now()-Date.parse(date)
  return !Number.isFinite(age) || age< -86_400_000?'时间待核查':age<72*3_600_000?'近三日有资料':'源端延迟'
}
export function ResearchCenter({mode,status,error,report,onNavigate,onRefresh,onCorrection}: {
  mode:'methods'|'results';status:LiveStatus|null;error:string;report:AssessmentReport|null;
  onNavigate:(scene:Scene)=>void;onRefresh:()=>Promise<void>;onCorrection?:()=>void
}) {
  const [managementTab,setManagementTab]=useState<(typeof managementTabs)[number]['id']>('sources')
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[runs,setRuns]=useState<SavedRun[]>([])
  const [selectedId,setSelectedId]=useState(''),[observations,setObservations]=useState<ObservationSnapshot|null>(null)
  const [observationError,setObservationError]=useState('')
  const [loadingRuns,setLoadingRuns]=useState(mode==='results')
  const detail=useRef<HTMLDivElement>(null)
  const selected=runs.find(run=>run.id===selectedId) ?? runs[0]
  const savedAssessment=selected?.kind==='assessment' ? selected.report : null
  const savedMeans=savedAssessment ? assessmentMeans(savedAssessment) : null
  useEffect(()=>{
    if(mode!=='results')return
    let active=true
    savedRuns().then(value=>{if(active)setRuns(value)}).catch(error=>{if(active)setMessage(String(error.message))})
      .finally(()=>{if(active)setLoadingRuns(false)})
    return ()=>{active=false}
  },[mode])
  const lastSuccess=status?.sources.find(source=>source.id==='ghcn')?.lastSuccessAt
  useEffect(()=>{
    if(mode!=='methods')return
    const controller=new AbortController()
    fetch('/api/live/observations',{signal:controller.signal}).then(async response=>{
      if(!response.ok)throw new Error('近期观测暂不可读取')
      const value=await response.json();if(!controller.signal.aborted){setObservations(value.snapshot);setObservationError('')}
    }).catch(error=>{if(!controller.signal.aborted)setObservationError(error.message)})
    return ()=>controller.abort()
  },[mode,lastSuccess])
  async function refresh() {
    if(busy)return
    setBusy(true);setMessage('')
    try{await onRefresh();setMessage('检查已提交，采集在后台继续。静态网站需重新发布快照。')}
    catch(error){setMessage(String((error as Error).message))}finally{setBusy(false)}
  }
  async function importRun(file?:File) {
    if(!file)return
    try {
      if(file.size>8_000_000)throw new Error('证据文件超过 8 MB')
      const value=JSON.parse(await file.text()) as SavedRun
      if(!await verifySaved(value))throw new Error('证据格式或 SHA-256 校验未通过')
      await saveRun(value);setRuns(await savedRuns());setSelectedId(value.id);setMessage('证据完整性校验通过，已导入原始快照。')
    }catch(error){setMessage(String((error as Error).message))}
  }
  async function deleteRun(id:string) {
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
      else if(run.analysis) {
        const scope=run.selection.scopeName ?? run.selection.scope
        await exportPdf({element:detail.current,topic:'已保存气象预报',station:scope,year:run.analysis.day || '全部剩余时段',metric:'气象驱动',
          rows:forecastRows(run.snapshot,scope,run.analysis),method:run.analysis.windowNote,source:'Open-Meteo · SHA-256 '+run.id,url:run.viewUrl})
      }
      setMessage('原始成果 PDF 已导出')
    }catch(error){setMessage(String((error as Error).message))}finally{setBusy(false)}
  }
  return <section className={'workspace-sheet'+(mode==='methods'?' data-management':'')} aria-label={mode==='methods'?'数据管理':'成果中心'}>
    <header className="sheet-heading"><div><span className="eyebrow">JINSHA · RESEARCH WORKSPACE</span><h2>{mode==='methods'?'数据管理':'成果中心'}</h2>
      <p>{mode==='methods'?'核对来源与时间，处理质量问题，让每次评估都有依据。':'保存完整输入与结果；历史快照保留原数值，重新计算会生成独立运行。'}</p></div>
      {mode==='methods'?<div className="management-actions"><button type="button" onClick={()=>onCorrection?onCorrection():onNavigate('ecology')}><SlidersHorizontal size={16}/>区域修正与复核</button><button type="button" onClick={()=>void refresh()} disabled={busy || status?.collecting || status?.mode==='snapshot'}><RefreshCw size={16}/>{status?.collecting?'后台采集中…':'检查资料更新'}</button></div>:
        <label className="button-label"><Upload size={16}/>导入证据 JSON<input aria-label="导入证据 JSON" type="file" accept="application/json,.json" onChange={event=>{void importRun(event.target.files?.[0]);event.target.value=''}}/></label>}
    </header>
    {(message || error) && <p className="research-notice" role="status">{message || error}</p>}
    {mode==='methods'?<>
      <nav className="management-tabs" aria-label="数据管理内容">{managementTabs.map(tab=><button key={tab.id} type="button" aria-pressed={managementTab===tab.id} onClick={()=>setManagementTab(tab.id)}><tab.icon size={17}/>{tab.name}{tab.id==='history' && <span>{status?.history.length ?? 0}</span>}</button>)}</nav>
      <p className="management-tab-description">{managementTabs.find(tab=>tab.id===managementTab)?.description}</p>
      {managementTab==='remote' && <Suspense fallback={<p role="status">正在读取遥感处理工具…</p>}><ConnectionWorkspace/></Suspense>}
      {managementTab==='field' && <Suspense fallback={<p role="status">正在读取现场资料工具…</p>}><FieldDataPanel/></Suspense>}
      {managementTab==='sources' && <>
      <div className="management-summary"><article><span>已登记数据源</span><strong>{status?.sources.length ?? '—'}<small> 类</small></strong><p>按来源能力分别管理</p></article><article><span>需核查的来源</span><strong>{status?status.sources.filter(source=>['delayed','failed','invalid','missing'].includes(source.state)).length:'—'}<small> 类</small></strong><p>延迟、失败、质检或缺测</p></article><article><span>运行方式</span><strong className="summary-mode">{status?.mode==='snapshot'?'发布快照':status?.mode==='service'?'本机服务':'读取中'}</strong><p>{status?.collecting?'正在后台检查来源':'各源按实际更新周期检查'}</p></article></div>
      <div className="management-section-title"><h3>现有资料来源</h3><span>连接状态与资料时效分别显示</span></div>
      <div className="source-status-grid">{status?.sources.map(source=><article className="source-status-card" key={source.id} data-state={source.state}>
        <div><h3>{source.label}</h3><strong>{freshnessNames[source.state]}</strong></div><p>{source.kind} · {source.version}</p>
        <dl><div><dt>最新观测</dt><dd>{source.observedAt ?? (source.kind==='模型预报'?'不适用':'尚无观测')}</dd></div>
          <div><dt>源起报时间</dt><dd>{dateTime(source.issuedAt)}</dd></div><div><dt>抓取时间</dt><dd>{dateTime(source.retrievedAt)}</dd></div>
          <div><dt>下次检查</dt><dd>{status?.mode==='snapshot'?'需重新发布静态快照':dateTime(source.nextCheckAt)}</dd></div>
          {source.validTo && <div><dt>预报有效至</dt><dd>{dateTime(source.validTo)}</dd></div>}
          {source.coverage && <div><dt>覆盖</dt><dd>{source.coverage.valid}/{source.coverage.total} {source.coverage.unit}</dd></div>}</dl>
        <p>{source.detail}</p><a href={source.sourceUrl} target="_blank" rel="noreferrer">来源与说明</a>
      </article>)}</div>
      {!status && <p className="research-notice" role="status">{error?'暂时无法读取来源状态，请检查本机服务后重试。':'正在读取资料来源与更新状态…'}</p>}
      <p className="research-notice">{status?.mode==='snapshot'?'本网站展示定时发布的离线资料快照；刷新网页不会更新源数据。':'采集由本机 Node 服务执行，关闭网页后继续；退出工作台服务或关闭电脑后停止。需要全天更新时须部署常驻采集节点。'} 实际传感器、水位、水质实时站网：未接入。</p>
      </>}
      {managementTab==='observations' && <>
      <article className="sheet-card"><h3>近期观测 · NOAA 逐站逐变量</h3><p>观测站与二十个研究站为不同站网。无自动空间映射；不据邻站数据改写研究站输入。</p>
        <p>下表显示各变量自己的最新有效日期，各站日期可能不同；不能作为同期排名。采集失败时保留已有值。</p>
        {observationError && <p role="alert">{observationError}</p>}
        {observations?<div className="research-table"><table><thead><tr><th>NOAA 站号 / 名称</th><th>最近日均温</th><th>最近降水</th><th>站内最新日期</th><th>采集 / 质量</th></tr></thead><tbody>{observations.stations.map(station=><tr key={station.id}>
          <td>{station.id}<small>{station.name} · {fmt(station.elevation)} m</small></td><td>{fmt(station.latest.TAVG?.value)} {station.latest.TAVG?.unit ?? '°C'}<small>{station.latest.TAVG?.date ?? '缺测'} · {observationFreshness(station.latest.TAVG?.date)}</small></td>
          <td>{fmt(station.latest.PRCP?.value)} {station.latest.PRCP?.unit ?? 'mm'}<small>{station.latest.PRCP?.date ?? '缺测'} · {observationFreshness(station.latest.PRCP?.date)}</small></td><td>{station.observedAt ?? '缺测'}<small>站内所有变量</small></td>
          <td>{station.error?'采集失败，保留旧值':'已获取资料'}<small>近期质量排除 {station.qualityRejected} 项</small><small>抓取 {dateTime(station.retrievedAt)}</small></td>
        </tr>)}</tbody></table></div>:<p>尚无近期采集快照。后台首次获取后可在这里核对。</p>}
      </article>
      <button type="button" onClick={()=>onCorrection?onCorrection():onNavigate('ecology')}><SlidersHorizontal size={16}/>进入年度输入修正与影响预览</button><p className="management-footnote">当前修正工具支持项目站年度气温与降水；NOAA 日观测作为独立核查资料。</p>
      </>}
      {managementTab==='methods' && <>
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
      {managementTab==='history' && <article className="sheet-card"><h3>最近采集记录 · {status?.history.length ?? 0} 次</h3><p>下列时间为采集事件时间，观测日期请到来源或逐站观测中核对。</p><div className="collection-history">{status?.history.map((entry,index)=><article key={index} data-ok={entry.ok}><div><b>{entry.source}</b><span>{entry.ok?'成功':'失败 / 部分失败'}</span><time>{dateTime(entry.at)}</time></div><p>{entry.detail}</p></article>)}</div>{!status?.history.length && <p>暂无可读取的采集记录。检查资料更新后可在这里查看执行结果。</p>}</article>}
    </>:<div className="results-layout"><aside className="saved-run-list" aria-label="已保存成果">
      {runs.map(run=><button type="button" key={run.id} aria-pressed={selected?.id===run.id} onClick={()=>setSelectedId(run.id)}><FolderOpen size={18}/><span><b>{run.title}</b><small>{dateTime(run.savedAt)}</small></span></button>)}
      {loadingRuns && <p role="status">正在读取保存的成果…</p>}
      {!loadingRuns && !runs.length && <div className="result-empty"><FolderOpen size={32}/><h3>还没有可显示的成果</h3><p>完成评估后保存输入与结果，或导入已有的证据 JSON。</p><button type="button" onClick={()=>onNavigate('ecology')}>开始生态评估</button></div>}
    </aside>{selected && <div ref={detail} className="sheet-card result-detail"><span className="eyebrow">{selected.kind==='assessment'?'生态评估快照':'气象预报快照'}</span><h3>{selected.title}</h3>
      <p>保存时间 {dateTime(selected.savedAt)}</p><p className="run-hash">SHA-256 {selected.id}</p>
      {selected.kind==='assessment'?<><p>{selected.report.summary.spatialSupport}。有效 {selected.report.summary.count}/{selected.report.summary.eligible} 站。{selected.report.modelCard.eeiRange}</p>
        <p>{assessmentComparisonNote(selected.report)}。{selected.report.comparison && selected.report.summary.means && `本期全部有效站 EEI ${fmt(selected.report.summary.means.eei)} 分。`}</p>
        <p>{selected.report.run.hashVersion===2 ? '校验版本 2 · 覆盖报告、分析参数与派生运行 ID' : '旧版校验覆盖报告内容。链接参数未纳入哈希。'}</p>
        <p className="metric-reading-note"><b>如何理解“代理 / 估算”？</b>这些数值由气候、地形和土地覆盖按简化关系推算，用来比较研究站点、检查变化线索；不等于现场实测、物种数量、实际碳储量或灾害概率。</p>
        <div className="saved-key-metrics">{selected.report.metricDefinitions.filter(metric=>['eei','risk','carbon','water'].includes(metric.id)).map(metric=><article key={metric.id}><span>{metric.name}</span><strong>{fmt(savedMeans?.[metric.id],1)}<small>{metric.unit}</small></strong><p>{metric.description}</p></article>)}</div>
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
      </>:<SavedForecastDetail run={selected}/>}
      <div className="research-actions"><button type="button" onClick={()=>downloadText('金沙江-完整证据-'+selected.id.slice(0,12)+'.json',JSON.stringify(selected,null,2))}><Download size={15}/>完整证据 JSON</button>
        {selected.kind==='assessment' && <><button type="button" onClick={()=>downloadText('金沙江-站点-'+selected.id.slice(0,12)+'.csv',assessmentCsv(selected.report),'text/csv;charset=UTF-8')}>本期站点 CSV</button>
          {Boolean(selected.report.comparison?.stations?.length) && <button type="button" onClick={()=>downloadText('金沙江-共同样本-'+selected.id.slice(0,12)+'.csv',assessmentComparisonCsv(selected.report),'text/csv;charset=UTF-8')}>两期共同样本 CSV</button>}
          <button type="button" disabled={busy} onClick={()=>void pdf(selected)}>PDF 简报</button></>}
        {selected.kind==='forecast' && selected.analysis && <><button type="button" onClick={()=>selected.analysis && downloadForecastCsv(selected.snapshot,selected.selection.scopeName ?? selected.selection.scope,selected.analysis)}>逐日 CSV</button><button type="button" disabled={busy} onClick={()=>void pdf(selected)}>PDF 简报</button></>}
        <button type="button" onClick={()=>{
          const view=new URL(selected.viewUrl,window.location.href)
          window.location.search=(selected.kind==='assessment'?assessmentEvidenceUrl(selected.report,view.href):view).search
        }}>{selected.kind==='forecast'?'打开预报分析条件':'按原条件重新查看'}</button>
        <button type="button" onClick={()=>void deleteRun(selected.id)}>移除本地副本</button></div>
      <p className="research-notice">{document.documentElement.dataset.jinshaMode==='public'?'成果保存在本浏览器。':'成果保存在本机用户状态库，切换启动端口后仍可读取。'}下载完整证据 JSON 可跨设备复核；重开原条件时会核对运行哈希。</p>
    </div>}</div>}
  </section>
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
