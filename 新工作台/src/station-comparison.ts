import type {AssessmentReport} from './ecology-types'
import {csvField} from './assessment-export.ts'

export const pairedInputs=[
  {id:'ndvi',name:'植被指数 NDVI',unit:'无量纲'},
  {id:'precip',name:'年降水量',unit:'mm'},
  {id:'temp',name:'年均气温',unit:'°C'},
]
export const pairedMetric=(id:string)=>id==='temperature'?'temp':id==='precipitation'?'precip':id

export function stationPairs(report:AssessmentReport,metric:string){
  const review=report.quality.review
  const all=report.comparison?.stations??[]
  return all.flatMap(pair=>{
    const station=report.stations.find(row=>row.id===pair.id)
    const check=review?.records.find(row=>row.id===pair.id)
    const climate=metric==='temp'||metric==='precip'
    const before=metric==='ndvi'?(check?.earlier?.year===report.comparison?.year?check?.earlier?.ndvi:null):
      climate?pair.inputs?.[metric]:pair.earlier[metric]
    const after=metric==='ndvi'?station?.ndvi:climate?station?.inputs[metric]:pair.current[metric]
    if(before==null||after==null||!Number.isFinite(before)||!Number.isFinite(after))return []
    return [{id:pair.id,name:station?.name??pair.id,before,after,
      change:pair.delta?.[metric]??Number((after-before).toFixed(6)),flagged:!!check?.flags.length}]
  })
}

export function reviewCsv(report:AssessmentReport){
  const review=report.quality.review
  if(!review)throw new Error('该成果没有逐站核查记录')
  const context=[report.run.id,report.run.sha256,review.rules.version,report.scope.name,review.before,review.year]
  const rows=review.records.flatMap(record=>{
    const flags=record.flags.length?record.flags:[{code:'unflagged',message:'未触发核查规则，未经实地验证'}]
    return flags.map(flag=>[...context,record.id,record.name,flag.code,flag.message])
  })
  for(const item of review.excluded)rows.push([...context,'',item.name,'excluded',item.reason])
  const header=['运行 ID','运行 SHA-256','规则版本','范围','对照年','本期年','站号','站名','标记','核查内容']
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}
