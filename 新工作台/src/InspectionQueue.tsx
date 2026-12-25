import {useRef,useState} from 'react'
import {ArrowRight,Search} from 'lucide-react'
import type {AssessmentReport} from './ecology-types'
import {StationCheck} from './AssessmentReview'

const messages:Record<string,string>={
  incomplete:'输入不全',manual:'人工修订',months:'月份不全',monthlyMismatch:'月年不符',lapse:'温度订正',elevation:'高程不符',
  noLedger:'缺少台账',temperatureSource:'温度来源',rainSource:'降水来源',gradeFlip:'等级变化',ndviMissing:'绿度缺测',
  rainJump:'降水变化',tempJump:'气温变化',greenJump:'绿度变化',evi:'EVI 旁证',eeiJump:'EEI 变化',riskJump:'敏感性变化',
  noGrid:'格点缺测',rainDirection:'雨量方向',eeiFlip:'EEI 方向',riskFlip:'风险方向'
}
type Origin={id:string;year:number}
export function InspectionQueue({report,station,onAudit,onAssessment}:{
  report:AssessmentReport;station:string|null;onAudit?:(origin:Origin)=>void;onAssessment:(task?:'current'|'change')=>void
}){
  const review=report.quality.review
  const [id,choose]=useState(station??'')
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState('')
  const detail=useRef<HTMLDivElement>(null)
  const [part,setPart]=useState<'flags'|'inputs'|'sources'>('flags')
  function chooseStation(id:string){
    choose(id)
    detail.current?.scrollTo(0,0)
  }
  if(!review||review.year===null)return <div className="research-notice">
    <p>台账基准未提供逐年输入核查。请选择研究年份生成复核清单。</p>
    <button type="button" onClick={()=>onAssessment('change')}>选择两期对照</button>
  </div>
  const codes=[...new Set(review.records.flatMap(row=>row.flags.map(flag=>flag.code)))]
  const rows=review.records.filter(row=>(row.name+row.id).toLowerCase().includes(search.trim().toLowerCase())&&
    (!filter||row.flags.some(flag=>filter==='flagged'||filter===flag.code))).sort((a,b)=>b.flags.length-a.flags.length)
  const filtered=Boolean(search.trim()||filter)
  const current=rows.find(row=>row.id===id)??rows[0]
  return <section className="inspection-queue" aria-label="站点复核清单">
    <div className="inspection-index">
      <div className="inspection-caption">
        <h3>{report.scope.name} · <span>{review.before?review.before+' → ':''}{review.year}</span></h3>
        {filtered?<p className="inspection-match" role="status">匹配 {rows.length} / {review.records.length} 站
          <button type="button" onClick={()=>{setSearch('');setFilter('')}}>清除筛选</button>
        </p>:<p>{review.before?`${review.before} → ${review.year}：`:''}{review.records.length} 站参与核查，<strong>{review.flagged} 站需复核</strong>{review.excluded.length>0&&`，${review.excluded.length} 站排除`}</p>}
      </div>
      <div className="inspection-filters">
        <label><Search size={16}/><input type="search" aria-label="检索核查站点" placeholder="站名或站号" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <select value={filter} aria-label="筛选复核原因" onChange={e=>setFilter(e.target.value)}>
          <option value="">全部记录</option><option value="flagged">仅看有提示</option>
          {codes.map(code=><option value={code} key={code}>{messages[code]??code}</option>)}
        </select>
      </div>
      <div className="inspection-rows">
        {rows.map(row=><button type="button" key={row.id} aria-pressed={row.id===current.id} onClick={()=>chooseStation(row.id)}>
          <b>{row.name}</b><span>{[...new Set(row.flags.map(flag=>messages[flag.code]??flag.code))].slice(0,2).join('、')||'未触发复核线'}</span>
          <small>{row.flags.length?row.flags.length+' 项':'—'}</small></button>)}
      </div>
      {review.excluded.map(row=><p key={row.name}>排除 {row.name} · {row.reason}</p>)}
      <button type="button" onClick={()=>onAssessment()}>回到本次评估<ArrowRight size={15}/></button>
    </div>
    <div className="inspection-detail" ref={detail}>
      {current?<><div className="inspection-next">
        <h3 aria-live="polite">{current.name}<small>{current.id}</small></h3>
        <select className="inspection-select" aria-label="核查对象" value={current.id} onChange={e=>chooseStation(e.target.value)}>
          {rows.map(row=><option key={row.id} value={row.id}>{row.name}{row.id!==current.id&&' · '+(row.flags.length?row.flags.length+' 项':'无提示')}</option>)}
        </select>
        {onAudit && <select aria-label="打开气候台账" value="" onChange={event=>onAudit({id:current.id,year:Number(event.target.value)})}>
          <option value="" disabled>气候台账</option>
          {[current.earlier,current.current].map(r=>r&&<option key={r.year} value={r.year}>{r.year} 年气候台账</option>)}
        </select>}
      </div>
      <nav className="inspection-tabs" aria-label="本站复核内容">
        {([['flags','复核提示 '+current.flags.length],['inputs','输入对照'],['sources','来源与判据']] as const).map(([id,label])=>
          <button key={id} type="button" aria-pressed={part===id} onClick={()=>setPart(id)}>{label}</button>)}
      </nav>
      <StationCheck key={current.id} record={current} rainSha256={review.rainSha256} part={part} labels={messages}/>
      {part==='sources'&&<p className="inspection-note">{review.note}</p>}
      {part==='flags'&&<p className="inspection-note">提示用于确定复核次序，不能直接判定数据错误。</p>}</>:<p role="status">{filtered?'没有匹配的站点。请调整站名或复核原因。':'当前范围没有可复核的站点。'}</p>}
    </div>
  </section>
}
