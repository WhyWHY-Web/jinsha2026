import type { AssessmentReport } from './ecology-types'
import type { ExportRow } from './export-view'
export { verifyAssessment } from '../server/assessment-integrity.ts'

export function csvField(value:unknown) {
  const raw=value==null?'':String(value)
  const safe=typeof value==='string' && /^[=+\-@\t\r]/.test(raw)?"'"+raw:raw
  return '"'+safe.replaceAll('"','""')+'"'
}
function reviewColumns(report:AssessmentReport,id:string){
  const audit=report.quality.review,record=audit?.records.find(r=>r.id===id)
  const status=!audit?'历史成果未核查':audit.year===null?'台账均值未作逐年核查':!record?'无有效输入':record.flags.length?'需复核':'未触发规则，未经实地验证'
  return [status,audit?.rules.version,audit?.rainSha256,record?JSON.stringify(record):'']
}
const reviewHeader=['核查状态','核查规则版本','CHIRPS SHA-256','年度与变化核查 JSON']
export function assessmentCsv(report:AssessmentReport) {
  const {run,metricDefinitions:definitions}=report
  const header=['运行ID','SHA-256','方法版本','评估区域','范围坐标 W,S,E,N','年份','对照年','情景','空间口径','样本口径','站点ID','站名','经度','纬度','项目经验等级','研究关注级别',
    ...definitions.map(metric=>metric.name+(metric.unit?' ['+metric.unit+']':'')),
    '有效站数','候选站数','有站子流域数','总子流域数','气温原值 °C','气温采用值 °C','气温采用−原值 °C','降水原值 mm','降水采用值 mm','降水采用−原值 mm','气候输入溯源 JSON',...reviewHeader]
  return '\uFEFF'+[header,...report.stations.map(station=>[
    run.id,run.sha256,report.method,report.scope.name,run.parameters.bbox?.join(',') ?? '',report.year ?? '台账基准',
    report.comparison?.year ?? '',report.scenario.id,report.summary.spatialSupport,'本期站点',station.id,station.name,station.lon,station.lat,
    station.grade,station.riskLevel,...definitions.map(metric=>station.metrics[metric.id]),
    report.summary.count,report.summary.eligible,report.summary.sampledBasins,report.summary.totalBasins,
    ...(['temp','precip'] as const).flatMap(field=>{const trace=station.inputs.climate?.[field];return [trace?.raw,trace?.adopted,trace?.raw==null?null:trace.adopted-trace.raw]}),
    station.inputs.climate?JSON.stringify(station.inputs.climate):'',...reviewColumns(report,station.id),
  ])].map(row=>row.map(csvField).join(',')).join('\r\n')
}

export function assessmentComparisonCsv(report:AssessmentReport) {
  const {run,comparison,metricDefinitions:definitions}=report
  const header=['运行ID','SHA-256','评估区域','样本口径','本期年份','对照年份','站点ID','站名',
    ...definitions.flatMap(({name,unit})=>['本期','对照','差值'].map(period=>period+' '+name+' ['+unit+']')),
    '本期有站子流域数','总子流域数','本期气候输入溯源 JSON','对照气候输入溯源 JSON','两期共同样本子流域数',...reviewHeader]
  const rows=comparison?.stations?.map(pair=>[
    run.id,run.sha256,report.scope.name,'两期共同样本',report.year ?? '台账基准',comparison.year,pair.id,
    report.stations.find(row=>row.id===pair.id)?.name ?? '',
    ...definitions.flatMap(({id})=>{
      const current=pair.current[id],earlier=pair.earlier[id]
      return [current,earlier,pair.delta?.[id] ?? (current==null || earlier==null ? null : Number((current-earlier).toFixed(4)))]
    }),
    report.summary.sampledBasins,report.summary.totalBasins,
    JSON.stringify(report.stations.find(row=>row.id===pair.id)?.inputs.climate ?? null),JSON.stringify(pair.inputs?.climate ?? null),
    comparison.sampledBasinIds?.length ?? '',...reviewColumns(report,pair.id),
  ]) ?? []
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}

export function assessmentMeans(report:AssessmentReport) {
  return report.comparison ? report.comparison.currentMeans : report.summary.means
}

export function assessmentComparisonValues(report:AssessmentReport,mode:'current'|'change') {
  return mode==='change'?report.comparison?.delta ?? null:assessmentMeans(report)
}

export function assessmentComparisonNote(report:AssessmentReport) {
  const {comparison}=report
  if (!comparison) return '未请求两期对照'
  return comparison.count ? `与 ${comparison.year} 年对照，共同样本 ${comparison.count} 站`
    : `与 ${comparison.year} 年对照 · ${(comparison.failureReason ?? '所选范围内两期均有有效评估输入的站点为 0').replace(/。$/,'')}`
}

export function assessmentRows(report:AssessmentReport):ExportRow[] {
  const fmt=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:4})
  const means=assessmentMeans(report)
  return [['分析范围',report.scope.name,report.run.parameters.bbox?.join(',') ?? report.scope.id],
    ['分析时段',String(report.year ?? '台账基准'),assessmentComparisonNote(report)],
    ['敏感性假设',report.scenario.name,'非未来预测'],['有效站点',`${report.summary.count} / ${report.summary.eligible}`,'站点等权；非面积统计'],
    ['有有效站的子流域',`${report.summary.sampledBasins} / ${report.summary.totalBasins}`,'分母为全部水文子流域；非流域面积覆盖'],
    ['科学验证','经验模型未完成独立地面校准','NDVI 回测或外部参照比较不能替代 EEI 校准'],
    ['核查状态',report.quality.review?.note??'历史成果未核查','规则与逐站明细见附带的 CSV 或 JSON'],
    ...(report.comparison?[['两期共同样本',String(report.comparison.count),report.comparison.count ? '下列对照值与差值均使用共同样本' : '缺少两期有效输入'] as ExportRow]:[]),
    ...report.metricDefinitions.map(({id,name,unit})=>[
      name,report.comparison ? fmt(report.comparison.means?.[id])+' → '+fmt(means?.[id]) : fmt(means?.[id]),
      unit+(report.comparison ? ' · 差值 '+fmt(report.comparison.delta?.[id]) : '')
    ] as ExportRow),
    ...(report.comparison && report.summary.means ? [['本期全部有效站 EEI',fmt(report.summary.means.eei),'分 · '+report.summary.count+' 站'] as ExportRow] : [])]
}
export function downloadText(name:string,content:string,type='application/json;charset=UTF-8') {
  const url=URL.createObjectURL(new Blob([content],{type})),link=document.createElement('a')
  link.href=url;link.download=name;link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
