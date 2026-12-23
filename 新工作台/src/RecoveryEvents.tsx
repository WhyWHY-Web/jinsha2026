import {ArrowLeft,ArrowUpRight,Download} from 'lucide-react'
import {eventSetNames as sourceEventNames,eventSets,eventSummary} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {Filter,PrimaryEvent} from '../server/recovery-types.ts'
import type {Context} from './recovery-data.ts'
import {eventText} from './recovery-data.ts'
import {csv,download} from './RecoveryTable'
const eventSetNames={...sourceEventNames,confirmed:'有首次达线'}

function exportEvents(cx:Context,rows:PrimaryEvent[]){
  const statusKeys=Object.keys(statusNames) as Array<keyof typeof statusNames>
  const headers=['样区','起月','结束月','雨格','纳入','可判','持续下降',...Object.values(statusNames),
    '判据','运行号','算法版本','林格证据']
  const table=rows.map(r=>{
    const q=new URLSearchParams({board:'study',mode:'recovery',runId:r.runId,layer:'progress',frame:String(r.lastFrame)})
    return [r.name,r.start,r.end,r.rain,r.included,r.judged,r.declined,...statusKeys.map(k=>r.statuses[k]),
      'P20 连续 2 月 · NDVI · 主试验',r.runId,cx.catalog.algorithm,new URL('?'+q,location.href).href]
  })
  download('金沙江-偏干时段对照-'+eventSetNames[cx.view.eventSet??'all']+'.csv',csv([headers,...table]),'text/csv')
}

export default function RecoveryEvents({cx}:{cx:Context}){
  const {view,change,catalog}=cx
  const current=view.eventSet??'all'
  const summary=eventSummary(catalog.primary,current)
  function open(r:PrimaryEvent,status?:Filter['status']){
    change({page:'map',runId:r.runId,layer:'progress',frame:r.lastFrame,cell:undefined,filter:status?{status}:{},
      rainMonth:undefined,rainGauge:undefined,review:undefined,groupA:undefined,groupB:undefined,
      zoom:undefined,panX:undefined,panY:undefined},true)
  }
  const count=(r:PrimaryEvent,status:Filter['status'],value:number,label:string)=>value?
    <button data-return={r.runId+'-'+status} aria-label={r.name+' '+eventText(r)+' '+label+' '+value+' 格'}
      onClick={()=>open(r,status)}>{value}</button>:<span className="rg-muted">0</span>
  return <section className="rg-surface rg-paper rg-event-index">
    <header><div className="rg-facets">
      <button onClick={()=>change({eventSet:undefined})}><ArrowLeft/>本区降水</button>
      <h2>跨区回升对照</h2></div>
      <button aria-label="导出时段 CSV" disabled={!summary.rows.length} onClick={()=>exportEvents(cx,summary.rows)}><Download/><span>导出时段</span>CSV</button>
    </header>
    <p>P20 连续两月 · NDVI 主试验。按样区和偏干起止月分组，同一林格跨事件分别计次。</p>
    <div className="rg-facets" role="group" aria-label="筛选时段组合">
      {eventSets.map(key=><button key={key} aria-pressed={current===key} onClick={()=>change({eventSet:key})}>
        {eventSetNames[key]} · {eventSummary(catalog.primary,key).rows.length}</button>)}
    </div>
    <div className="rg-explain" role="status">{summary.areas} 个样区 · {summary.rows.length} 个组合，共纳入 {summary.included} 格次。
      可判 {summary.judged}，持续下降 {summary.declined}，<b>首次达线 {summary.confirmed}</b>，随访缺测未定 {summary.unknown}。
      <p>筛选保留整个时段。点时段看全部林格，点带下划线的数字看对应林格。</p>
    </div>
    {!!summary.rows.length&&<div className="rg-scroll" tabIndex={0} key={current}>
      <table aria-label="各样区偏干时段主试验"><thead><tr>
        {['样区与时段','雨格','纳入','可判','持续下降','首次达线','随访缺测未定','完整随访未达'].map(k=><th key={k}>{k}</th>)}
      </tr></thead><tbody>{summary.rows.map(r=><tr key={r.runId} data-selected={r.runId===cx.info.runId}>
        <th scope="row"><button data-return={r.runId+'-all'} onClick={()=>open(r)}>
          <span>{r.name}<small>{eventText(r)}</small></span><ArrowUpRight/></button></th>
        <td>{r.rain}</td><td>{r.included}</td>
        <td>{count(r,'judged',r.judged,'可判')}</td><td>{count(r,'drop',r.declined,'持续下降')}</td>
        <td>{count(r,'confirmed',r.confirmed,'首次达线')}</td>
        <td>{count(r,'unknown',r.statuses.unknown,'随访缺测未定')}</td>
        <td>{count(r,'censored',r.statuses.censored,'完整随访未达')}</td>
      </tr>)}</tbody></table>
    </div>}
    <p>本表不沿用地图筛选。样区间的偏干月份可能重叠，缺测时无法判断是否回升。再旱、地类或质量变化和截尾记录见导出表。各区有效覆盖和随访条件不同，暂不据此排列恢复速度。</p>
  </section>
}
