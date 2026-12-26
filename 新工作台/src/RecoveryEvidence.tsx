import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {ArrowUpRight,BookOpenCheck,ChevronLeft,ChevronRight,ClipboardPlus,FileSearch,RefreshCw,X} from 'lucide-react'
import {forestNames} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import {referenceYears,studyYears} from '../server/study-window.ts'
import type {Evidence,ResultCell} from '../server/recovery-types.ts'
import {dateLabel,deltaLabel,display,path,phaseName,useRecovery,type Context,type JobError} from './recovery-data.ts'
const Charts=lazy(()=>import('./RecoveryCharts'))

export function Feedback({error,retry,reset,label}:{error?:JobError;retry:()=>void;reset?:()=>void;label?:string}){
  const [slow,setSlow]=useState(false)
  useEffect(()=>{
    if(error){setSlow(false);return}
    const timer=window.setTimeout(()=>setSlow(true),8000)
    return ()=>window.clearTimeout(timer)
  },[error])
  return <div className="rg-feedback" role={error?'alert':'status'}>{error?<><strong>{error.status===409?'版本不一致':error.status===403?'访问权限受限':'暂时无法读取'}</strong>
    <span>{error.message}</span><button type="button" onClick={retry}><RefreshCw/>重新载入</button>
    <button type="button" onClick={retry}>重试</button>
    {reset&&<button type="button" onClick={reset}>恢复主试验</button>}</>:<><i/>{label??'正在核对研究资料…'}{slow&&<button type="button" onClick={()=>location.reload()}><RefreshCw/>重新加载</button>}</>}</div>
}
export function Modal({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const dialog=ref.current!,before=document.activeElement as HTMLElement|null
    dialog.showModal()
    return ()=>{dialog.close();before?.focus({preventScroll:true})}
  },[])
  return <dialog ref={ref} className="rg-modal" aria-label={title} onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>{title}</h2><button onClick={close} aria-label="关闭对话框"><X/></button></header>
    <div className="rg-modal-body">{children}</div>
  </dialog>
}
function PeriodTable({e,cx}:{e:Evidence;cx:Context}){
  const {frame,change,info}=cx
  const current=e.observations[frame]
  const month=e.months.find(r=>r.month===current.end.slice(0,7))!
  const children=current.children
  return <>
    <div className="rg-modal-player">
      <button aria-label="证据上一期" disabled={!frame} onClick={()=>change({frame:frame-1})}><ChevronLeft/></button>
      <strong>{dateLabel(current)} · {phaseName[current.phase]}</strong>
      <button aria-label="证据下一期" disabled={frame===e.observations.length-1} onClick={()=>change({frame:frame+1})}><ChevronRight/></button>
    </div>
    <p>降水网格 #{e.cell.rainId} · {month.month} 月雨量 {display(month.p,1)} mm，近三月累计 {display(month.p3,1)} mm，参考线 {display(month.threshold,1)} mm（{month.peers} 年）。事件期累计 P3 缺口 {display(e.exposure.deficit,1)} mm，滚动窗口重叠。</p>
    <h3>本格为何得到这个结局</h3>
    <p>偏干按雨量格筛查，不能代替根区水分。事件期有 {e.cell.valid}/{e.cell.total} 期偏差可用，中位偏差 {deltaLabel(e.cell.impact)}。
      持续下降要求相邻两期均 ≤ −{info.spec.drop}。{e.cell.decline===null?'当前未确认持续下降，不能推算回升时间。':
        '第 '+e.cell.decline+' 期确认持续下降。随访 '+e.cell.followed+' 期，其中 '+e.cell.missing+' 期缺测。连续两期均 ≥ −'+info.spec.tolerance+' 才能确认回升，缺测会中断连续计数。'}
      结局为{statusNames[e.cell.status]}。</p>
    <h3>子格观测与质量</h3>
    <p>MOD13Q1 · 指数原始整数乘 0.0001。标记按当前 {info.spec.index} 筛选，原值保留以供核查。</p>
    <div className="rg-scroll" tabIndex={0}><table>
      <thead><tr>{['原始序号','合成选日','NDVI','EVI','VI QA','可靠性','判读'].map(k=><th key={k}>{k}</th>)}</tr></thead>
      <tbody>{children.map(child=><tr key={child.id}><th>{child.id}</th><td>{child.date??'无效'}</td><td>{child.ndvi}</td><td>{child.evi}</td>
        <td>{child.quality}</td><td>{child.reliability}</td><td>{child.reasons.join('、')||'合格'}</td></tr>)}</tbody></table></div>
    <p>同历序有效中位数 {display(current.baseline,4)}，至少需要 4 年。{current.reference.map((v,i)=>referenceYears[i]+' 年 '+display(v,4)).join(' · ')}</p>
    <h3>逐期判读</h3>
    <div className="rg-scroll" tabIndex={0}><table>
      <thead><tr>{['合成起止','阶段','有效子格','参照年数','观测','参照','偏差','依据'].map(k=><th key={k}>{k}</th>)}</tr></thead>
      <tbody>{e.observations.map((o,i)=><tr key={o.i} data-selected={i===frame}><th><button onClick={()=>change({frame:i})}>{dateLabel(o)}</button></th>
        <td>{phaseName[o.phase]}{o.step}</td><td>{o.valid}/4</td><td>{o.years}/{referenceYears.length}</td><td>{display(o.value,4)}</td><td>{display(o.baseline,4)}</td>
        <td>{deltaLabel(o.delta)}</td><td>{o.value===null?'子格不足':o.baseline===null?'参照不足':o.phase==='event'&&o.delta!<=-info.spec.drop?'达到下降线':
        o.phase==='after'&&e.cell.decline!==null&&o.step!<=e.cell.followed&&o.delta!>=-info.spec.tolerance?'达到回升线':'—'}</td></tr>)}</tbody></table></div>
    <h3>林地与地形背景</h3>
    <p>坐标 {e.cell.lon}°E，{e.cell.lat}°N。坡向 {display(e.cell.aspect,1)}°，方向一致度 {display(e.cell.dirR,3)}，{e.cell.demCount} 个高程计算格。{e.cell.soilId?'土点 '+e.cell.soilId+'，最近距离 '+display(e.cell.soilM)+' m。':'1.4 km 内无合格土点。'}</p>
    <div className="rg-scroll"><table><thead><tr><th>MCD12Q1</th>{studyYears.map(y=><th key={y}>{y}</th>)}</tr></thead>
      <tbody>{[e.cover,e.landQA,e.landWater,e.forest].map((row,i)=><tr key={i}><th>{['类型','QC','LW','通过'][i]}</th>
        {row.map((v,j)=><td key={j}>{typeof v==='boolean'?(v?'是':'否'):v}</td>)}</tr>)}</tbody></table></div>
  </>
}
export function confirmText(c:ResultCell,cx:Context) {
  const f=c.confirm!==null?cx.info.frames.find(p=>p.step===c.confirm):null
  return f?'第 '+c.confirm+' 期 · '+dateLabel(f):statusNames[c.status]
}

function EvidenceSteps({e,cx}:{e:Evidence;cx:Context}){
  const {cell:c,exposure,observations}=e
  const event=observations.filter(o=>o.phase==='event')
  const after=observations.filter(o=>o.phase==='after').slice(0,c.followed)
  const vegetation=c.decline!==null?event[c.decline-1]:event.find(o=>o.delta===null)??event.at(-1)
  const outcome=c.confirm!==null?after[c.confirm-1]:after.find(o=>o.delta===null)??after.at(-1)
  const focus=(o:typeof vegetation)=>{
    if(o)cx.change({frame:observations.indexOf(o)})
  }
  return <div className="rg-current" role="group" aria-label="林格判读过程" data-status={c.status}>
    <button title="进入事件库核对该雨格的首月" onClick={()=>cx.change({
      page:'events',rainMonth:exposure.start,rainGauge:c.rainId},true)}>
      <strong>偏干 {exposure.duration} 个月<ArrowUpRight/></strong>
      <small>{exposure.start} 起</small>
    </button>
    <button onClick={()=>focus(vegetation)} disabled={!vegetation} title="定位持续下降的确认期，未确认时查看首个缺测期或事件末期">
      <strong>{c.decline!==null?'第 '+c.decline+' 期持续下降':c.status==='noDrop'?'未检出持续下降':'下降未判定'}</strong>
      <small>有效 {c.valid}/{c.total} · 中位 {deltaLabel(c.impact)}</small>
    </button>
    <button onClick={()=>focus(outcome)} disabled={!outcome} title={outcome?'定位回升确认期、随访缺测期或末次随访':'未进入有效随访'}>
      <strong>{c.decline===null&&c.status==='noDrop'?'无回升判据':statusNames[c.status]}</strong>
      <small>{c.confirm!==null?'第 '+c.confirm+' 期确认':c.followed?'随访 '+c.followed+' 期 · 缺 '+c.missing+' 期':'无法估计回升时间'}</small>
    </button>
  </div>
}

export function RecoveryEvidence({cx,pause}:{cx:Context;pause:()=>void}){
  const {info,visible,selected:c,frame,change,choose}=cx
  const [open,setOpen]=useState(false)
  const response=useRecovery<Evidence>(c?path(info.runId)+'cells/'+c.id:null,info.runId)
  if(!c)return <section className="rg-surface rg-empty"><FileSearch/><h3>这个组合有 0 个候选林格</h3><p>无法估计受抑程度或回升时间。可以保留当前条件查看分组支持。</p>
    <button onClick={()=>change({filter:{}},true)}>清除筛选</button></section>
  const e=response.value
  const current=e?.observations[frame]
  const mismatch=e&&e.cell.id!==c.id
  const cause=current?.value===null?'可用子格不足':current?.baseline===null?'同季参照不足':current?.phase==='cross'?'跨事件边界，未纳入判读':''
  return <section className="rg-surface rg-evidence" id="grid-evidence" aria-label="选中林格证据" tabIndex={-1} onClickCapture={pause}>
    <header><label>林格<select aria-label="选中林格" value={c.id} onChange={event=>choose(event.target.value)}>
      {visible.map(r=><option key={r.id} value={r.id}>{r.id}</option>)}</select></label>
      <span className="rg-muted">{forestNames[c.forestType]} · 降水网格 #{c.rainId}</span>
      <button onClick={()=>change({page:'reviews',review:undefined},true)}><ClipboardPlus/>复核</button>
    </header>
    <div className="rg-attributes">
      <span>海拔 <b>{display(c.z)} m</b></span><span>{c.face} · 坡度 <b>{display(c.slope,1)}°</b></span>
      <span>黏粒 <b>{display(c.clay,1)}{c.clay!==null?'%':''}</b></span>
      <span>{c.soilId?c.soilId+' · '+display(c.soilM)+' m':'土点缺测'}</span>
    </div>
    {!e||mismatch?<Feedback error={mismatch?{status:409,message:'林格编号与响应不符。'}:response.error} retry={response.retry} label="读取逐期质量与降水证据…"/>:
    <>
      <EvidenceSteps e={e} cx={cx}/>
      <Suspense fallback={<div className="rg-feedback" role="status">正在载入曲线…</div>}><Charts e={e} info={info} frame={frame} pick={i=>change({frame:i})}/></Suspense>
      <footer><div><strong>{current?.start} · {deltaLabel(current?.delta)}</strong>
        <small>{current?.valid}/4 子格有效 · 参照 {current?.years}/5 年{cause?' · '+cause:''}</small></div>
        {current&&<button title="查看本期所在年份的站点背景，站点与林格分开计算" onClick={()=>change({
          page:'years',trendStation:info.spec.area,trendYear:Number(current.start.slice(0,4)),trendMetric:'ndvi',trendMode:'previous',trendScope:'station'
        },true)}>站点年景<ArrowUpRight/></button>}
        <button onClick={()=>setOpen(true)}><BookOpenCheck/>逐期证据<ArrowUpRight/></button></footer>
      {open&&<Modal title={c.id+' · 逐期证据'} close={()=>setOpen(false)}><PeriodTable e={e} cx={cx}/></Modal>}
    </>}
  </section>
}
