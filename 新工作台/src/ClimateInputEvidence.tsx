import type { EcologyStation } from './ecology-types'

const climateFields = [
  {id:'temp',name:'年均气温',unit:'°C'},
  {id:'precip',name:'年降水量',unit:'mm'},
] as const

export function ClimateInputEvidence({climate}:{climate:EcologyStation['inputs']['climate']}) {
  if (!climate) return <p className="eco-note">此证据包含当时的模型输入值。逐值来源未随该版本保存。</p>
  return <ul className="eco-evidence">{climateFields.map(({id,name,unit})=>{
    const trace=climate[id], record=trace.originalRecord
    const value=(amount:number|null,gap='未记录')=>amount==null ? gap : amount.toLocaleString('zh-CN',{maximumFractionDigits:6})+' '+unit
    return <li key={id}>
      <b>{name} · 模型输入 {value(trace.modeled)}</b>
      <span>档案原值 {value(trace.raw)} · 加工或参考值 {value(trace.processed)} · 本地修正 {value(trace.correctionValue,'无')} · 基准采用值 {value(trace.adopted)}</span>
      <span>{record.file} · {record.station ?? record.stationId}{record.station && record.stationId!=null ? ' · 记录 '+record.stationId : ''}{record.year ? ' · '+record.year+' 年' : ''}</span>
      {record.rawField && <span>档案字段 {record.rawField} → {record.field}{trace.raw!=null && trace.processed!=null && ' · 加工差值 '+value(trace.processed-trace.raw)}</span>}
      {record.years && <span>有效年度 {record.years.join('、')}</span>}
      <span>{trace.source} · 档案版本 {trace.inputVersion ?? '未记录'} · {trace.method}</span>
      {trace.correction && <span>修正记录 #{trace.correction.id} · {trace.correction.createdAt} · {trace.correction.source} · {trace.correction.reason}</span>}
    </li>
  })}</ul>
}
