import { useState } from 'react'
import type { AssessmentReport } from './ecology-types'
import { csvField,downloadText } from './assessment-export'

const names:Record<string,string>={covered:'当前有有效输入', 'no-project-station':'未布设项目站','outside-selection':'项目站未纳入当前选择','missing-inputs':'已选站缺少有效输入'}
export function AssessmentCoverage({report}:{report:AssessmentReport}) {
  const [gaps,setGaps]=useState(true)
  const rows=report.summary.basinCoverage ?? [],visible=rows.filter(row=>!gaps || row.status!=='covered')
  const missing=rows.filter(row=>row.status==='no-project-station').length
  const stationName=(id:string)=>report.stations.find(row=>row.id===id)?.name ?? id
  function csv() {
    const values=[['运行ID','SHA-256','子流域ID','全域已布站点','当前选择站点','当前有效站点','状态'],...rows.map(row=>[report.run.id,report.run.sha256,row.id,row.projectStationIds.join('|'),row.eligibleStationIds.join('|'),row.validStationIds.join('|'),names[row.status]])]
    downloadText('金沙江-站点覆盖-'+report.run.id+'.csv','\uFEFF'+values.map(row=>row.map(csvField).join(',')).join('\r\n'),'text/csv;charset=UTF-8')
  }
  return <details className="eco-details" aria-label="覆盖与科学验证"><summary>覆盖与科学验证 · {report.summary.sampledBasins}/{report.summary.totalBasins} 个子流域有当前有效站</summary>
    <p>当前评估输入 {report.summary.count}/{report.summary.eligible} 站，采用站点等权均值。站点所在子流域个数不等于流域面积覆盖，未布站区域需要补充观测。</p>
    {report.comparison && <p>两期共同有效 {report.comparison.count} 站；共同样本所在子流域 {report.comparison.sampledBasinIds?.length ?? '旧证据未登记'}/{report.summary.totalBasins}。两期结论只适用于共同样本。</p>}
    <p>EEI 为未完成独立地面校准的经验模型。NDVI 回测与外部参照比较各自报告误差，不把它们当作 EEI 已校准的证明。</p>
    {rows.length?<><p>全流域布站清单：{missing}/{rows.length} 个子流域未布设项目站。清单保留当前范围外的站点布设信息，便于规划补充观测。</p>
      <label><input type="checkbox" checked={gaps} onChange={event=>setGaps(event.target.checked)}/>仅看覆盖缺口或未纳入项</label><button type="button" onClick={csv}>导出站点覆盖清单</button>
      <div className="research-table"><table><thead><tr><th>水文子流域</th><th>已布站 / 当前选中 / 当前有效</th><th>状态</th><th>有效站点</th></tr></thead><tbody>{visible.map(row=><tr key={row.id}><th scope="row">{row.id}</th><td>{row.projectStationIds.length} / {row.eligibleStationIds.length} / {row.validStationIds.length}</td><td>{names[row.status]}</td><td>{row.validStationIds.map(stationName).join('、') || '—'}</td></tr>)}</tbody></table></div></>:<p>此旧成果未保存逐子流域布站清单；仍按原快照核验，未用现有资料替换。</p>}
  </details>
}
