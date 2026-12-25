import { useRef, useState } from 'react'
import type { AssessmentReport, MetricValues } from './ecology-types'
import { downloadText } from './assessment-export'
import {pairedInputs, pairedMetric, stationPairs} from './station-comparison'
import {useStationOrder} from './StationOrder'
import './assessment-visual.css'

const number=(value:number|null|undefined,digits=4)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})
const metricDigits=(id?:string)=>id && ['eei','risk','water','carbon','temp','precip'].includes(id)?2:3
const signed=(value:number|null|undefined)=>(value!=null && value>0?'+':'')+number(value)
const parts={
  habitat:'生境质量',biodiversity:'生物多样性',water:'水源涵养',soil:'土壤保持',
  climate:'气候调节',resilience:'生态韧性',esv:'生态服务价值',disturbance:'低干扰'
}
const mainMetrics=['eei','risk','carbon','fvc']
export function AssessmentPairChart({report,selected,onSelect,exportable=false,metric:requested,onMetric}:{
  report:AssessmentReport;selected?:string|null;onSelect?:(id:string)=>void;exportable?:boolean;metric?:string;onMetric?:(id:string)=>void
}) {
  const [localMetric,setMetric]=useState('eei')
  const [order,setOrder]=useState('size')
  const metrics=[...pairedInputs,...report.metricDefinitions]
  const active=pairedMetric(requested??localMetric)
  const definition=metrics.find(row=>row.id===active)??metrics.find(row=>row.id==='eei')
  const metric=definition?.id??'eei'
  const table=useRef<HTMLTableElement>(null)
  const comparison=report.comparison
  if(!comparison)return <p role="status">选择对照年份后查看共同站点。</p>
  if(!comparison.count)return <p role="status">{comparison.failureReason ?? '两期共同有效站点为 0。'}</p>
  if(!comparison.stations?.length)return <p>当前成果保留两期汇总。逐站数据请在两期变化中重新计算。</p>
  const rows=stationPairs(report,metric).sort((a,b)=>{
    if(order==='decline')return a.change-b.change
    if(order==='rise')return b.change-a.change
    if(order==='flag' && a.flagged!==b.flagged)return Number(b.flagged)-Number(a.flagged)
    return Math.abs(b.change)-Math.abs(a.change)
  })
  const increases=rows.filter(row=>row.change>0).length
  const decreases=rows.filter(row=>row.change<0).length
  const minimum=Math.min(...rows.flatMap(row=>[row.before,row.after])),maximum=Math.max(...rows.flatMap(row=>[row.before,row.after]))
  const maxDelta=Math.max(...rows.map(row=>Math.abs(row.change))) || 1
  const position=(value:number)=>minimum===maximum?50:3+94*(value-minimum)/(maximum-minimum)
  const exportChart=()=>{
    if(!table.current)return
    const caption=document.createElement('p')
    caption.textContent=[report.scope.name,definition?.name,definition?.unit,comparison.year+' → '+(report.year ?? '台账'),
      '指标共同值 '+rows.length+' 站',report.method,'运行 '+report.run.id,'SHA-256 '+report.run.sha256].join(' · ')
    downloadText('金沙江-两期图表-'+report.run.id+'-'+metric+'.html',`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>金沙江两期共同站点对照</title>
<style>
body{font:14px system-ui,sans-serif;color:#193640;margin:32px auto;max-width:1100px;padding:0 16px}
p{overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{border-bottom:1px solid #bdcbd0;padding:8px;text-align:right}th:first-child{text-align:left}
.pair-track,.delta-track{display:block;position:relative;min-width:42px;height:12px;background:#ecf1f2}
.pair-dot,.pair-key{width:8px;height:8px;border-radius:50%;display:inline-block}
.pair-dot{position:absolute;top:2px;margin-left:-4px}.before{background:#b37032}.after{background:#167f72}
.pair-link,.delta-track i{position:absolute;height:3px;top:5px;background:#357e7c}
.delta-track i{left:50%;top:3px;height:6px}.delta-track i[data-negative=true]{left:auto;right:50%;background:#b37032}
</style>
<h1>金沙江两期共同站点对照</h1>${caption.outerHTML}
${table.current.outerHTML}</html>`,'text/html;charset=UTF-8')
  }
  return <>
    <div className="assessment-plot-heading">
      <label>指标<select aria-label="两期图表指标" value={metric} onChange={event=>(onMetric??setMetric)(event.target.value)}>
        {metrics.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>排序<select aria-label="两期站点排序" value={order} onChange={event=>setOrder(event.target.value)}>
        <option value="size">变化幅度</option><option value="decline">降幅优先</option><option value="rise">增幅优先</option><option value="flag">复核优先</option>
      </select></label>
      {exportable && <button type="button" disabled={!rows.length} onClick={exportChart}>可编辑图表 HTML</button>}
    </div>
    {active!==metric && <p role="status">该指标没有两期评估序列，当前展示 EEI。原指标可在历年变化中查看。</p>}
    {!!rows.length && <p className="pair-reading" aria-live="polite">
      <strong>{definition?.name} · {definition?.unit}</strong>　{rows.length} 站有共同值　上升 {increases}　下降 {decreases}　持平 {rows.length-increases-decreases}
    </p>}
    {!rows.length?<p role="status">该指标没有两期共同值。请选择其他指标。</p>:
    <div className="assessment-plot-scroll"><table ref={table} aria-label="两期共同站点对照"><thead><tr>
      <th scope="col">站点</th><th scope="col"><i className="pair-key before"/>{comparison.year}</th>
      <th scope="col">共同值域 {number(minimum)}–{number(maximum)}</th>
      <th scope="col"><i className="pair-key after"/>{report.year ?? '台账'}</th><th scope="col">差值</th>
    </tr></thead><tbody>{rows.map(row=><tr key={row.id} data-selected={selected===row.id}>
      <th scope="row">{onSelect?<button type="button" aria-pressed={selected===row.id} onClick={()=>onSelect(row.id)} title="查看本站输入与评估依据">{row.name}</button>:row.name}
        {row.flagged && <small className="pair-check">需复核</small>}
      </th>
      <td>{number(row.before,metricDigits(metric))}</td><td><span className="pair-track" aria-hidden="true">
        <i className="pair-link" style={{left:Math.min(position(row.before),position(row.after))+'%',width:Math.abs(position(row.after)-position(row.before))+'%'}}/>
        <i className="pair-dot before" style={{left:position(row.before)+'%'}}/><i className="pair-dot after" style={{left:position(row.after)+'%'}}/>
      </span></td><td>{number(row.after,metricDigits(metric))}</td><td><span className="delta-track" aria-hidden="true">
        <i data-negative={row.change<0} style={{width:Math.abs(row.change)/maxDelta*50+'%'}}/>
      </span>{signed(Number(row.change.toFixed(metricDigits(metric))))}</td>
    </tr>)}</tbody></table></div>}
  </>
}

export function AssessmentVisual({task,report,selected,onSelect,metric,onMetric}:{
  task:'current'|'change'|'sensitivity';report:AssessmentReport;selected:string|null;onSelect:(id:string)=>void;metric:string;onMetric:(id:string)=>void
}) {
  const order=useStationOrder<'eei'|'ndvi'>('eei')
  if(task==='change')return <section className="assessment-visual" aria-label="两期变化图">
    <AssessmentPairChart report={report} selected={selected} onSelect={onSelect} metric={metric} onMetric={onMetric}/>
    <p>差值为本期减对照期。标有「复核」的站点有输入或变化提示，点击站名可查看依据。</p>
  </section>
  if(task==='sensitivity')return <ScenarioChart report={report} selected={selected}/>
  const station=report.stations.find(row=>row.id===selected)
  const complete=report.stations.filter(row=>row.eeiContributions)
  const contributions=station?.eeiContributions ?? (complete.length && complete.length===report.stations.length?
    Object.fromEntries(Object.keys(parts).map(id=>[id,complete.reduce((sum,row)=>sum+(row.eeiContributions?.[id] ?? 0),0)/complete.length])):null)
  const total=contributions?Object.values(contributions).reduce((sum,value)=>sum+value,0):0
  const ordered=order.ordered(report.stations,(row,key)=>key==='eei'?row.metrics.eei:row.ndvi)
  const maximum=Math.max(1,...ordered.map(item=>item.metrics.eei??0))
  return <section className="assessment-visual annual-ranking" aria-label="年度站点分布">
    <p className="eco-note">说明：下方“EEI 生态筛查指数”与“综合生态风险敏感性”为两套独立指标，维度不同、不构成因果关系，排序方向可能相反。</p>
    {!!ordered.length && <div className="assessment-plot-scroll"><table aria-label="年度站点排序">
      <thead><tr><th>站点</th>{order.heading('eei','EEI 生态筛查指数（分）')}<th>0 – {number(maximum)} 分</th><th>综合生态风险敏感性（独立指标，不构成因果）</th>{order.heading('ndvi','NDVI')}</tr></thead><tbody>
      {ordered.map(row=><tr key={row.id} data-selected={selected===row.id}>
        <th scope="row"><button type="button" aria-pressed={selected===row.id} onClick={()=>onSelect(row.id)}>{row.name}</button></th>
        <td>{number(row.metrics.eei,2)}</td><td><span className="contribution-track" aria-hidden="true"><i style={{width:100*(row.metrics.eei??0)/maximum+'%'}}/></span></td>
        <td>{row.riskLevel}（{number(row.metrics.risk,2)}）</td><td>{number(row.ndvi,3)}</td>
      </tr>)}
    </tbody></table></div>}
    <details className="station-eei" open={ordered.length===1||undefined}>
    <summary>EEI 生态筛查指数说明与分解 · {station?.name ?? '有效站点等权均值'}</summary>
    <p>EEI 为项目筛查指数，无固定 100 分上限。<span className="eei-bar-note">条长从 0 起算。</span>NDVI 不进入综合指数。</p>
    {!contributions?<p role="status">当前范围没有可分解的 EEI。</p>:<>
      <p>八项贡献合计 {number(total)} 分 · 子流域覆盖 {report.summary.sampledBasins}/{report.summary.totalBasins}</p>
      <div className="assessment-plot-scroll contribution-rows"><table aria-label="EEI 贡献瀑布"><thead><tr><th>模型分量</th><th>贡献（分）</th><th>加总进度</th></tr></thead><tbody>
        {Object.entries(parts).map(([id,label],index)=>{
          const value=contributions[id],start=Object.values(contributions).slice(0,index).reduce((sum,current)=>sum+current,0)
          return <tr key={id}><th scope="row">{label}</th><td>{number(value)}</td><td><span className="contribution-track">
            <i style={{left:100*start/(total || 1)+'%',width:100*value/(total || 1)+'%'}}/></span></td></tr>
        })}
      </tbody></table></div>
    </>}
    </details>
  </section>
}

function ScenarioChart({report,selected}:{report:AssessmentReport;selected:string|null}) {
  const scenario=report.scenarioMatrix?.find(row=>row.id===report.scenario.id)
  const baseline=report.scenarioMatrix?.find(row=>row.id==='baseline')
  const station=report.stations.find(row=>row.id===selected)
  const inputs=station?.baselineInputs
  const show=(values:MetricValues|null|undefined,id:string)=>number(values?.[id])
  return <details open className="assessment-visual">
    <summary>基准与情景变化 · {report.scenario.name}</summary>
    <p>{report.scenario.description} · 同年同范围 {report.summary.count} 站</p>
    <div className="assessment-plot-scroll"><table aria-label="同范围情景差值矩阵">
      <thead><tr><th scope="col">情景</th>{mainMetrics.map(id=><th scope="col" key={id}>{report.metricDefinitions.find(item=>item.id===id)?.name ?? id}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">基准值</th>{mainMetrics.map(id=><td key={id}>{show(baseline?.means,id)}</td>)}</tr>
        <tr><th scope="row">{report.scenario.name}结果</th>{mainMetrics.map(id=><td key={id}>{show(scenario?.means,id)}</td>)}</tr>
        {report.scenarioMatrix?.map(row=><tr key={row.id} data-selected={row.id===report.scenario.id}><th scope="row">{row.name} Δ</th>
          {mainMetrics.map(id=><td key={id} className={(row.delta?.[id] ?? 0)<0?'impact-down':(row.delta?.[id] ?? 0)>0?'impact-up':''}>{signed(row.delta?.[id])}</td>)}</tr>)}
      </tbody>
    </table></div>
    {station && inputs && <p>{station.name} · 气温 {number(inputs.temp)} → {number(station.inputs.temp)} °C · 降水 {number(inputs.precip)} → {number(station.inputs.precip)} mm
      {Object.keys(inputs.cover).filter(key=>inputs.cover[key]!==station.inputs.cover[key]).map(key=>
        <span key={key}> · {key} {signed((station.inputs.cover[key]-inputs.cover[key])*100)} 个百分点</span>)}</p>}
  </details>
}
