import { useEffect,useState } from 'react'
import type { ClimateReconciliation } from './ecology-types'
import { csvField,downloadText } from './assessment-export'

const fmt=(value:number|null)=>value==null?'未记录':String(value)
export function ClimateReconciliationPanel() {
  const [data,setData]=useState<ClimateReconciliation|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0)
  const [search,setSearch]=useState(''),[page,setPage]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/ecology/climate-reconciliation',{signal:controller.signal}).then(response=>{
      if(!response.ok)throw new Error('气候对账读取失败')
      return response.json()
    }).then(value=>{setData(value);setError('')}).catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[retry])
  if(error)return <p role="alert">{error}<button type="button" onClick={()=>setRetry(n=>n+1)}>重试气候对账</button></p>
  if(!data)return <p role="status">正在读取两套气候档案…</p>
  const rows=data.records.filter(row=>(row.station+' '+row.year).includes(search.trim()))
  function csv() {
    if(!data)return
    const header=['站点ID','站名','年份','台账气温 °C','年度气温 °C','年度−台账 °C','台账降水 mm','年度降水 mm','年度−台账 mm','年度原气温 °C','年度原降水 mm','核查状态','台账来源','年度来源']
    downloadText('金沙江-气候档案对账.csv','\uFEFF'+[header,...rows.map(row=>[row.stationId,row.station,row.year,row.ledger.temp,row.annual.temp,row.delta.temp,row.ledger.precip,row.annual.precip,row.delta.precip,row.annual.rawTemp,row.annual.rawPrecip,row.status,
      JSON.stringify({...data.sources.ledger,...data.stations[row.stationId].ledger}),JSON.stringify({...data.sources.annual,...data.stations[row.stationId].annual,version:row.annual.version})])].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  return <section aria-label="气候档案逐项对账">
    <p>同站同年 {data.summary.paired} 对 · 气温差超过 1°C：{data.summary.tempOverOneDegree} 对 · 已解释 {data.summary.explained} · 待核实 {data.summary.pending}</p>
    <p>{data.note}</p>
    <p>{data.sources.ledger.file} · {data.sources.ledger.source} · {data.sources.ledger.version}；{data.sources.annual.file} · 版本随每条年度记录登记。模型 {data.method}</p>
    <label>筛选气候对账站名或年份<input value={search} onChange={event=>{setSearch(event.target.value);setPage(0)}}/></label>
    <button type="button" onClick={csv}>导出气候对账 CSV（{rows.length} 对）</button>
    <div className="research-table"><table><thead><tr>{['站点 / 年份','气温：台账 → 年度 / 差值 °C','降水：台账 → 年度 / 差值 mm','来源登记'].map(name=><th key={name}>{name}</th>)}</tr></thead>
      <tbody>{rows.slice(page*20,(page+1)*20).map(row=><tr key={row.stationId+row.year}><td>{row.station} · {row.year}</td>
        <td>{fmt(row.ledger.temp)} → {fmt(row.annual.temp)} / {fmt(row.delta.temp)}</td><td>{fmt(row.ledger.precip)} → {fmt(row.annual.precip)} / {fmt(row.delta.precip)}</td>
        <td><details><summary>{row.status}</summary><p>年度原值：{fmt(row.annual.rawTemp)} °C / {fmt(row.annual.rawPrecip)} mm · {row.annual.source} · {row.annual.version ?? '版本未登记'}</p>
          {(['ledger','annual'] as const).map(key=>{const source=data.stations[row.stationId][key];return <p key={key}>{key==='ledger'?'台账档案':'年度档案'} · 格点高程 {source.gridElevationM ?? '未登记'} m · 档案站点高程 {source.stationElevationM ?? '未登记'} m · 当前台账高程 {source.referenceStationElevationM} m · {source.correctionMethod} · {source.adoptionReason}</p>})}</details></td>
      </tr>)}</tbody></table></div>
    <p>筛选结果 {rows.length} 对 · 第 {page+1}/{Math.max(1,Math.ceil(rows.length/20))} 页 <button type="button" disabled={!page} onClick={()=>setPage(n=>n-1)}>上一页对账</button><button type="button" disabled={(page+1)*20>=rows.length} onClick={()=>setPage(n=>n+1)}>下一页对账</button></p>
  </section>
}
