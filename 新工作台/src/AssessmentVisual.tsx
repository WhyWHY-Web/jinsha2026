import { useRef, useState } from 'react'
import type { AssessmentReport, MetricValues } from './ecology-types'
import { downloadText } from './assessment-export'
import './assessment-visual.css'

const number=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:4})
const signed=(value:number|null|undefined)=>(value!=null && value>0?'+':'')+number(value)
const parts={
  habitat:'生境质量',biodiversity:'生物多样性',water:'水源涵养',soil:'土壤保持',
  climate:'气候调节',resilience:'生态韧性',esv:'生态服务价值',disturbance:'低干扰'
}
const mainMetrics=['eei','risk','carbon','fvc']

export function AssessmentPairChart({report,selected,onSelect,exportable=false}:{
  report:AssessmentReport;selected?:string|null;onSelect?:(id:string)=>void;exportable?:boolean
}) {
  const [metric,setMetric]=useState('eei')
  const table=useRef<HTMLTableElement>(null)
  const comparison=report.comparison
  if(!comparison)return <p role="status">选择对照年份后查看共同站点。</p>
  if(!comparison.count)return <p role="status">{comparison.failureReason ?? '两期共同有效站点为 0。'}</p>
  if(!comparison.stations?.length)return <p>当前成果保留两期汇总。逐站数据请在两期变化中重新计算。</p>
  const definition=report.metricDefinitions.find(item=>item.id===metric)
  const names=new Map(report.stations.map(station=>[station.id,station.name]))
  const rows=comparison.stations.flatMap(row=>{
    const before=row.earlier[metric],after=row.current[metric]
    return before==null || after==null?[]:[{...row,before,after,change:row.delta?.[metric] ?? Number((after-before).toFixed(4))}]
  })
  if(!rows.length)return <p role="status">该指标没有两期共同值。</p>
  const minimum=Math.min(...rows.flatMap(row=>[row.before,row.after])),maximum=Math.max(...rows.flatMap(row=>[row.before,row.after]))
  const maxDelta=Math.max(...rows.map(row=>Math.abs(row.change))) || 1
  const position=(value:number)=>minimum===maximum?50:3+94*(value-minimum)/(maximum-minimum)
  const exportChart=()=>{
    if(!table.current)return
    const caption=document.createElement('p')
    caption.textContent=[report.scope.name,definition?.name,definition?.unit,comparison.year+' → '+(report.year ?? '台账'),
      '两期共同样本 '+comparison.count+' 站',report.method,'运行 '+report.run.id,'SHA-256 '+report.run.sha256].join(' · ')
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
    <div className="assessment-plot-heading"><label>指标 <select aria-label="两期图表指标" value={metric} onChange={event=>setMetric(event.target.value)}>
      {report.metricDefinitions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label><span>共同有效 {comparison.count} 站 · {definition?.unit}</span>
      {exportable && <button type="button" onClick={exportChart}>可编辑图表 HTML</button>}
    </div>
    <div className="assessment-plot-scroll"><table ref={table} aria-label="两期共同站点对照"><thead><tr>
      <th scope="col">站点</th><th scope="col"><i className="pair-key before"/>{comparison.year}</th>
      <th scope="col">共同值域 {number(minimum)}–{number(maximum)}</th>
      <th scope="col"><i className="pair-key after"/>{report.year ?? '台账'}</th><th scope="col">差值</th>
    </tr></thead><tbody>{rows.map(row=><tr key={row.id} data-selected={selected===row.id}>
      <th scope="row">{onSelect?<button type="button" aria-pressed={selected===row.id} onClick={()=>onSelect(row.id)}>{names.get(row.id) ?? row.id}</button>:names.get(row.id) ?? row.id}</th>
      <td>{number(row.before)}</td><td><span className="pair-track" aria-hidden="true">
        <i className="pair-link" style={{left:Math.min(position(row.before),position(row.after))+'%',width:Math.abs(position(row.after)-position(row.before))+'%'}}/>
        <i className="pair-dot before" style={{left:position(row.before)+'%'}}/><i className="pair-dot after" style={{left:position(row.after)+'%'}}/>
      </span></td><td>{number(row.after)}</td><td><span className="delta-track" aria-hidden="true">
        <i data-negative={row.change<0} style={{width:Math.abs(row.change)/maxDelta*50+'%'}}/>
      </span>{signed(row.change)}</td>
    </tr>)}</tbody></table></div>
  </>
}

export function AssessmentVisual({task,report,selected,onSelect}:{
  task:'current'|'change'|'sensitivity';report:AssessmentReport;selected:string|null;onSelect:(id:string)=>void
}) {
  if(task==='change')return <section className="assessment-visual" aria-label="两期变化图"><h3>共同站点 · 两期变化</h3>
    <AssessmentPairChart key={report.run.id} report={report} selected={selected} onSelect={onSelect}/>
  </section>
  if(task==='sensitivity')return <ScenarioChart report={report} selected={selected}/>
  const station=report.stations.find(row=>row.id===selected)
  const complete=report.stations.filter(row=>row.eeiContributions)
  const contributions=station?.eeiContributions ?? (complete.length && complete.length===report.stations.length?
    Object.fromEntries(Object.keys(parts).map(id=>[id,complete.reduce((sum,row)=>sum+(row.eeiContributions?.[id] ?? 0),0)/complete.length])):null)
  const total=contributions?Object.values(contributions).reduce((sum,value)=>sum+value,0):0
  return <details className="assessment-visual">
    <summary>EEI 分量与站点得分 · {station?.name ?? '有效站点等权均值'}</summary>
    {!contributions?<p role="status">当前范围没有可分解的 EEI。</p>:<>
      <p>八项贡献合计 {number(total)} 分 · 子流域覆盖 {report.summary.sampledBasins}/{report.summary.totalBasins}</p>
      <div className="assessment-plot-scroll contribution-rows"><table aria-label="EEI 贡献瀑布"><thead><tr><th>模型分量</th><th>贡献（分）</th><th>加总进度</th></tr></thead><tbody>
        {Object.entries(parts).map(([id,label],index)=>{
          const value=contributions[id],start=Object.values(contributions).slice(0,index).reduce((sum,current)=>sum+current,0)
          return <tr key={id}><th scope="row">{label}</th><td>{number(value)}</td><td><span className="contribution-track">
            <i style={{left:100*start/(total || 1)+'%',width:100*value/(total || 1)+'%'}}/></span></td></tr>
        })}
      </tbody></table></div>
      {report.stations.length>1 && <details className="station-eei"><summary>查看逐站 EEI</summary>
        <div className="assessment-plot-scroll"><table><thead><tr><th>站点</th><th>EEI（分）</th><th>站间分布</th></tr></thead><tbody>
          {report.stations.map(row=><tr key={row.id} data-selected={selected===row.id}><th><button type="button" onClick={()=>onSelect(row.id)}>{row.name}</button></th>
            <td>{number(row.metrics.eei)}</td><td><span className="contribution-track"><i style={{width:100*(row.metrics.eei ?? 0)/Math.max(1,...report.stations.map(item=>item.metrics.eei ?? 0))+'%'}}/></span></td></tr>)}
        </tbody></table></div></details>}
    </>}
  </details>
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
