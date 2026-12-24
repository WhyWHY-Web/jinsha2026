import { useEffect,useRef,useState } from 'react'
import type { ClimateReconciliation } from './ecology-types'
import { csvField,downloadText } from './assessment-export'
import { climateReviewKey,climateReviewNames,climateReviewSignature } from '../server/climate-review-types'
import type { ClimateReviewEntry,ClimateReviewState,ClimateReviewStatus } from '../server/climate-review-types'
import './climate-review.css'

const fmt=(value:number|null)=>value==null?'未记录':String(value)
type Draft={status:ClimateReviewStatus;reviewer:string;source:string;reason:string}
export function ClimateReconciliationPanel({origin}:{origin?:{id:string;year:number}|null}) {
  const [data,setData]=useState<ClimateReconciliation|null>(null),[reviews,setReviews]=useState<ClimateReviewState|null>(null)
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[retry,setRetry]=useState(0),[busy,setBusy]=useState(false)
  const [search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0),[selected,setSelected]=useState('')
  const [draft,setDraft]=useState<Draft>({status:'pending',reviewer:'',source:'',reason:''})
  const source=useRef<HTMLInputElement>(null)
  const positioned=useRef(false)
  useEffect(()=>{
    if(!origin||!data||positioned.current||!source.current)return
    const row=data.records.find(r=>r.stationId===origin.id&&r.year===origin.year)
    positioned.current=true
    if(row)setSearch(row.station+' '+row.year)
    else setMessage('该站在所选年份没有配对档案，请核对来源。')
    source.current.focus({preventScroll:true})
    source.current.scrollIntoView({block:'center'})
  },[origin,data])
  useEffect(()=>{
    const changed=()=>setRetry(value=>value+1)
    window.addEventListener('jinsha-workspace-change',changed)
    return ()=>window.removeEventListener('jinsha-workspace-change',changed)
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    const read=async(path:string)=>{
      const response=await fetch(path,{signal:controller.signal,cache:'no-store'})
      if(!response.ok)throw new Error('气候对账或核查历史读取失败')
      return response.json()
    }
    Promise.all([read('/api/ecology/climate-reconciliation'),read('/api/ecology/climate-reviews')])
      .then(([audit,journal])=>{setData(audit);setReviews(journal);setError('')})
      .catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[retry])
  if(error)return <p role="alert">{error}<button type="button" onClick={()=>{setError('');setRetry(n=>n+1)}}>重试气候对账</button></p>
  if(!data || !reviews)return <p role="status">正在读取两套气候档案与核查历史…</p>
  const audit=data,journal=reviews,readOnly=journal.readOnly
  const latest=new Map(journal.entries.map(entry=>[climateReviewKey(entry),entry]))
  const status=(row:typeof audit.records[number]):ClimateReviewStatus=>{
    const entry=latest.get(climateReviewKey(row))
    return entry?.recordSignature===climateReviewSignature(row)?entry.status:'pending'
  }
  const count=(value:ClimateReviewStatus)=>audit.records.filter(row=>status(row)===value).length
  const rows=audit.records.filter(row=>(row.station+' '+row.year).includes(search.trim()) && (filter==='all' || status(row)===filter))
  const target=audit.records.find(row=>climateReviewKey(row)===selected)
  const history=target?journal.entries.filter(entry=>climateReviewKey(entry)===selected):[]
  function csv() {
    const header=['站点ID','站名','年份','台账气温 °C','年度气温 °C','年度−台账 °C','台账降水 mm','年度降水 mm','年度−台账 mm','年度原气温 °C','年度原降水 mm','核查状态','台账来源','年度来源','最新核查 JSON','全部核查历史 JSON']
    downloadText('金沙江-气候档案对账.csv','\uFEFF'+[header,...rows.map(row=>[row.stationId,row.station,row.year,row.ledger.temp,row.annual.temp,row.delta.temp,row.ledger.precip,row.annual.precip,row.delta.precip,row.annual.rawTemp,row.annual.rawPrecip,climateReviewNames[status(row)],
      JSON.stringify({...audit.sources.ledger,...audit.stations[row.stationId].ledger}),JSON.stringify({...audit.sources.annual,...audit.stations[row.stationId].annual,version:row.annual.version}),
      JSON.stringify(latest.get(climateReviewKey(row)) ?? null),JSON.stringify(journal.entries.filter(entry=>climateReviewKey(entry)===climateReviewKey(row)))])].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  async function save(event:React.FormEvent) {
    event.preventDefault();if(!target || readOnly)return
    setBusy(true);setMessage('')
    try {
      const response=await fetch('/api/ecology/climate-reviews',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        revision:journal.revision,stationId:target.stationId,year:target.year,recordSignature:climateReviewSignature(target),...draft})})
      const value=await response.json()
      if(!response.ok) {
        if(response.status===409) {
          const fresh=await fetch('/api/ecology/climate-reviews',{cache:'no-store'})
          if(fresh.ok)setReviews(await fresh.json())
        }
        throw new Error(value.error ?? '核查记录未保存，请重读历史后再试')
      }
      setReviews(value);setMessage('核查标注已留痕；原始气候值、EEI 与既有证据哈希保持原样。')
      setDraft(old=>({...old,source:'',reason:''}))
    }catch(error){setMessage((error as Error).message)}finally{setBusy(false)}
  }
  const entryView=(entry:ClimateReviewEntry)=><li key={entry.id}><b>#{entry.id} · {climateReviewNames[entry.status]} · {entry.at}</b><p>核查署名：{entry.reviewer} · 来源：{entry.source}</p><p>{entry.reason}</p></li>
  return <>
    {audit.elevationDiagnosis&&<details open className="climate-diagnosis">
      <summary>6 站 &gt;1 °C 温差定量归因（覆盖 {audit.elevationDiagnosis.attributedPairs} / {audit.elevationDiagnosis.totalOverOneDegree} 对）</summary>
      <p>{audit.elevationDiagnosis.note}</p>
      <div className="research-table"><table><thead><tr><th>站点（站年对）</th><th>登记站高 / 月报站高 m</th><th>台账网格 / 月报网格 m</th><th>实测均差 °C</th><th>直减率估算 °C</th><th>残差 °C</th><th>归因判定</th></tr></thead>
        <tbody>{audit.elevationDiagnosis.stations.map(item=><tr key={item.stationId}>
          <th scope="row">{item.station}（{item.pairs} 对）</th>
          <td>{item.registeredElevM} / {item.monthlyStationElevM ?? '—'}</td>
          <td>{item.ledgerGridElevM ?? '—'} / {item.monthlyGridElevM ?? '—'}</td>
          <td>{item.meanTempDeltaC>0?'+':''}{item.meanTempDeltaC}</td>
          <td>{item.lapseEstimatedC==null?'—':(item.lapseEstimatedC>0?'+':'')+item.lapseEstimatedC}</td>
          <td>{item.residualC==null?'—':(item.residualC>0?'+':'')+item.residualC}</td>
          <td>{item.category} · {item.summary}</td>
        </tr>)}</tbody></table></div>
    </details>}
    <section className="climate-audit" aria-label="气候档案逐项对账">
    <p>同站同年 {audit.summary.paired} 对 · 气温差超过 1°C：{audit.summary.tempOverOneDegree} 对 · 已解释 {count('explained')} · 待核实 {count('pending')} · 退回核查 {count('rejected')}</p>
    <p>{audit.note}</p><p>核查标注保存人工解释与材料引用，不代表模型已经校准，不会自动选用另一份数值。</p>
    <p>{audit.sources.ledger.file} · {audit.sources.ledger.source} · {audit.sources.ledger.version}；{audit.sources.annual.file} · 版本随每条年度记录登记。模型 {audit.method}</p>
    {document.documentElement.dataset.jinshaMode==='public' && <p>核查记录保存在当前浏览器，刷新后保留。可导出核查 JSON 留存全部历史与来源。</p>}
    <label>筛选气候对账站名或年份<input ref={source} value={search} onChange={event=>{setSearch(event.target.value);setPage(0)}}/></label>
    <label>筛选气候核查状态<select value={filter} onChange={event=>{setFilter(event.target.value);setPage(0)}}><option value="all">全部状态</option>{Object.entries(climateReviewNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    <button type="button" onClick={csv}>导出气候对账 CSV（{rows.length} 对）</button>
    <button type="button" disabled={busy} onClick={()=>{setMessage('');setRetry(n=>n+1)}}>重新读取对账与核查</button>
    <button type="button" onClick={()=>downloadText('金沙江-气候核查记录.json',JSON.stringify({schema:'jinsha-climate-review-v1',audit,journal},null,2))}>导出核查记录 JSON</button>
    <div className="research-table"><table><thead><tr>{['站点 / 年份','气温：台账 → 年度 / 差值 °C','降水：台账 → 年度 / 差值 mm','来源与核查'].map(name=><th key={name}>{name}</th>)}</tr></thead>
      <tbody>{rows.slice(page*20,(page+1)*20).map(row=>{
        const key=climateReviewKey(row),entry=latest.get(key),stale=entry && entry.recordSignature!==climateReviewSignature(row)
        return <tr key={key}><td>{row.station} · {row.year}</td><td>{fmt(row.ledger.temp)} → {fmt(row.annual.temp)} / {fmt(row.delta.temp)}</td><td>{fmt(row.ledger.precip)} → {fmt(row.annual.precip)} / {fmt(row.delta.precip)}</td>
          <td><details><summary>{climateReviewNames[status(row)]}{stale?'（档案已变化）':''}</summary><p>年度原值：{fmt(row.annual.rawTemp)} °C / {fmt(row.annual.rawPrecip)} mm · {row.annual.source} · {row.annual.version ?? '版本未登记'}</p>
            {(['ledger','annual'] as const).map(name=>{const source=audit.stations[row.stationId][name];return <p key={name}>{name==='ledger'?'台账档案':'年度档案'} · 格点高程 {source.gridElevationM ?? '未登记'} m · 档案站点高程 {source.stationElevationM ?? '未登记'} m · 当前台账高程 {source.referenceStationElevationM} m · {source.correctionMethod} · {source.adoptionReason}</p>})}
            {entry && <ul className="eco-evidence">{entryView(entry)}</ul>}
            <button type="button" aria-pressed={selected===key} onClick={()=>{setSelected(key);setMessage('');setDraft(old=>({status:status(row),reviewer:old.reviewer,source:'',reason:''}))}}>{readOnly?'查看核查历史':'核查此对记录'}</button>
          </details></td></tr>
      })}</tbody></table></div>
    <p>筛选结果 {rows.length} 对 · 第 {page+1}/{Math.max(1,Math.ceil(rows.length/20))} 页 <button type="button" disabled={!page} onClick={()=>setPage(n=>n-1)}>上一页对账</button><button type="button" disabled={(page+1)*20>=rows.length} onClick={()=>setPage(n=>n+1)}>下一页对账</button></p>
    {target && <section aria-label="当前气候记录核查"><h4>{target.station} · {target.year} 核查历史</h4><p>当前核查状态：{climateReviewNames[status(target)]} · 修订号 {journal.revision}</p>
      {history.length?<ul className="eco-evidence">{history.slice().reverse().map(entryView)}</ul>:<p>尚无人工核查材料，该记录保持待核实。</p>}
      {!readOnly && <form className="climate-review-form" onSubmit={event=>void save(event)}><fieldset disabled={busy}><legend>追加人工核查标注</legend>
        <label>核查状态<select value={draft.status} onChange={event=>setDraft(old=>({...old,status:event.target.value as ClimateReviewStatus}))}>{Object.entries(climateReviewNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <label>核查署名<input required minLength={2} maxLength={80} placeholder="填写核查人姓名" value={draft.reviewer} onChange={event=>setDraft(old=>({...old,reviewer:event.target.value}))}/></label>
        <label className="climate-review-wide">真实来源（文件、链接或记录号）<input required minLength={3} maxLength={500} placeholder="引用文件路径、链接或资料编号" value={draft.source} onChange={event=>setDraft(old=>({...old,source:event.target.value}))}/></label>
        <label className="climate-review-wide">核查说明<textarea required minLength={6} maxLength={2000} placeholder="说明差异原因、核查依据与需要继续确认的内容" value={draft.reason} onChange={event=>setDraft(old=>({...old,reason:event.target.value}))}/></label>
        <button type="submit">{busy?'正在保存核查…':'保存核查标注并留痕'}</button>
      </fieldset></form>}
    </section>}
    {message && <p className="climate-review-message" role="status">{message}</p>}
  </section>
  </>
}
