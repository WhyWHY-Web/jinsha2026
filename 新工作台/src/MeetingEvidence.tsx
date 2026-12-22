import {useState} from 'react'
import {Maximize2,X} from 'lucide-react'
import {statusNames} from '../server/recovery-common.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {deltaLabel,dateLabel,type Context} from './recovery-data.ts'
import {RecoveryMap} from './RecoveryMap'
import {taskLabel,type LedgerState} from './review-ledger.ts'

export function outcome(cx:Context,c:ResultCell){
  if(c.confirm!==null)return '第 '+c.confirm+' 期首次达线'
  if(c.status!=='unknown')return statusNames[c.status]
  const missing=cx.info.frames.flatMap((f,i)=>f.step&&f.step<=c.followed&&c.delta[i]===null?[f.step]:[])
  return '第 '+missing.join('、')+' 期缺测 · 未定'
}
const palette=['#55e1de','#ffc276','#bedb88','#e2b6fa']
function Compare({cx,cells}:{cx:Context;cells:ResultCell[]}){
  const {info,frame,change}=cx
  const periods=info.frames.flatMap((f,i)=>f.step?[{...f,index:i}]:[])
  const values=cells.flatMap(c=>periods.map(p=>c.delta[p.index]??0))
  const low=Math.floor(Math.min(-.04,...values)*50)/50,high=Math.ceil(Math.max(.02,...values)*50)/50
  const x=(i:number)=>56+504*(i+.5)/periods.length
  const y=(v:number)=>18+174*(high-v)/(high-low)
  const line=-info.spec.tolerance
  return <div className="mt-plot">
    <svg viewBox="0 0 560 208" role="img" aria-label={info.spec.index+' 随访同季偏差，间断表示缺测，虚线为回升线'}>
      {[high,0,low].filter(n=>Math.abs(y(n)-y(line))>18).map(n=><g key={n}><path d={'M54 '+y(n)+'H550'} stroke="currentColor" opacity=".2"/>
        <text x="46" y={y(n)+5} textAnchor="end">{n.toFixed(2)}</text></g>)}
      <path d={'M54 '+y(line)+'H550'} stroke="#f1d8a3" strokeDasharray="6 5"/>
      <text x="46" y={y(line)+5} textAnchor="end" style={{fill:'#f1d8a3'}}>{line}</text>
      {periods.map((f,i)=>frame===f.index&&<rect key={f.i} x={x(i)-15} y={6} width="30" height="190" fill="currentColor" opacity=".1"/>)}
      {cells.map((c,k)=><g key={c.id} stroke={palette[k]} strokeWidth="2.5">
        {periods.map((f,i)=>{
          const v=c.delta[f.index],prev=c.delta[f.index-1]
          if(v===null)return null
          return <g key={f.i}>
            {i>0&&prev!==null&&<line x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(v)}/>}
            <circle cx={x(i)} cy={y(v)} r={c.confirm===f.step?6:3} fill={c.confirm===f.step?'#10263c':palette[k]}>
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
  const {visible,selected:c,info,change,frame}=cx
  const extra=cx.view.compareCells??[]
  const compare=(ids:string[])=>change({compareCells:ids.length?ids:undefined})
  const [full,toggle]=useState(false)
  if(!c)return <section className="rg-empty rg-surface" aria-live="polite">
    <h3>{cx.view.filter.search?'当前范围内没有匹配「'+cx.view.filter.search+'」的林格':'当前状态下没有林格'}</h3>
    <button onClick={()=>change({cell:undefined,filter:batch.view.filter})}>显示本次全部 {batch.visible.length} 格</button>
  </section>
  const cells=[c,...extra.flatMap(id=>visible.filter(t=>t.id===id&&id!==c.id))].slice(0,4)
  const f=info.frames[frame]
  const firstHit=info.frames.findIndex(p=>p.step===c.confirm&&c.confirm!==null)
  const mapView=full?cx.view:{...cx.view,zoom:undefined,panX:undefined,panY:undefined}
  return <div className="mt-body" data-mobile-map={mobileMap}>
    <div className={'mt-space'+(full?' mt-full':'')} onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
      <button className="mt-open-map" onClick={()=>toggle(!full)}>{full?<X/>:<Maximize2/>}{full?'返回任务':'全屏地图'}</button>
      <RecoveryMap cx={{...cx,view:mapView,rows:batch.visible}} playing={false} play={()=>{}}/>
    </div>
    <section className="mt-evidence rg-surface" aria-label="逐期依据">
      <header><select aria-label="当前林格" value={c.id} onChange={e=>cx.choose(e.target.value)}>
        {visible.map(r=><option key={r.id}>{r.id}</option>)}</select><strong>{firstHit<0?outcome(cx,c):
          <button className="mt-first-hit" title="查看首次达线的读数" onClick={()=>change({frame:firstHit})}>{outcome(cx,c)}</button>}</strong>
        <button className="rg-primary" onClick={edit}>记录依据</button></header>
      <div className="mt-owner"><span>{taskLabel(ledger,c.id)} · 雨格 {c.rainId}</span> <span>{f.step?`第 ${f.step} 期 · `:''}{dateLabel(f)}</span></div>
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
      <details><summary>逐期数值与判据</summary>
      {c.confirm!==null&&<small className="mt-confirm">第 {c.confirm-1}、{c.confirm} 期偏差 {info.frames.flatMap((p,i)=>p.step===c.confirm!-1||p.step===c.confirm?[c.delta[i]]:[]).join('、')}。
        {info.frames.map((p,i)=>p.step===c.confirm!+1&&<span key={i}> 第 {p.step} 期 {c.delta[i]??'缺测'}{c.delta[i]!==null&&c.delta[i]!< -info.spec.tolerance?'，再次低于回升线。':'。'}</span>)}</small>}
        <div className="rg-scroll"><table><thead><tr><th>随访期</th>{cells.map(t=><th key={t.id}>{t.id} · 偏差 / 有效子格</th>)}</tr></thead>
          <tbody>{info.frames.map((p,i)=>p.step&&<tr key={i}><th><button onClick={()=>change({frame:i})}>{p.step} · {dateLabel(p)}</button></th>
            {cells.map(t=><td key={t.id}>{t.delta[i]??'缺测'} / {t.validity[i]}</td>)}</tr>)}</tbody></table></div>
      </details>
    </section>
  </div>
}
