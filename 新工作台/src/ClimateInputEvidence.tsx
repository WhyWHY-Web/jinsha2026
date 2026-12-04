import { lazy,Suspense,useState } from 'react'
import type { EcologyStation } from './ecology-types'
const ClimateReconciliationPanel=lazy(()=>import('./ClimateReconciliationPanel').then(module=>({default:module.ClimateReconciliationPanel})))

const climateFields = [
  {id:'temp',name:'年均气温',unit:'°C'},
  {id:'precip',name:'年降水量',unit:'mm'},
] as const

export function ClimateInputEvidence({climate}:{climate:EcologyStation['inputs']['climate']}) {
  const [audit,setAudit]=useState(false)
  if (!climate) return <p className="eco-note">此证据包含当时的模型输入值。逐值来源未随该版本保存。</p>
  return <><ul className="eco-evidence">{climateFields.map(({id,name,unit})=>{
    const trace=climate[id], record=trace.originalRecord
    const value=(amount:number|null,gap='未记录')=>amount==null ? gap : amount.toLocaleString('zh-CN',{maximumFractionDigits:6})+' '+unit
    return <li key={id}>
      <b>{name} · 模型输入 {value(trace.modeled)}</b>
      <span>档案原值 {value(trace.raw)} · 加工或参考值 {value(trace.processed)} · 本地修正 {value(trace.correctionValue,'无')} · 基准采用值 {value(trace.adopted)}</span>
      <span>{record.file} · {record.station ?? record.stationId}{record.station && record.stationId!=null ? ' · 记录 '+record.stationId : ''}{record.year ? ' · '+record.year+' 年' : ''}</span>
      {record.rawField && <span>档案字段 {record.rawField} → {record.field}{trace.raw!=null && trace.processed!=null && ' · 加工差值 '+value(trace.processed-trace.raw)}</span>}
      {record.years && <span>有效年度 {record.years.join('、')}</span>}
      <span>{trace.source} · 档案版本 {trace.inputVersion ?? '未记录'} · {trace.method}</span>
      <span>采用值−原值 {value(trace.rawToAdoptedDelta ?? (trace.raw==null?null:trace.adopted-trace.raw))}</span>
      {trace.provenance && <>
        <span>档案站点高程 {trace.provenance.stationElevationM ?? '未登记'} m · 格点高程 {trace.provenance.gridElevationM ?? '未登记'} m · 当前台账站点高程 {trace.provenance.referenceStationElevationM} m</span>
        <span>{trace.provenance.correctionMethod} · {trace.provenance.adoptionReason}</span>
        <strong>{trace.provenance.reviewStatus}</strong>
      </>}
      {trace.archiveComparison && <span>另一档案 {trace.archiveComparison.file} · 版本 {trace.archiveComparison.version ?? '未登记'} · {record.year?record.year+' 年':'相同 '+trace.archiveComparison.years.length+' 个年度均值'} {value(trace.archiveComparison.value)} · 本档−另一档 {value(trace.archiveComparison.delta)}</span>}
      {trace.correction && <span>修正记录 #{trace.correction.id} · {trace.correction.createdAt} · {trace.correction.source} · {trace.correction.reason}</span>}
    </li>
  })}</ul><button type="button" aria-expanded={audit} onClick={()=>setAudit(!audit)}>{audit?'收起气候对账':'查看两套气候档案全部对账'}</button>
    {audit && <Suspense fallback={<p role="status">正在准备气候对账…</p>}><ClimateReconciliationPanel/></Suspense>}</>
}
