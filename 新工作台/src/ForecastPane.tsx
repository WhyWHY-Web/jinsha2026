import { Download,RefreshCw } from 'lucide-react'
import { useState,type ReactNode } from 'react'
import type { Station } from './data'
import type { useEcology } from './ecology-state'
import type { ForecastAnalysis } from '../server/forecast-model'
import type { ForecastStation } from '../server/live-types'
import type { ForecastReply } from './live-state'
import { dateTime,freshnessNames } from './live-state'
import { downloadText } from './assessment-export'
import { downloadForecastCsv } from './forecast-export'
import { PanelHeader } from './PanelHeader'

type Props={side:'left'|'right'|'setup'|'results'|'summary';ecology:ReturnType<typeof useEcology>;stations:Station[];reply:ForecastReply|null;error:boolean;day:string;locked:boolean;onLock:()=>void;
  scoped:ForecastStation[];analysis:ForecastAnalysis|null;usable:boolean;fresh:boolean;
  onDay:(day:string)=>void;onStation:(id:string)=>void;onScope:(scope:string)=>void;onLatest:()=>void;onSave:()=>void;onEvidence:()=>void;onHistory?:()=>void;taskControls?:ReactNode}
const fmt=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:2})

export function ForecastPane({side,ecology,stations,reply,error,day,scoped,analysis,usable,fresh,onDay,onStation,onScope,onLatest,onSave,onEvidence,onHistory,taskControls,locked,onLock}:Props) {
  const snapshot=reply?.snapshot
  const station=scoped.find(row=>row.id===analysis?.stationId)
  const days=analysis?.days ?? []
  const chosen=day?days.find(row=>row.date===day):undefined
  const period=analysis?.period
  const comparison=analysis?.comparison ?? []
  const scopeName=ecology.report?.scope.name ?? '当前范围'
  const hasSelection=days.length>0 && (!day || Boolean(chosen))
  const [chart,setChart]=useState<'precipitation'|'maxTemperature'|'balance'>('precipitation')
  const chartNames={precipitation:'逐日降水',maxTemperature:'最高气温',balance:'P−ET₀ 气象差值'}
  const chartUnit=chart==='maxTemperature'?'°C':'mm'
  const low=Math.min(0,...days.flatMap(row=>row[chart]===null?[]:[row[chart]!])),high=Math.max(0,...days.flatMap(row=>row[chart]===null?[]:[row[chart]!]))
  const span=Math.max(.01,high-low)
  if(side==='summary')return <div className="workspace-summary forecast-summary">
    <b>{scopeName} · 未来气象驱动 · {scoped.length} 个研究格点</b>
    {error && <p role="status">预报补充中，请重新读取批次，或在数据管理检查采集状态。</p>}
    {!usable ? <p role="status">暂无有效预报。批次已过期或资料未就绪，停止计算。<button type="button" onClick={onLatest}>读取最新批次</button></p>:<>
      {!fresh && <p className="research-notice" role="status">当前批次仍在预报有效期内，但抓取时间超过 12 小时。以下内容只读展示，更新批次后才能保存或导出正式证据。</p>}
      {period && <div className="workspace-metrics forecast-period-kpis"><div><span>{day || '全部剩余时段'} · 降水</span><strong>{fmt(period.precipitation)}</strong><small>mm · 有效 {period.precipitationCount}/{period.hours}h</small></div><div><span>参考蒸散 ET₀</span><strong>{fmt(period.et0)}</strong><small>mm · 有效 {period.et0Count}/{period.hours}h</small></div><div><span>累计 P−ET₀</span><strong>{fmt(period.balance)}</strong><small>mm · 气象供需差值</small></div><div><span>最高气温</span><strong>{fmt(period.maxTemperature)}</strong><small>°C · 有效 {period.temperatureCount}/{period.instantCount} 个采样</small></div></div>}
      <div className="forecast-period-controls"><label>查看格点<select disabled={!station} value={station?.id ?? ''} onChange={event=>onStation(event.target.value)}>{!station && <option value="">无覆盖</option>}{scoped.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><button type="button" onClick={onLatest}>{locked?'解除锁定，跟随最新':'读取最新批次'}</button>{!locked && <button type="button" disabled={!fresh} onClick={onLock}>锁定本批次</button>}</div>
      {!station && <p>该范围没有研究格点，不能外推预报。</p>}
      {day && !chosen && <p role="alert">所选日期不在本批次剩余有效时段内，请重新选择。</p>}
      <p>{locked?'已锁定批次':'跟随最新发布批次'} · 计算 {dateTime(analysis?.asOf)} · 有效至 {dateTime(snapshot?.validTo)}。</p>
    </>}
  </div>
  if(side!=='right')return <>
    {side!=='results' && <section className="hud research-card"><PanelHeader title="预报分析条件" tag="模型预报"/><div className="research-content">
      {taskControls}
      <p>先检查天气变化，再结合植被、地形和现场资料核查。生态胁迫模型仍待校准。</p>
      <label>分析范围<select aria-label="预报分析范围" value={ecology.activeScope} onChange={event=>onScope(event.target.value)}>
        {ecology.options?.regions.map(region=><option key={region.id} value={region.id}>{region.name} · {region.count} 站</option>)}
        {ecology.activeScope==='bbox' && <option value="bbox">当前框选范围</option>}
        {ecology.activeScope==='stations' && <option value="stations">{scopeName}</option>}
        <optgroup label="研究站点">{stations.map(row=><option key={row.id} value={'station:'+row.id}>{row.name}</option>)}</optgroup>
      </select></label>
      <button type="button" onClick={onLatest}><RefreshCw size={14}/>{locked?'解除锁定，跟随最新':'重新检查最新批次'}</button>
      {!locked && <button type="button" disabled={!usable} onClick={onLock}>锁定当前批次</button>}
      {error && <p className="research-notice" role="status">预报服务补充中，可到数据与方法检查采集状态。</p>}
      {!snapshot && <p className="research-notice" role="status">暂无有效预测资料。首次采集可能需要约一分钟；断网时请检查网络并在数据与方法重试。</p>}
      {snapshot && !usable && <p className="research-notice" role="status">该批次已过期，停止展示未来压力。仍可导出原始快照作复核，请获取新的有效批次。</p>}
      {snapshot && <dl><div><dt>抓取时间</dt><dd>{dateTime(snapshot.retrievedAt)}</dd></div>
        <div><dt>源起报时间</dt><dd>源接口未提供</dd></div><div><dt>有效期</dt><dd>{dateTime(snapshot.validFrom)} 至 {dateTime(snapshot.validTo)}</dd></div>
        <div><dt>当前来源 / 本批次</dt><dd>{reply.sourceStatus ? freshnessNames[reply.sourceStatus.state] : '离线快照'} · {fresh?'可保存':'只读回看'}</dd></div></dl>}
    </div></section>}
    {side!=='setup' && usable && <section className="hud research-card"><PanelHeader title="逐日驱动证据" tag={scoped.length+' 个研究格点'}/><div className="research-content">
      {!station ? <p>该范围没有研究格点，不能外推预报。请改选有资料的站点或区域。</p> : <>
        <div className="forecast-chart-heading"><div role="group" aria-label="预测图表指标">{(['precipitation','maxTemperature','balance'] as const).map(key=><button key={key} type="button" aria-pressed={chart===key} onClick={()=>setChart(key)}>{chartNames[key]}</button>)}</div><button type="button" disabled={!hasSelection} onClick={()=>snapshot && analysis && downloadForecastCsv(snapshot,scopeName,analysis)}><Download size={14}/>导出逐日 CSV</button></div>
        <p className="forecast-chart-caption">{station.name} · {chartNames[chart]}（{chartUnit}）。{analysis?.windowNote}</p>
        <div className="forecast-bar-chart" aria-label={chartNames[chart]+'交互图表'}>{days.map(row=>{
          const value=row[chart],count=chart==='maxTemperature'?row.temperatureCount+' 个采样':row.hours+' 小时'
          return <button key={row.date} type="button" aria-pressed={day===row.date} aria-label={'选择 '+row.date+'，'+chartNames[chart]+' '+fmt(value)+' '+chartUnit+'，'+count} onClick={()=>onDay(day===row.date?'':row.date)}><b>{fmt(value)}</b><span className="forecast-bar-plot"><i className="forecast-bar-zero" style={{bottom:-low/span*100+'%'}}/>{value!==null && <i className={'forecast-bar-value'+(value<0?' negative':'')} style={{height:Math.abs(value)/span*100+'%',bottom:(value>=0?-low:value-low)/span*100+'%'}}/>}{value===null && <em>缺测</em>}</span><small>{row.date.slice(5)}</small><small>{count}</small></button>
        })}</div>
        {day && !chosen && <p className="research-notice" role="status">所选日期不在本批次的剩余有效时段内，请选择下方日期。未自动替换成其他日期。</p>}
        <div className="forecast-selection-control"><button type="button" aria-pressed={!day} onClick={()=>onDay('')}>查看全部剩余时段</button><span>{day?'已选择 '+day:'图表显示全部剩余有效日期'} · 点击图柱查看当天，再次点击取消。</span></div>
        {chosen && <><h3>{station.name} · {chosen.date}</h3><dl>
          <div><dt>最高气温（{chosen.temperatureCount}/{chosen.instantCount} 个采样）</dt><dd>{fmt(chosen.maxTemperature)} °C</dd></div><div><dt>降水 / 参考蒸散 ET₀</dt><dd>{fmt(chosen.precipitation)} / {fmt(chosen.et0)} mm</dd></div>
          <div><dt>P−ET₀ 气象差值</dt><dd>{fmt(chosen.balance)} mm</dd></div><div><dt>最大 VPD（{chosen.vpdCount}/{chosen.instantCount} 个采样）</dt><dd>{fmt(chosen.maxVpd)} kPa</dd></div>
        </dl><p className="research-notice">{chosen.hours<24?'当日仅含尚有效的部分小时。':'当日含 24 小时。'}缺测不补零；P−ET₀ 为负仅提示需核查的水分线索。</p></>}
        <details className="forecast-raw-days"><summary>逐日数据与完整性 · {days.length} 个有效日期</summary><div className="research-table"><table><thead><tr><th>北京时间</th><th>累计小时</th><th>最高 / 最低气温 °C</th><th>气温采样</th><th>降水 mm</th><th>ET₀ mm</th><th>P−ET₀ mm</th><th>降水 / ET₀ 有效小时</th></tr></thead><tbody>{days.map(row=><tr key={row.date}><td><button type="button" onClick={()=>onDay(row.date)}>{row.date}</button></td><td>{row.hours}</td><td>{fmt(row.maxTemperature)} / {fmt(row.minTemperature)}</td><td>{row.temperatureCount}/{row.instantCount}</td><td>{fmt(row.precipitation)}</td><td>{fmt(row.et0)}</td><td>{fmt(row.balance)}</td><td>{row.precipitationCount} / {row.et0Count}</td></tr>)}</tbody></table></div></details>
        <p className="metric-reading-note"><b>怎样用于生态核查？</b>P−ET₀ 越负，表示本时段模型降水相对参考蒸散越少，可优先核查土壤水分与植被状态。它没有包含径流、土壤储水和灌溉，不能单独判定干旱或生态损害。</p>
      </>}
    </div></section>}
    {side==='results' && usable && <section className="hud research-card"><PanelHeader title="范围内格点对比 · 水分线索" tag={day || '全部剩余有效时段'}/><div className="research-content"><p>按共同时间窗内的 P−ET₀ 从低到高排列，缺测置后。点击格点名称查看逐日明细。</p><div className="research-table forecast-comparison"><table><thead><tr><th>研究格点</th><th>共同累计小时</th><th>降水 mm</th><th>ET₀ mm</th><th>P−ET₀ mm</th><th>最高温 °C</th><th>气温采样</th></tr></thead><tbody>{comparison.map(row=><tr key={row.id}><td><button type="button" aria-pressed={row.id===station?.id} onClick={()=>onStation(row.id)}>{row.name}</button></td><td>{row.hours}</td><td>{fmt(row.precipitation)}</td><td>{fmt(row.et0)}</td><td>{fmt(row.balance)}</td><td>{fmt(row.maxTemperature)}</td><td>{row.temperatureCount}/{row.instantCount}</td></tr>)}</tbody></table></div>{scoped.length<2 && <p>切换顶部分析范围为“全流域站点”或一个区域，可比较多个格点。</p>}
      {analysis && days.length>0 && <details className="forecast-raw-days"><summary>地点 × 日期 · 共同有效小时</summary>
        <p>{chart==='balance'?'P−ET₀ 气象差值':'降水'} mm。每格同时显示变量有效小时及窗口小时。</p>
        <div className="research-table forecast-comparison"><table aria-label="格点逐日气象矩阵"><thead>
          <tr><th>研究格点</th>{days.map(row=><th key={row.date}><button type="button" aria-pressed={row.date===day} onClick={()=>onDay(row.date)}>{row.date.slice(5)}</button></th>)}</tr>
        </thead><tbody>{analysis.dailyComparison.map(row=><tr key={row.id}><th scope="row">{row.name}</th>{row.days.map(item=>{
          const value=chart==='balance'?item.balance:item.precipitation
          const hours=chart==='balance'?item.precipitationCount+' / '+item.et0Count:item.precipitationCount
          return <td key={item.date}><button type="button" aria-pressed={row.id===station?.id && day===item.date} onClick={()=>{onStation(row.id);onDay(item.date)}}>
            {fmt(value)}<small>{hours} / {item.hours} h</small></button></td>
        })}</tr>)}</tbody></table></div>
      </details>}
    </div></section>}
    {side==='results' && !usable && <section className="hud research-card"><PanelHeader title="历史快照与预报停展说明" tag="已停止展示未来压力"/><div className="research-content">
      <h3>当前发布的未来七天气象批次已过有效期，已按口径规范自动停展</h3>
      <p>{snapshot?`该发布快照有效期为 ${dateTime(snapshot.validFrom)} 至 ${dateTime(snapshot.validTo)}（抓取于 ${dateTime(snapshot.retrievedAt)}）。公开快照不会把过期预报伪装为“最新实况”。`:'当前尚未读取到有效七天预报批次。'}</p>
      <div className="research-actions">
        {onHistory && <button type="button" onClick={onHistory}>切换至 2015–2025 年历史生态评估</button>}
        <button type="button" onClick={onLatest}><RefreshCw size={14}/>检查最新批次</button>
        {snapshot && <button type="button" onClick={()=>downloadText('金沙江-气象原始批次-'+snapshot.id+'.json',JSON.stringify(snapshot,null,2))}><Download size={14}/>导出原始归档快照</button>}
      </div>
    </div></section>}
  </>
  return <>
    <section className="hud research-card"><PanelHeader title="模型与适用边界" tag="研究试验"/><div className="research-content">
      <h3>气象驱动已接入，生态风险待验证</h3>
      <p>目前提供确定性天气预报与驱动差值，不输出火灾、滑坡或植被死亡概率。尚无独立时间隔离回测结果，不显示准确率。</p>
      {snapshot && <><p>{snapshot.productVersion}</p><p>批次 <code>{snapshot.id}</code>；{locked?'当前已锁定，可解除锁定跟随新资料。':'当前跟随最新发布批次；保存成果后保留本次完整证据。'}</p><ul>{snapshot.notes.map(note=><li key={note}>{note}</li>)}</ul></>}
      <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo 数据与变量说明</a>
    </div></section>
    <section className="hud research-card"><PanelHeader title="生成研究核查清单"/><div className="research-content">
      <p>核查对象：{station?.name ?? ecology.report?.scope.name ?? '当前范围'}。有效日期：{chosen?.date ?? (usable && station?'全部剩余有效时段':'尚无有效时段')}。</p>
      <ul><li>对照实测雨量、温湿度与站点海拔，检查格点偏差。</li><li>采集土壤含水量、林冠状态及照片，核对水分线索。</li><li>有明显降水时，叠加坡地背景并核对现场；不据此判定滑坡。</li></ul>
      {station && <p>实际模型格点：{station.grid.lon.toFixed(3)}°E，{station.grid.lat.toFixed(3)}°N；高程 {fmt(station.grid.elevation)} m。研究站海拔 {fmt(station.elevation)} m。</p>}
      <div className="research-actions"><button disabled={!hasSelection || !fresh} type="button" onClick={onSave}>保存预报证据</button>
        <button disabled={!hasSelection || !fresh} type="button" onClick={onEvidence}><Download size={14}/>完整证据 JSON</button>
        {snapshot && !usable && <button type="button" onClick={()=>downloadText('金沙江-气象原始批次-'+snapshot.id+'.json',JSON.stringify(snapshot,null,2))}><Download size={14}/>原始批次 JSON</button>}</div>
    </div></section>
  </>
}
