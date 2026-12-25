import { useId } from 'react'
import { ArrowRight, CalendarDays, ChevronUp, Database, MapPin, ShieldAlert } from 'lucide-react'
import { plans, shortlist, type Plan, type Screen, type StudyRow, type StudySettings } from './rain-study'
import type { DashboardView } from './view-query'

type Props={
  scopeName:string
  stationCount:number|null
  settings:StudySettings
  page:NonNullable<DashboardView['study']>
  active?:StudyRow
  screen:Screen|null
  plan:Plan
  revision?:number
  failed:boolean
  onSources:()=>void
}

export default function StudyFooter({scopeName,stationCount,settings,page,active,screen,plan,revision,failed,onSources}:Props) {
  const id=useId()
  const {base,year,budget}=settings
  const showList=page==='overview' || page==='field'
  const picks=screen && showList?shortlist(screen,plan):null
  const comparable=screen?.valid.filter(row=>!showList || plan!=='low' || row.gap!==null).length
  const missing=page==='site' && active && !active.validPair?active.missing.join('、'):null
  const issue=failed?'资料读取未完成':year<=base?'请核对年份':stationCount===null || revision===undefined?'正在读取资料':
    !screen?'年份无档案':stationCount===0?'范围内无站点':missing?'本站资料缺测':!comparable?'无可比站点':null
  return <footer className="study-status" aria-label="研究状态">
    <div className="study-status-context" aria-live="polite" aria-atomic="true">
      <span className="study-status-area"><MapPin/><span title={scopeName}>{scopeName}</span><b>{stationCount ?? '—'} 站</b></span>
      <span className="study-status-years"><CalendarDays/>{base} <ArrowRight/> {year}</span>
      {!issue && <span className="study-status-detail">
        {picks?<>{plans[plan]}<i/>候选 {picks.length} 站<i/>拟核查 {Math.min(picks.length,budget)} 站</>:
          page==='site'?active?.station.name:page==='test'?'历史选站回放':'政策与研究'}
      </span>}
    </div>
    <span className="study-status-notice"><ShieldAlert/>{issue ?? <><span>筛查结果</span>须经地面核验</>}</span>
    <button type="button" className="study-status-info" popoverTarget={id} aria-label="数据说明">
      <Database/><span>数据说明</span><ChevronUp/>
    </button>
    <section popover="auto" id={id} className="study-status-panel" aria-label="数据说明">
      <h3>数据说明</h3>
      <p>{scopeName} · {stationCount ?? '—'} 站　{base} → {year} 年</p>
      {page==='site' && active && <p>{active.station.name}{missing && ' · 缺少'+missing}</p>}
      {issue?<p>{issue}</p>:picks && <p>{plans[plan]} · 可比 {comparable} 站，候选 {picks.length} 站<br/>
        {picks.length?'拟核查 '+picks.slice(0,budget).map(row=>row.station.name).join('、'):'没有符合当前规则的站点'}</p>}
      {picks && stationCount!==null && comparable!==undefined && comparable<stationCount &&
        <p>资料不足 {stationCount-comparable} 站，未纳入候选。{plan==='low' && '需有此前连续五年 NDVI。'}</p>}
      <dl>
        <dt>植被绿度</dt><dd>MODIS MOD13Q1 站点缓冲区年值</dd>
        <dt>气候资料</dt><dd>NASA POWER MERRA-2{revision!==undefined && <> · 修订 {revision}</>}</dd>
        <dt>流域与河网</dt><dd>HydroBASINS / HydroRIVERS</dd>
      </dl>
      <p>站点变化不能代表全流域面积变化。请先比对同季影像，再用样地观测核实异常。</p>
      {page!=='sources' && <button type="button" onClick={event=>{event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();onSources()}}>政策与方法依据 <ArrowRight size={15}/></button>}
    </section>
  </footer>
}
