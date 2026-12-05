import type { AssessmentReport } from './ecology-types'
import { assessmentDigest } from '../server/assessment-integrity.ts'

export const referenceColumns=['station_id','year','metric','value','unit','support','method','source'] as const
const specs={eei:{unit:'分',method:'jinsha-legacy-ecology-v1',min:-Infinity,max:Infinity},ndvi:{unit:'1',method:'NDVI',min:-1,max:1},temperature:{unit:'°C',method:'annual_mean',min:-90,max:65},precipitation:{unit:'mm',method:'annual_total',min:0,max:Infinity}} as const
type Metric=keyof typeof specs
function cells(line:string) {
  const result:string[]=[];let value='',quoted=false
  for(let i=0;i<line.length;i++) {
    const ch=line[i]
    if(ch==='"'){if(quoted && line[i+1]==='"'){value+='"';i++}else quoted=!quoted}
    else if(ch===',' && !quoted){result.push(value.trim());value=''}else value+=ch
  }
  if(quoted)throw new Error('引号未闭合；不支持跨行单元格')
  result.push(value.trim());return result
}
export async function compareReference(csv:string,report:AssessmentReport,confirmedSupport:boolean) {
  if(!confirmedSupport)throw new Error('请先确认参照资料与目标站点、年度和空间支持一致')
  if(report.year===null || report.scenario.id!=='baseline')throw new Error('参照比较仅使用单个年度的基准输入，不使用台账均值或情景外推')
  if(new TextEncoder().encode(csv).length>64_000)throw new Error('参照 CSV 最多 64 KB')
  const lines=csv.replace(/^\uFEFF/,'').split(/\r?\n/),header=cells(lines[0])
  if(header.join(',')!==referenceColumns.join(','))throw new Error('请使用参照 CSV 模板的字段顺序')
  if(lines.filter(line=>line.trim()).length>501)throw new Error('每次最多比较 500 条参照记录')
  const seen=new Set<string>(),errors:{line:number;message:string}[]=[],rows:{line:number;stationId:string;station:string;year:number;metric:Metric;unit:string;reference:number;modeled:number;error:number;source:string;support:string;method:string}[]=[]
  for(let index=1;index<lines.length;index++) {
    if(!lines[index].trim())continue
    try {
      const values=cells(lines[index]);if(values.length!==header.length)throw new Error('列数与模板不一致')
      const record=Object.fromEntries(header.map((key,i)=>[key,values[i]]))
      if(!Object.hasOwn(specs,record.metric))throw new Error('metric 支持 eei、ndvi、temperature、precipitation')
      const metric=record.metric as Metric,spec=specs[metric]
      if(!/^\d{4}$/.test(record.year) || Number(record.year)!==report.year)throw new Error('参照年份须与所选年度基准一致')
      if(record.unit!==spec.unit || record.method!==spec.method)throw new Error('单位或方法不一致；'+metric+' 使用 '+spec.unit+' / '+spec.method)
      if(record.support!=='annual_station')throw new Error('support 须为 annual_station：须人工确认年度与站点空间支持一致，瞬时点测不能直接替代')
      if(record.source.length<3 || record.source.length>600)throw new Error('请填写可查找的参照来源或文件记录号（3–600 字符）')
      const station=report.stations.find(row=>row.id===record.station_id)
      if(!station)throw new Error('该站不在本次有效输入中，请核对站点 ID 与评估范围')
      const key=station.id+'|'+metric
      if(seen.has(key))throw new Error('同站同指标重复，不能重复计入误差')
      const value=record.value.trim()===''?NaN:Number(record.value)
      if(!Number.isFinite(value) || value<spec.min || value>spec.max)throw new Error('参照值缺测或超出指标范围；不会补零')
      const modeled=metric==='ndvi'?station.ndvi:metric==='temperature'?station.inputs.temp:metric==='precipitation'?station.inputs.precip:station.metrics.eei
      if(typeof modeled!=='number' || !Number.isFinite(modeled))throw new Error('模型或档案值缺测，不能形成比较对')
      if(!Number.isFinite(modeled-value))throw new Error('比较误差超出可计算数值范围')
      seen.add(key)
      rows.push({line:index+1,stationId:station.id,station:station.name,year:report.year,metric,unit:record.unit,reference:value,modeled,error:modeled-value,source:record.source,support:record.support,method:record.method})
    }catch(error){errors.push({line:index+1,message:(error as Error).message})}
  }
  const summaries=Object.keys(specs).flatMap(metric=>{
    const matched=rows.filter(row=>row.metric===metric)
    if(!matched.length)return []
    return [{metric,count:matched.length,stationIds:matched.map(row=>row.stationId),unit:matched[0].unit,
      bias:matched.reduce((sum,row)=>sum+row.error/matched.length,0),mae:matched.reduce((sum,row)=>sum+Math.abs(row.error)/matched.length,0),
      rmse:Math.hypot(...matched.map(row=>row.error/Math.sqrt(matched.length)))}]
  })
  if(summaries.some(row=>![row.bias,row.mae,row.rmse].every(Number.isFinite)))throw new Error('误差汇总超出可计算数值范围，请核对参照值')
  return {schema:'jinsha-reference-comparison-v1',assessmentHash:report.run.sha256,assessmentRun:report.run.id,year:report.year,
    reference:{csv},referenceHash:await assessmentDigest({csv}),referenceHashScope:'SHA-256，规范化 {csv} 对象',model:report.method,complete:!errors.length && !!rows.length,rows,errors,summaries,
    note:'外部参照由用户提供并声明时空支持一致；本工具不自动证明来源独立性。误差是本次比较结果，不代表已完成 EEI 地面校准，也不改写正式输入或评分。'}
}
export type ReferenceComparison=Awaited<ReturnType<typeof compareReference>>
