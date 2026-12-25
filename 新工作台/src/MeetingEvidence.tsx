import {useState} from 'react'
import {CircleCheck,Clock3,FilePenLine,Maximize2,Search,X} from 'lucide-react'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import {periodCounts} from '../server/brief-facts.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {deltaLabel,dateLabel,type Context} from './recovery-data.ts'
import RecoveryMap from './RecoveryMap'
import {taskLabel,type LedgerState} from './ledger-state.ts'
import {useTheme} from './theme'

export function outcome(cx:Context,c:ResultCell){
  if(c.confirm!==null)return '第 '+c.confirm+' 期首次达线'
  if(c.status!=='unknown')return statusNames[c.status]
  const missing=cx.info.frames.flatMap((f,i)=>f.step&&f.step<=c.followed&&c.delta[i]===null?[f.step]:[])
  return '第 '+missing.join('、')+' 期缺测 · 未定'
}
function Compare({cx,cells}:{cx:Context;cells:ResultCell[]}){
  const dark=useTheme()==='dark'
  const palette=dark?['#32c79a','#b09ce8','#f2b646','#46b2d8']:['#186a58','#6e52a8','#b86a14','#216ca8']
  const warnStroke=dark?'#f2b646':'#b86a14'
  const {info,frame,change}=cx
  const periods=info.frames.flatMap((f,i)=>f.step?[{...f,index:i}]:[])
  const values=cells.flatMap(c=>periods.map(p=>c.delta[p.index]??0))
  const low=Math.floor(Math.min(-.04,...values)*50)/50,high=Math.ceil(Math.max(.02,...values)*50)/50
  const x=(i:number)=>56+504*(i+.5)/periods.length
  const y=(v:number)=>18+174*(high-v)/(high-low)
  const line=-info.spec.tolerance
  return <div className="mt-plot">
    <svg viewBox="-50 -12 610 220" role="img" aria-label={info.spec.index+' 随访同季偏差，间断表示缺测，虚线为回升线'}>
      {[high,0,low].filter(n=>Math.abs(y(n)-y(line))>34).map(n=><g key={n}><path d={'M54 '+y(n)+'H550'} stroke="currentColor" opacity=".2"/>
        <text x="46" y={y(n)+5} textAnchor="end">{n.toFixed(2)}</text></g>)}
      <path d={'M54 '+y(line)+'H550'} stroke={warnStroke} strokeDasharray="6 5"/>
      <text x="46" y={y(line)+5} textAnchor="end" style={{fill:warnStroke}}>{line}</text>
      {periods.map((f,i)=>frame===f.index&&<rect key={f.i} x={x(i)-15} y={6} width="30" height="190" fill="currentColor" opacity=".1"/>)}
      {cells.map((c,k)=><g key={c.id} stroke={palette[k]} strokeWidth="2.5">
        {periods.map((f,i)=>{
          const v=c.delta[f.index],prev=c.delta[f.index-1]
          if(v===null)return null
          return <g key={f.i}>
            {i>0&&prev!==null&&<line x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(v)}/>}
            <circle cx={x(i)} cy={y(v)} r={c.confirm===f.step?6:3} fill={c.confirm===f.step?(dark?'#0c1216':'#ffffff'):palette[k]}>
              <title>{c.id} · {dateLabel(f)} · {v}</title>
            </circle>
          </g>
        })}
      </g>)}
    </svg>
    <div className="mt-periods" role="group" aria-label="选择随访期">{periods.map((f,i)=><button key={f.i} onClick={()=>change({frame:f.index})}
      onKeyDown={event=>{
        const next=({ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:periods.length-1} as Record<string,number>)[event.key]
        if(next==null)return
        event.preventDefault()
        const target=event.currentTarget.parentElement?.querySelectorAll('button')[next]
        target?.focus()
        target?.click()
      }}
      title={dateLabel(f)} aria-label={`第${f.step}期`} aria-pressed={frame===f.index}><span>第</span>{f.step}<span>期</span></button>)}</div>
  </div>
}
export default function MeetingEvidence({cx,batch,ledger,edit,mobileMap}:{mobileMap:boolean;cx:Context;batch:Context;ledger:LedgerState;edit:()=>void}){
  const dark=useTheme()==='dark'
  const palette=dark?['#32c79a','#b09ce8','#f2b646','#46b2d8']:['#186a58','#6e52a8','#b86a14','#216ca8']
  const {visible,selected:c,info,change,frame}=cx
  const extra=cx.view.compareCells??[]
  const compare=(ids:string[])=>change({compareCells:ids.length?ids:undefined})
  const [full,toggle]=useState(false)
  const [searching,search]=useState(false)
  const statusFilter=cx.view.filter.status??'drop'
  const queue=<section className="mt-queue rg-surface" aria-label="复核林格">
      <header>
        {searching?<input type="search" autoFocus placeholder="输入格号" aria-label="查找复核林格" maxLength={6}
          value={cx.view.filter.search??''} onChange={e=>change({cell:undefined,filter:{...cx.view.filter,search:e.target.value.toUpperCase().replace(/[^RC0-9]/g,'')||undefined}})}/>:
          <h3>复核林格 <small>{visible.length}</small></h3>}
        <button aria-label={searching?'关闭搜索':'搜索林格'} onClick={()=>{
          if(searching)change({filter:{...cx.view.filter,search:undefined}})
          search(!searching)
        }}>{searching?<X/>:<Search/>}</button>
      </header>
      <div className="mt-filters">{([['drop','全部'],['confirmed','达线'],['unknown','未定']] as const).map(([status,name])=>
        <button key={status} aria-pressed={statusFilter===status}
          onClick={()=>change({cell:undefined,filter:{...cx.view.filter,status}})}>{name}</button>)}</div>
      <div className="mt-cells">{visible.map(r=><button key={r.id} className="mt-cell" aria-pressed={r.id===c?.id}
        aria-label={r.id+' '+outcome(cx,r)} onClick={()=>cx.choose(r.id)}>
        {r.confirm?<CircleCheck/>:<Clock3/>}<span className="mt-cell-id">{r.id}</span><small className="mt-cell-meta">{r.confirm?'第 '+r.confirm+' 期达线':r.status==='unknown'?'缺测未定':'暂未达线'}</small>
      </button>)}</div>
    </section>
  if(!c)return <div className="mt-body">
    {queue}
    <section className="rg-empty rg-surface" aria-live="polite">
      <h3>{cx.view.filter.search?'当前范围内没有匹配「'+cx.view.filter.search+'」的林格':'当前状态下没有林格'}</h3>
      <button onClick={()=>change({cell:undefined,filter:batch.view.filter})}>显示本次全部 {batch.visible.length} 格</button>
    </section>
  </div>
  const cells=[c,...extra.flatMap(id=>visible.filter(t=>t.id===id&&id!==c.id))].slice(0,4)
  const f=info.frames[frame]
  const counts=periodCounts(batch.visible,info.frames,frame)
  const firstHit=info.frames.findIndex(p=>p.step===c.confirm&&c.confirm!==null)
  return <div className="mt-body" data-mobile-map={mobileMap}>
    {queue}
    <div className={'mt-space'+(full?' mt-full':'')} onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
      <button className="mt-open-map" onClick={()=>toggle(!full)}>{full?<X/>:<Maximize2/>}{full?'返回任务':'全屏地图'}</button>
      <RecoveryMap cx={{...cx,rows:batch.visible}} playing={false} play={()=>{}}/>
    </div>
    <section className="mt-evidence rg-surface" aria-label="逐期依据">
      <h3>逐期依据</h3>
      <header><select aria-label="当前林格" value={c.id} onChange={e=>cx.choose(e.target.value)}>
        {visible.map(r=><option key={r.id}>{r.id}</option>)}</select><strong>{firstHit<0?outcome(cx,c):
          <button className="mt-first-hit" title="查看首次达线的读数" onClick={()=>change({frame:firstHit})}>{outcome(cx,c)}</button>}</strong>
      </header>
      <div className="mt-owner"><span>{taskLabel(ledger,c.id)} · 所属 5 km 降水网格 #{c.rainId}</span> <span>{f.step?`第 ${f.step} 期 · `:''}{dateLabel(f)}</span></div>
      {counts&&<p className="mt-period-summary" aria-live="polite">第 {counts.step} 期新增 {counts.new} 格、累计 {counts.cumulative} 格首次达线；当期有效 {counts.valid}/{counts.total} 格。</p>}
      <div className="mt-metric">
        <h3>{info.spec.index} 同季偏差</h3>
        <select value="" disabled={cells.length>=4||visible.length<=cells.length} aria-label="添加对比林格"
          onChange={e=>compare([...cells.slice(1).map(t=>t.id),e.target.value])}>
          <option value="" disabled>＋ 添加对比</option>{visible.filter(r=>!cells.includes(r)).map(t=><option key={t.id}>{t.id}</option>)}
        </select>
        <div className="mt-readings" aria-live="polite" aria-atomic="true">{cells.map((t,i)=><div key={t.id} data-missing={t.delta[frame]===null}>
          <b style={{color:palette[i]}}>{t.id}</b>
          <strong>{deltaLabel(t.delta[frame],5)}</strong><span>有效 {t.validity[frame]}/4</span>
          {i>0&&<button aria-label={'移除 '+t.id} onClick={()=>compare(extra.filter(id=>id!==t.id))}><X/></button>}
        </div>)}</div>
      </div>
      <Compare cx={cx} cells={cells}/>
      <small>连续两期 ≥ −{info.spec.tolerance} 时首次达线（空心点）。断线表示缺测。{c.change&&'地类或质量变化 '+c.change}</small>
      <div className="mt-actions">
        <details><summary>逐期数值与判据</summary>
      {c.confirm!==null&&<small className="mt-confirm">第 {c.confirm-1}、{c.confirm} 期偏差 {info.frames.flatMap((p,i)=>p.step===c.confirm!-1||p.step===c.confirm?[c.delta[i]]:[]).join('、')}。
        {info.frames.map((p,i)=>p.step===c.confirm!+1&&<span key={i}> 第 {p.step} 期 {c.delta[i]??'缺测'}{c.delta[i]!==null&&c.delta[i]!< -info.spec.tolerance?'，再次低于回升线。':'。'}</span>)}</small>}
        <div className="rg-scroll"><table><thead><tr><th>随访期</th>{cells.map(t=><th key={t.id}>{t.id} · 偏差 / 有效子格</th>)}</tr></thead>
          <tbody>{info.frames.map((p,i)=>p.step&&<tr key={i}><th><button onClick={()=>change({frame:i})}>{p.step} · {dateLabel(p)}</button></th>
            {cells.map(t=><td key={t.id}>{t.delta[i]??'缺测'} / {t.validity[i]}</td>)}</tr>)}</tbody></table></div>
        </details>
        <button className="rg-primary" onClick={edit}><FilePenLine/>记录依据</button>
      </div>
    </section>
  </div>
}
