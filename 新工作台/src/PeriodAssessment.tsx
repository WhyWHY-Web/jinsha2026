import {lazy,Suspense,useState} from 'react'
import {ArrowUpRight,Download,TriangleAlert} from 'lucide-react'
import type {PeriodAssessment as Summary,PeriodScope} from '../server/period-assessment.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import type {HistoryStation,YearMetric} from '../server/year-types.ts'
import {downloadText} from './assessment-export'
import {annualLabels,periodCsv,reading} from './year-series'
import {Modal} from './RecoveryEvidence'

const {from,to}=studyWindow
const BasinPeriod=lazy(()=>import('./BasinPeriod'))
type ScopeProps={scope:PeriodScope;station:HistoryStation;choose:(scope:PeriodScope)=>void}
export function ScopePicker({scope,station,choose}:ScopeProps){
  return <select aria-label="年度序列统计范围" value={scope} onChange={e=>choose(e.target.value as PeriodScope)}>
    <option value="all">全站均值</option>
    <option value="zone">{station.zone}均值</option>
    <option value="station">{station.name}站</option>
  </select>
}

export function PeriodAssessment({summary,station,choose,locate,close}:Omit<ScopeProps,'scope'>&{
  summary:Summary;locate:(metric:YearMetric,before:number,year:number)=>void;close:()=>void
}){
  const [basin,setBasin]=useState(false)
  const {stations,basins,basinCount,metrics}=summary
  const sensitive=metrics.filter(m=>m.opposite).map(m=>annualLabels[m.metric].short)
  const incomplete=metrics.filter(m=>m.n!==stations.length)
  return <Modal title={windowLabel+' 年 · 全期评估'} close={close}>
    <div className="period-views rg-toggle" role="group" aria-label="全期评估依据">
      <button aria-pressed={!basin} onClick={()=>setBasin(false)}>逐年站点</button>
      <button aria-pressed={basin} onClick={()=>setBasin(true)}>流域遥感</button>
    </div>
    {basin?<Suspense fallback={<p role="status">读取流域遥感证据…</p>}><BasinPeriod/></Suspense>:<>
    <div className="period-tools">
      <ScopePicker scope={summary.scope} station={station} choose={choose}/>
      <span>{stations.length} 站 · 覆盖 {basins} / {basinCount} 个子流域</span>
      <button onClick={()=>downloadText('金沙江-'+summary.name+'-'+windowLabel+'-全期评估.csv',periodCsv(summary),'text/csv;charset=UTF-8')}>
        <Download/>导出全期评估 CSV</button>
    </div>
    <p className="period-method">逐指标保留全期有值的站点，按站等权平均。首尾差为 {to} 年减 {from} 年，阶段差为 {to-2}—{to} 年均值减 {from}—{from+2} 年均值。点击首尾差或最大年际变化，可在地图上对照两年。</p>
    <table className="period-table" aria-label="全期生态指标对比">
      <thead><tr><th>指标 · 单位</th><th>站数</th><th>{from}</th><th>{to}</th><th>首尾差</th><th>阶段差</th><th>最大年际变化</th></tr></thead>
      <tbody>{metrics.map(m=>{
        const meta=annualLabels[m.metric],peak=m.peak
        const value=(v:number|null,signed=false)=>reading(m.metric,v,signed)
        return <tr key={m.metric} data-metric={m.metric}>
          <th scope="row" title={meta.source}>{meta.short}{meta.unit&&<small> · {meta.unit}</small>}</th>
          <td data-label="站数">{m.n}</td>
          <td data-label={from}>{value(m.first)}</td><td data-label={to}>{value(m.last)}</td>
          <td data-label="首尾差"><button disabled={!m.n} aria-label={meta.short+'首尾年双图'} onClick={()=>locate(m.metric,from,to)}>
            {value(m.delta,true)}<ArrowUpRight/></button></td>
          <td data-label="阶段差" data-opposite={m.opposite}>{m.opposite&&<TriangleAlert aria-label="方向相反"/>}{value(m.stage,true)}</td>
          <td data-label="最大年际变化">{peak?<button aria-label={meta.short+'最大年际变化双图'} onClick={()=>locate(m.metric,peak.year-1,peak.year)}>
            <small>{peak.year-1}→{peak.year}</small>{value(peak.delta,true)}<ArrowUpRight/></button>:m.n?'无变化':'缺测'}</td>
        </tr>
      })}</tbody>
    </table>
    {!!sensitive.length&&<p className="period-warning"><TriangleAlert/>{sensitive.join('、')}的首尾差与阶段差方向相反。结论受起止年份影响，需结合逐年序列核查。</p>}
    {!!incomplete.length&&<p>全期缺测，已排除 {incomplete.map(m=>annualLabels[m.metric].short+'（'+stations.filter(s=>!m.ids.includes(s.id)).map(s=>s.name).join('、')+'）').join('，')}。</p>}
    <p>NDVI 反映站点缓冲区绿度。EEI 采用固定覆盖背景，跨年差由降水驱动。敏感性、水源涵养和碳密度为模型估算。站点均值不代表全流域面积均值，阶段差不能证明长期趋势或归因。</p>
    <details><summary>站点、算法与核查口径</summary>
      <p>{stations.map(s=>s.name).join('、')}。按相邻日历年的差值绝对值确定最大变化，并列时取最早一对。计算使用原精度，表格按指标显示小数位数。复核提示保留在站点表中，未经核实的记录不自动改值。</p>
      <p>{summary.method} · 修订 {summary.revision} · 年度评估指纹见 CSV</p>
    </details>
    </>}
  </Modal>
}
