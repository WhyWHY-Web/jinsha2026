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
  report:AssessmentReport;station:string|null;onAudit:(origin:Origin)=>void;onAssessment:(task?:'current'|'change')=>void
}){
  const review=report.quality.review
  const [id,choose]=useState(station??'')
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState('')
  const detail=useRef<HTMLDivElement>(null)
  if(!review||review.year===null)return <div className="research-notice">
    <p>台账基准未提供逐年输入核查。请选择研究年份生成复核清单。</p>
    <button type="button" onClick={()=>onAssessment('change')}>选择两期对照</button>
  </div>
  const codes=[...new Set(review.records.flatMap(row=>row.flags.map(flag=>flag.code)))]
  const rows=review.records.filter(row=>(row.name+row.id).toLowerCase().includes(search.trim().toLowerCase())&&
    (!filter||row.flags.some(flag=>filter==='flagged'||filter===flag.code))).sort((a,b)=>b.flags.length-a.flags.length)
  const current=rows.find(row=>row.id===id)??rows[0]
  return <section className="inspection-queue" aria-label="站点复核清单">
    <div className="inspection-index">
      <div className="inspection-caption">
        <h3>{report.scope.name} · {review.before?review.before+' → ':''}{review.year}</h3>
        <p>{review.records.length} 站参与核查，<strong>{review.flagged} 站有提示</strong>，{review.excluded.length} 站排除</p>
      </div>
      <div className="inspection-filters">
        <label><Search size={16}/><input type="search" aria-label="检索核查站点" placeholder="站名或站号" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <select value={filter} aria-label="筛选复核原因" onChange={e=>setFilter(e.target.value)}>
          <option value="">全部记录</option><option value="flagged">仅看有提示</option>
          {codes.map(code=><option value={code} key={code}>{messages[code]??code}</option>)}
        </select>
      </div>
      <div className="inspection-rows">
        {rows.map(row=><button type="button" key={row.id} aria-pressed={row.id===current.id} onClick={()=>{
          choose(row.id)
          detail.current?.scrollTo(0,0)
          if(matchMedia('(max-width:800px)').matches)detail.current?.scrollIntoView({block:'start'})
        }}>
          <b>{row.name}</b><span>{[...new Set(row.flags.map(flag=>messages[flag.code]??flag.code))].join('、')||'未触发复核线'}</span>
          <small>{row.flags.length?row.flags.length+' 项':'—'}</small></button>)}
        {!rows.length&&<p role="status">没有符合条件的站点。<button type="button" onClick={()=>{setSearch('');setFilter('')}}>清除筛选</button></p>}
      </div>
      {review.excluded.map(row=><p key={row.name}>排除 {row.name} · {row.reason}</p>)}
      <button type="button" onClick={()=>onAssessment()}>回到本次评估<ArrowRight size={15}/></button>
    </div>
    <div className="inspection-detail" ref={detail}>
      {current?<><div className="inspection-next">
        <span>原始输入与旁证</span>
        {[current.earlier,current.current].map(r=>r&&<button type="button" key={r.year} onClick={()=>onAudit({id:current.id,year:r.year})}>{r.year} 年气候台账</button>)}
      </div>
      <StationCheck key={current.id} record={current} rainSha256={review.rainSha256}/></>:<h3>请从清单选取有记录的站点</h3>}
    </div>
    <p className="inspection-note">{review.note} 提示用于确定复核次序，不能直接判定数据错误。</p>
  </section>
}
