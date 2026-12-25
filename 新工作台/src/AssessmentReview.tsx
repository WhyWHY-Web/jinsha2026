import {useState} from 'react'
import {ClipboardList,TriangleAlert} from 'lucide-react'
import {assessmentChecks,type AssessmentReview,type StationReview} from '../server/assessment-review.ts'
import './assessment-review.css'

type Period=StationReview['current']
const fmt=(v:number|null,digits=3)=>v===null?'缺测':Number(v.toFixed(digits)).toLocaleString('zh-CN',{maximumFractionDigits:digits})
const evidenceRows:[string,(p:Period)=>number|null,number?][]=[
  ['年度原温 ℃',p=>p.originalTemp],['月均温汇总 ℃',p=>p.monthly.temp],['台账温度 ℃',p=>p.ledgerTemp],
  ['采用温度 ℃',p=>p.temp],['年度原雨量 mm',p=>p.originalRain],['月雨量汇总 mm',p=>p.monthly.precip],
  ['台账雨量 mm',p=>p.ledgerRain],['采用雨量 mm',p=>p.precip],['情景雨量 mm',p=>p.modeledRain],
  ['邻近 CHIRPS mm',p=>p.chirps],['遥感 NDVI',p=>p.ndvi,4],['同源 EVI',p=>p.evi,4],
  ['EEI 生态筛查指数',p=>p.eei,4],['换源 EEI',p=>p.ledgerEei,4],['风险敏感性',p=>p.risk,4],['换源敏感性',p=>p.ledgerRisk,4]
]
export function StationCheck({record:r,rainSha256,part,labels}:{
  record:StationReview;rainSha256?:string|null;part?:'flags'|'inputs'|'sources';labels?:Record<string,string>
}){
  const {current:a,earlier:b,rainCell}=r
  const groups=new Map<string,string[]>()
  if(part==='flags'){
    for(const flag of r.flags){
      const messages=groups.get(flag.code)??[]
      messages.push(flag.message)
      groups.set(flag.code,messages)
    }
  }
  return <section className="ar-check" aria-label={r.name+'的输入核查'}>
    {!part&&<div className="ar-title">{r.flags.length?<TriangleAlert/>:<ClipboardList/>}
      <strong>{r.name} · {r.flags.length?'需复核 '+r.flags.length+' 项':'未触发项目复核线'}</strong>
    </div>}
    {!part&&!!r.flags.length&&<ul>{r.flags.map(f=><li key={f.code+f.message}>{f.message}</li>)}</ul>}
    {groups.size>0&&<ul>{Array.from(groups,([code,messages])=>
      <li key={code}><span>{labels?.[code]??code}</span>
        <div>{messages.map((message,index)=><p key={index}>{message}</p>)}</div>
      </li>)}</ul>}
    {part==='flags'&&!r.flags.length&&<p>未触发项目复核线。可切换到输入对照，逐项核查观测值。</p>}
    {(!part||part==='inputs')&&<table aria-label="气候档案、邻近采样与换源比较">
      <thead><tr><th>核查项</th>{b&&<th>{b.year}</th>}<th>{a.year}</th>{b&&<th>变化</th>}</tr></thead>
      <tbody>{evidenceRows.map(([label,read,digits])=>{
        const x=read(a),y=b?read(b):null,d=x!==null&&y!==null?x-y:null
        return <tr key={label}><th scope="row">{label}</th>{b&&<td>{fmt(y,digits)}</td>}<td>{fmt(x,digits)}</td>
          {b&&<td>{d===null?'—':(d>0?'+':'')+fmt(d,digits)}</td>}</tr>
      })}</tbody>
    </table>}
    {(!part||part==='sources')&&<>
    {[b,a].map((p,i)=>p&&<p key={i}>{p.year} 年 · 采用等级 {p.grade??'缺测'} · 换源等级 {p.ledgerGrade??'缺测'}{p.gradeFlip?'，分级对来源敏感':''}。
      月表 {p.monthly.months} 个不同月份 / {p.monthly.rows} 行，月年汇总{p.monthly.ok?'相符':'待查'}。
      月表站高 {fmt(p.monthly.stationM)} m，格点 {fmt(p.monthly.gridM)} m，登记 {fmt(r.elevation)} m。
      月温订正算术最大残差 {fmt(p.monthly.lapseError,4)} ℃。{p.manual?'采用了人工修订。':''}</p>)}
    <p>{rainCell?'最近 CHIRPS 采样点 '+rainCell.id+'，距登记位置 '+fmt(rainCell.km,2)+' km。邻近站可共用一个采样点。':'缺少 CHIRPS 旁证。'}
      换源仅替换未人工修订的气象输入，保留原情景和固定背景。</p>
    <details open={part==='sources'||undefined}><summary>核查条件与局限</summary>
      {Object.entries(assessmentChecks).map(([k,s])=><p key={k}>{s}</p>)}
      {r.unusual&&<p>同跨度独立于本次两端的可用差值对数与标准化偏差。{Object.entries(r.unusual).map(([key,u])=>
        <span key={key}>{key==='ndvi'?'绿度':key==='precip'?'降水':'气温'} {u.n} 对，{u.z===null?'不判定':'z = '+fmt(u.z)}。 </span>)}</p>}
      {rainSha256&&<p>CHIRPS 源档案 SHA-256 <code>{rainSha256}</code></p>}
    </details>
    </>}
  </section>
}

export function ReviewPanel({review,station}:{review?:AssessmentReview;station?:string}){
  const [id,set]=useState('')
  if(!review)return <p className="eco-note">历史成果未附核查明细，请按原条件重新评估。</p>
  const sorted=[...review.records].sort((a,b)=>b.flags.length-a.flags.length)
  const record=sorted.find(s=>s.id===(station??id))??(station?undefined:sorted[0])
  return <div className="ar-panel">
    <p>{review.note}</p>
    {review.excluded.length>0&&<p>排除 {review.excluded.map(r=>r.name).join('、')}，缺少唯一有效的评估输入。</p>}
    {record&&<details open={station!==undefined||sorted.length===1}>
      <summary>逐站查看月表、邻近采样与换源结果</summary>
      {!station&&sorted.length>1&&<select aria-label="核查站点" value={record.id} onChange={e=>set(e.target.value)}>
        {sorted.map(r=><option key={r.id} value={r.id}>{r.name} · {r.flags.length?r.flags.length+' 项需复核':'未触发'}</option>)}
      </select>}
      <StationCheck record={record} rainSha256={review.rainSha256}/>
    </details>}
  </div>
}
