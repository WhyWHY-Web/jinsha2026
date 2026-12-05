import { useEffect,useState } from 'react'
import type { AssessmentReport } from './ecology-types'
import { compareReference,referenceColumns,type ReferenceComparison } from './reference-validation'
import { csvField,downloadText } from './assessment-export'

const fmt=(value:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:5})
export function ReferenceValidationPanel() {
  const [years,setYears]=useState<number[]>([]),[year,setYear]=useState(''),[report,setReport]=useState<AssessmentReport|null>(null)
  const [csv,setCsv]=useState(''),[confirmed,setConfirmed]=useState(false),[result,setResult]=useState<ReferenceComparison|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{const controller=new AbortController();fetch('/api/ecology/options',{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error('年度选项读取失败');return response.json()}).then(value=>{setYears(value.years);setYear(String(value.years.at(-1)))}).catch(error=>{if(!controller.signal.aborted)setError(error.message)});return ()=>controller.abort()},[])
  async function readBaseline() {
    setBusy(true);setError('');setResult(null);setCsv('');setConfirmed(false);setReport(null)
    try {const response=await fetch('/api/ecology/assess?scope=basin&scenario=baseline&year='+year);if(!response.ok)throw new Error('年度基准读取失败');setReport(await response.json())}
    catch(error){setError((error as Error).message)}finally{setBusy(false)}
  }
  async function compare() {
    if(!report)return
    setBusy(true);setError('')
    try {setResult(await compareReference(csv,report,confirmed))}catch(error){setError((error as Error).message);setResult(null)}finally{setBusy(false)}
  }
  function exportCsv() {
    if(!result)return
    const header=['评估SHA-256','参照SHA-256','站点ID','年度','指标','单位','参照值','模型或档案值','模型减参照','来源','空间支持','方法']
    downloadText('金沙江-外部参照比较.csv','\uFEFF'+[header,...result.rows.map(row=>[result.assessmentHash,result.referenceHash,row.stationId,row.year,row.metric,row.unit,row.reference,row.modeled,row.error,row.source,row.support,row.method])].map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  return <section className="sheet-card reference-validation" aria-label="外部参照验证"><h3>外部参照验证</h3>{busy && <p role="status">正在读取资料或计算，请稍候…</p>}<fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
    <p>用你提供的可核查资料比较 EEI、NDVI、年均气温或年降水。无参照数据时保持待验证，计算结果不进入正式评分。</p>
    <label>参照比较年度<select aria-label="参照比较年度" value={year} onChange={event=>{setYear(event.target.value);setReport(null);setResult(null);setCsv('');setConfirmed(false)}}>{years.slice().reverse().map(value=><option key={value}>{value}</option>)}</select></label><button type="button" disabled={!year || busy} onClick={()=>void readBaseline()}>读取年度基准用于验证</button>
    {report && <p>已固定 {report.year} 年基准 · 有效 {report.summary.count}/{report.summary.eligible} 站 · 运行 {report.run.id}。参照仅匹配这些站点。</p>}
    <button type="button" onClick={()=>downloadText('金沙江-外部参照模板.csv','\uFEFF'+referenceColumns.join(',')+'\r\n','text/csv;charset=UTF-8')}>下载空白参照模板</button>
    <label>读取参照 CSV<input type="file" accept=".csv,text/csv" onChange={async event=>{const file=event.target.files?.[0];event.target.value='';if(!file)return;setBusy(true);setCsv('');setResult(null);setConfirmed(false);setError('');try{if(file.size>64_000)throw new Error('参照 CSV 最多 64 KB');setCsv(await file.text())}catch(error){setError((error as Error).message)}finally{setBusy(false)}}}/></label>
    <details><summary>参照字段与可比条件</summary><p>station_id 使用项目站代号；year 为所选年份；metric / unit / method 对应 eei / 分 / jinsha-legacy-ecology-v1、ndvi / 1 / NDVI、temperature / °C / annual_mean、precipitation / mm / annual_total。support 填 annual_station，并人工确认参考资料与站点年度的空间支持一致；source 填原始文件、机构或记录号。</p><p>瞬时现场点测与年度缓冲区遥感值不能直接混比。EEI 外部参照必须采用同一方法版本；其他标准评分不能直接套用。</p></details>
    <label><input type="checkbox" checked={confirmed} onChange={event=>{setConfirmed(event.target.checked);setResult(null)}}/>我已核对参照来源、年度、方法与站点空间支持一致</label>
    <button type="button" disabled={!report || !csv || !confirmed || busy} onClick={()=>void compare()}>运行参照比较</button>
    {error && <p role="alert">{error}</p>}
    {result && <><p role="status">{result.complete?'本批匹配完整':'本批有错误或无有效比较对，不能作为完整验证结果'} · 可比 {result.rows.length} 对 · 错误 {result.errors.length} 行</p><p>{result.note} 下表仅汇总成功匹配的记录，错误行未计入。</p>
      {result.errors.map(row=><p role="alert" key={row.line}>第 {row.line} 行 · {row.message}</p>)}
      <div className="research-table"><table><thead><tr><th>指标 / 单位</th><th>比较对</th><th>平均偏差</th><th>MAE</th><th>RMSE</th></tr></thead><tbody>{result.summaries.map(row=><tr key={row.metric}><th scope="row">{row.metric} / {row.unit}</th><td>{row.count}</td><td>{fmt(row.bias)}</td><td>{fmt(row.mae)}</td><td>{fmt(row.rmse)}</td></tr>)}</tbody></table></div>
      <button type="button" onClick={()=>downloadText('金沙江-参照验证.json',JSON.stringify(result,null,2))}>导出参照验证 JSON</button><button type="button" disabled={!result.complete} onClick={exportCsv}>导出完整匹配 CSV</button></>}
  </fieldset></section>
}
