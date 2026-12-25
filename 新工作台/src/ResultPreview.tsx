import {useEffect,useState} from 'react'
import type {AssessmentReport} from './ecology-types'
import {dateTime} from './live-state'
import {assessmentComparisonNote,assessmentComparisonValues,assessmentMeans} from './assessment-export'
import {ClimateInputEvidence} from './ClimateInputEvidence'
import {AssessmentCoverage} from './AssessmentCoverage'
import {AssessmentPairChart} from './AssessmentVisual'
import {useStationOrder} from './StationOrder'
import {verifySaved,type SavedRun} from './saved-runs'
import {forecastUsable} from '../server/forecast-model'
import {forecastNumber} from './forecast-export'

export const resultNumber=(value:number|null|undefined,digits=4)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})

export function useSnapshotCheck(run:SavedRun|undefined){
  const [check,setCheck]=useState<{run:SavedRun;valid:boolean}>()
  useEffect(()=>{
    if(!run)return
    let active=true
    verifySaved(run).catch(()=>false).then(valid=>{if(active)setCheck({run,valid})})
    return ()=>{active=false}
  },[run])
  return check?.run===run?check?.valid:undefined
}

export function DraftPreview({report,onSave,onAssessment,busy}:{
  report:AssessmentReport;onSave:()=>void;onAssessment:(task?:'current'|'change')=>void;busy:boolean
}){
  const [climate,setClimate]=useState(false)
  const review=report.quality.review
  const order=useStationOrder<'flags'>()
  const counts=new Map(review?.records.map(row=>[row.id,row.flags.length]))
  const rows=order.ordered(report.stations,row=>counts.get(row.id))
  return <article className="sheet-card handoff-preview draft-preview">
    <div className="preview-heading">
      <div>
        <span className="paper-label">当前评估预览 · {report.scenario.name}</span>
        <h3>{report.scope.name} · {report.comparison?report.comparison.year+' → ':''}{report.year??'台账基准'}</h3>
      </div>
      <div className="handoff-actions">
        <button type="button" onClick={()=>onAssessment()}>调整条件并去「生态评估」</button>
        <button className="desk-primary" type="button" disabled={busy||!report.summary.count} onClick={onSave}>保存当前评估</button>
      </div>
    </div>
    <div className="preview-summary">
      <span>有效 {report.summary.count}/{report.summary.eligible} 站</span>
      {review?.year&&<span>{review.flagged} 站有复核提示</span>}
      {report.comparison&&<span>{assessmentComparisonNote(report)}</span>}
      <details><summary>调整分析与归档说明</summary>
        <div className="handoff-actions">
          <button type="button" onClick={()=>onAssessment()}>调整分析条件</button>
          {!report.comparison&&<button type="button" onClick={()=>onAssessment('change')}>两期变化分析</button>}
        </div>
        <p>{document.documentElement.dataset.jinshaMode==='public'?'仅保存在当前浏览器。':'保存在本机用户状态库。'}
        保存并通过完整性校验后，可下载含 JSON、逐站 CSV、复核说明和校验清单的证据包。有共同站点时附两期对照。分享前请核对站点位置与修订记录。</p>
      </details>
    </div>
    {report.comparison?<AssessmentPairChart report={report}/>:<>
      <div className="preview-columns" role="group" aria-label="预览指标">
        <button type="button" aria-pressed={!climate} onClick={()=>setClimate(false)}>评估与植被</button>
        <button type="button" aria-pressed={climate} onClick={()=>setClimate(true)}>气候输入</button>
      </div>
      <div className="research-table preview-table" data-climate={climate}>
        <table aria-label="评估归档预览"><thead><tr><th>站点</th><th>EEI（分）</th><th>NDVI</th><th>年降水（mm）</th><th>年均温（°C）</th>{review?.year&&order.heading('flags','复核提示')}</tr></thead>
        <tbody>{rows.map(row=>{
          const flagged=counts.get(row.id)
          return <tr key={row.id}><th scope="row">{row.name}</th><td>{resultNumber(row.metrics.eei)}</td><td>{resultNumber(row.ndvi)}</td>
            <td>{resultNumber(row.inputs.precip)}</td><td>{resultNumber(row.inputs.temp)}</td>
            {review?.year&&<td data-flagged={!!flagged}>{flagged==null?'—':flagged+' 项'}</td>}
          </tr>
        })}</tbody></table>
      </div>
    </>}
  </article>
}

export function SavedAssessment({selected,runs}:{selected:Extract<SavedRun,{kind:'assessment'}>;runs:SavedRun[]}){
  const [part,setPart]=useState<'overview'|'metrics'|'conditions'>('overview')
  const [compareId,setCompareId]=useState('')
  const savedMeans=assessmentMeans(selected.report)
  const featured=selected.report.metricDefinitions.filter(metric=>['eei','risk','carbon','water'].includes(metric.id))
  const comparisonRuns=runs.filter(run=>run.kind==='assessment' && run.id!==selected.id)
  const against=comparisonRuns.find(run=>run.id===compareId)
  const againstVerified=useSnapshotCheck(against)
  return <>
    <nav className="archive-sections" aria-label="已归档评估内容">
      {([['overview','结果概览'],['metrics','指标与输入'],['conditions','条件与对照']] as const).map(([id,label])=>
        <button key={id} type="button" aria-pressed={part===id} onClick={()=>setPart(id)}>{label}</button>)}
    </nav>
    <div hidden={part!=='overview'}>
      <p>{selected.report.summary.spatialSupport}。有效 {selected.report.summary.count}/{selected.report.summary.eligible} 站。</p>
        {selected.report.comparison&&<p>{assessmentComparisonNote(selected.report)}。{ selected.report.summary.means && `本期全部有效站 EEI ${resultNumber(selected.report.summary.means.eei)} 分。`}</p>}
        <div className="saved-key-metrics">{featured.map(metric=><article key={metric.id}><span>{metric.name}</span><strong>{resultNumber(savedMeans?.[metric.id],1)}<small>{metric.unit}</small></strong></article>)}</div>
        <details className="result-definitions">
          <summary>EEI 计分与指标含义</summary>
          <p>{selected.report.modelCard.eeiRange}</p>
          <dl>{featured.map(metric=><div key={metric.id}><dt>{metric.name}</dt><dd>{metric.description}</dd></div>)}</dl>
        </details>
        {selected.report.comparison && <details open className="saved-metric-details"><summary>查看保存的两期图表</summary><AssessmentPairChart key={selected.id} report={selected.report} exportable/></details>}
        <p className="metric-reading-note">指标根据气候、地形和土地覆盖估算，仅用于站点比较。物种数量、实际碳储量或灾害概率需另行实测和验证。</p>
    </div>
    <div hidden={part!=='metrics'}>
      <details open className="saved-metric-details">
        <summary>全部 {selected.report.metricDefinitions.length} 项指标 · 定义与数值</summary>
        <div className="research-table metric-library">
          <table aria-label="已归档评估指标">
            <thead><tr><th>指标</th><th>{selected.report.comparison?'本期共同样本':'本期值'}</th>
              {selected.report.comparison&&<><th>对照值</th><th>差值</th></>}<th>它表示什么</th><th>输入类型</th>
            </tr></thead>
            <tbody>{selected.report.metricDefinitions.map(metric=><tr key={metric.id}>
              <th scope="row">{metric.name}</th>
              <td className="metric-value">{resultNumber(savedMeans?.[metric.id])} {metric.unit}</td>
              {selected.report.comparison&&<>
                <td className="metric-value"><span>对照 </span>{resultNumber(selected.report.comparison.means?.[metric.id])}</td>
                <td className="metric-value"><span>差值 </span>{resultNumber(selected.report.comparison.delta?.[metric.id])}</td>
              </>}
              <td>{metric.description}</td><td>{metric.inputRole??'参见模型卡'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
        {Boolean(selected.report.stations.length) && <details className="saved-metric-details" key={selected.id}>
          <summary>保存时的气候输入 · {selected.report.stations.length} 站</summary>
          {selected.report.stations.map(station=><details key={station.id}><summary>{station.name} · {station.id}</summary>
            <ClimateInputEvidence climate={station.inputs.climate}/>
            {selected.report.comparison?.stations?.find(pair=>pair.id===station.id)?.inputs?.climate && <details><summary>对照年气候输入</summary>
              <ClimateInputEvidence climate={selected.report.comparison.stations.find(pair=>pair.id===station.id)?.inputs?.climate}/>
            </details>}
          </details>)}
        </details>}
    </div>
    <div hidden={part!=='conditions'}>
        <details open className="saved-metric-details">
          <summary>保存的分析条件与来源</summary>
          <p>运行 {selected.report.run.id} · {selected.report.scope.name} · {selected.report.year ?? '台账基准'} · {selected.report.scenario.name}</p>
          <p>模型 {selected.report.method} · 年度气候 {climateVersions(selected.report)}</p>
          <p>{selected.report.run.hashVersion===2 ? '校验版本 2 · 覆盖报告、分析参数与派生运行 ID' : '旧版校验覆盖报告内容，链接参数未纳入哈希。'}</p>
          {selected.report.run.parameters.bbox && <p>范围坐标 {selected.report.run.parameters.bbox.join('，')}</p>}
          <AssessmentCoverage report={selected.report}/>
        </details>
        {comparisonRuns.length>0 && <details className="saved-metric-details"><summary>比较另一份成果</summary>
          <label className="source-filter">对照成果 <select aria-label="对照成果" value={compareId} onChange={event=>setCompareId(event.target.value)}>
            <option value="">选择成果</option>{comparisonRuns.map(run=><option key={run.id} value={run.id}>{run.title} · {run.id.slice(0,8)}</option>)}
          </select></label>
          {against?.kind==='assessment' && (againstVerified
            ?<RunComparison key={against.id} current={selected.report} earlier={against.report}/>
            :<p role="status">{againstVerified===false?'对照成果完整性核验未通过，无法计算差值。':'正在校验对照成果…'}</p>)}
        </details>}
    </div>
  </>
}

export function SavedRseiDetail({run}:{run:Extract<SavedRun,{kind:'rsei'}>}) {
  const {pair,sensors}=run,area=pair.areas[run.areaId]
  return <>
    <p>{pair.source} · {pair.method} · {pair.mask==='pair'?'两期共同有效覆盖':'各期独立有效覆盖'} · 面积 {resultNumber(area.areaKm2,1)} km²</p>
    <div className="research-table"><table aria-label="保存的 RSEI 双期统计">
      <thead><tr><th>影像期次</th><th>传感器</th><th>RSEI 均值</th><th>有效面积 / 边界面积 km²</th><th>有效像元</th></tr></thead>
      <tbody>{(['start','end'] as const).map(key=>{
        const row=area[key]
        return <tr key={key}><th scope="row">{key==='start'?pair.startYear:pair.endYear}</th><td>{sensors[key]}</td>
          <td>{resultNumber(row.value,6)}</td><td>{resultNumber(row.coverageKm2,1)} / {resultNumber(area.areaKm2,1)}（{resultNumber(area.areaKm2>0?row.coverageKm2/area.areaKm2*100:null,1)}%）</td><td>{resultNumber(row.validPixels,0)}</td></tr>
      })}</tbody></table></div>
    {pair.mask==='pair' && <p>两期共同像元 RSEI 差值 {resultNumber(area.pairedDelta,6)}</p>}
    {area.commonCheck&&<p>{area.commonCheck.years.join('、')} 年共同像元差值 {resultNumber(area.commonCheck.delta,6)}，
      覆盖 {resultNumber(area.commonCheck.coverageKm2,2)} km²。{area.commonCheck.opposite&&'改变覆盖范围后方向相反，暂不判断改善或退化。'}</p>}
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
    ['本期 EEI',resultNumber(assessmentMeans(earlier)?.eei),resultNumber(assessmentMeans(current)?.eei)],
    ['基期 EEI',resultNumber(earlier.comparison?.means?.eei),resultNumber(current.comparison?.means?.eei)],
    ['区间 EEI 变化',resultNumber(earlier.comparison?.delta?.eei),resultNumber(current.comparison?.delta?.eei)],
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
      return <tr key={item.id}><th scope="row">{item.name} · {item.unit}</th><td>{resultNumber(left)}</td><td>{resultNumber(right)}</td><td>{delta!=null && delta>0?'+':''}{resultNumber(delta)}</td></tr>
    })}
  </tbody></table>:<p>两份成果需要匹配的空间范围、参与站点、时段口径、情景与方法才能计算差值。</p>}</div>
}

export function SavedForecastDetail({run}:{run:Extract<SavedRun,{kind:'forecast'}>}) {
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
