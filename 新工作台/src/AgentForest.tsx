import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,CheckCircle2,ChevronRight,Focus,Info,ScanSearch} from 'lucide-react'
import type {CellTrace,ForestBrief} from '../server/agent-forest-types.ts'
import {referenceYears} from '../server/study-window.ts'
import type {AgentAction,AgentStudy} from './ecology-types'

type Point=CellTrace['points'][number]
type FocusGrid=(cell:string,frame:number,preview?:boolean)=>void
const label=(p:Point)=>p.step?'第 '+p.step+' 期':p.phase==='event'?'事件内':p.phase==='before'?'事件前':'跨界期'
const number=(value:number|null)=>value===null?'缺测':String(value)
const dayRange=(p:Point)=>p.start+' 至 '+(p.start.slice(0,4)===p.end.slice(0,4)?p.end.slice(5):p.end)
const sourceLink=(url:string)=>url.startsWith('?scene=dashboard&board=study&')?url:undefined

function Plot({report,frame,onPick}:{report:ForestBrief;frame:number;onPick:(index:number)=>void}){
  const {traces,line}=report
  const periods=traces[0].points.flatMap((p,index)=>p.step?[{p,index}]:[])
  const box=useRef<HTMLDivElement>(null)
  const [width,resize]=useState(420)
  useEffect(()=>{
    const observer=new ResizeObserver(entries=>{
      const measured=Math.floor(entries[0].contentRect.width)
      if(measured>0)resize(measured)
    })
    if(box.current)observer.observe(box.current)
    return ()=>observer.disconnect()
  },[])
  if(!periods.length)return <p>事件后没有完整随访期。</p>
  const values=traces.flatMap(t=>periods.flatMap(({index})=>t.points[index].delta??[]))
  const hi=Math.ceil(Math.max(.02,...values)*50)/50,lo=Math.floor(Math.min(line-.02,...values)*50)/50
  const left=43,step=(width-left)/periods.length
  const x=(i:number)=>left+step*(i+.5)
  const y=(v:number)=>10+84*(hi-v)/(hi-lo)
  const ticks=[line,hi,lo,0].filter((n,i,all)=>all.slice(0,i).every(t=>Math.abs(y(n)-y(t))>=15))
  return <div className="agent-plot" ref={box} role="group" aria-label="随访期同季偏差，点选期次核对原值">
    <svg width="100%" height="120" aria-hidden="true">
      {periods.map(({index},i)=>index===frame&&<rect key={index} x={x(i)-step/2+1} width={Math.max(0,step-2)} height="120" rx="5" className="plot-cursor"/>)}
      {ticks.map(n=><g key={n} className={n===line?'plot-line':'plot-tick'}>
        <text x={left-6} y={y(n)+4} textAnchor="end">{n.toFixed(2)}</text>
        <path d={'M'+left+' '+y(n)+'H'+width} stroke="currentColor" strokeDasharray={n===line?'5 4':undefined}/>
      </g>)}
      {traces.map((t,k)=><g key={t.id} className={'plot-series plot-series-'+k}>
        {periods.map(({p,index},i)=>{
          const current=t.points[index].delta
          const previous=i?t.points[periods[i-1].index].delta:null
          if(current===null)return null
          const px=x(i),py=y(current)
          return <g key={index}>
            {previous!==null&&<line x1={x(i-1)} y1={y(previous)} x2={px} y2={py} stroke="currentColor" strokeWidth="2.2" strokeDasharray={k?'4 3':undefined}/>}
            {k?<rect x={px-3.5} y={py-3.5} width="7" height="7" fill="currentColor"/>:<circle cx={px} cy={py} r="3.6" fill="currentColor"/>}
            {t.confirm===p.step&&<circle cx={px} cy={py} r="7" fill="none" stroke="currentColor" strokeWidth="1.8"/>}
          </g>
        })}
      </g>)}
      <text x={left-6} y="115" textAnchor="end" className="plot-gap">缺测</text>
      {periods.map(({index},i)=>traces.map((t,k)=>t.points[index].delta===null&&
        <path key={t.id+index} className={'plot-series plot-series-'+k} d={'M'+(x(i)+(k-(traces.length-1)/2)*9-3)+' 108l6 6m-6 0l6 -6'} fill="none" stroke="currentColor" strokeWidth="1.7"/>))}
    </svg>
    <div className="plot-buttons" style={{left,gridTemplateColumns:'repeat('+periods.length+',minmax(0,1fr))'}}>
      {periods.map(({p,index},i)=><button type="button" key={index} aria-pressed={frame===index}
        aria-label={label(p)+'，'+traces.map(t=>t.id+' 偏差 '+number(t.points[index].delta)).join('，')}
        title={dayRange(p)+' · '+traces.map(t=>t.id+' '+number(t.points[index].delta)).join(' · ')}
        onClick={()=>onPick(index)}
        onKeyDown={e=>{
          const target=({ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:periods.length-1} as Record<string,number>)[e.key]
          if(target===undefined||!periods[target])return
          e.preventDefault()
          onPick(periods[target].index)
          ;(e.currentTarget.parentElement!.children[target] as HTMLButtonElement).focus({preventScroll:true})
        }}>{p.step}</button>)}
    </div>
  </div>
}

function Reading({trace,frame,focus,pair}:{trace:CellTrace;frame:number;focus?:FocusGrid;pair:boolean}){
  const point=trace.points[frame]
  const href=sourceLink(trace.url)
  return <div className="agent-reading">
    {pair&&<b>{trace.id}</b>}
    <dl>
      <div><dt>观测值</dt><dd>{number(point.value)}</dd></div>
      <div><dt>同季参照</dt><dd>{number(point.base)}</dd></div>
      <div><dt>偏差</dt><dd>{number(point.delta)}</dd></div>
      <div><dt>有效子格</dt><dd>{point.valid}/4</dd></div>
    </dl>
    <div className="reading-source">
      <details>
        <summary>{trace.raw?point.excluded?.length?'查看质量排除原因':'查看参照与质量':'未取得原始子格'}</summary>
        {point.excluded&&<p>{point.excluded.length?'排除标记可重叠。'+point.excluded.join('，'):'四个子格均通过本次质量筛选。'}</p>}
        {point.reference&&<p>同季有效 {point.years} 年（至少 4 年）。{point.reference.map((n,i)=>referenceYears[i]+' 年 '+number(n)).join('，')}。</p>}
        {!trace.raw&&<p>可联网后重新打开原始证据，检查合成日和排除标记。</p>}
        {point.step&&point.step>trace.followed&&<p>这期在本格判定窗口外，保留观测供核对。</p>}
      </details>
      {focus&&<button type="button" onClick={()=>focus(trace.id,frame)} title="收起助手并定位到工作台此期"><Focus size={14}/>定位本期</button>}
      {href&&<a href={href+'&frame='+frame} target="_blank" rel="noreferrer">原始证据<ArrowUpRight size={14}/></a>}
    </div>
  </div>
}

function Timeline({report,focus}:{report:ForestBrief;focus?:FocusGrid}){
  const traces=Array.isArray(report?.traces)?report.traces:[]
  const maxIdx=Math.max(0,(traces[0]?.points?.length??1)-1)
  const initialFrame=Math.max(0,Math.min(maxIdx,Number.isInteger(report?.frame)?report.frame:0))
  const [frame,select]=useState(initialFrame)
  const safeFrame=Math.max(0,Math.min(maxIdx,frame))
  if(!traces.length||!traces[0]?.points?.length)return <p>林格观测明细暂不可用。</p>
  function pick(i:number){
    const next=Math.max(0,Math.min(maxIdx,i))
    select(next)
    focus?.(traces[0].id,next,true)
  }
  const current=traces[0].points[safeFrame]
  if(!current)return <p>当前期次超出有效随访范围。</p>
  return <section className="agent-timeline" aria-label="逐期查证">
    <div className="plot-heading">
      <h4>{report.tests&&(report.line===report.mainLine?'主试验 · ':'试算 · ')}{report.index} 同季偏差</h4>
      <span className="plot-rule">回升线 {report.line}</span>
    </div>
    <div className="plot-key">{traces.map((t,i)=><span key={t.id} className={'plot-series-'+i}>{t.id}</span>)}
      <span>圆环标记首次达线</span></div>
    <Plot report={report} frame={safeFrame} onPick={pick}/>
    <div className="reading-header" aria-live="polite"><b>{label(current)}</b><span>{dayRange(current)}</span>
      {safeFrame!==initialFrame&&<button type="button" onClick={()=>pick(initialFrame)}>返回回答期次</button>}
    </div>
    <div className="period-controls">
      <button type="button" disabled={!traces[0].points[safeFrame-1]?.step} onClick={()=>pick(safeFrame-1)}>上一期</button>
      <button type="button" disabled={!traces[0].points[safeFrame+1]?.step} onClick={()=>pick(safeFrame+1)}>下一期</button>
    </div>
    {traces.map(t=>t.points[safeFrame]?<Reading key={t.id} trace={t} frame={safeFrame} focus={focus} pair={traces.length>1}/>:null)}
  </section>
}

export function ForestResult({report,view,onAction}:{report:ForestBrief;view?:AgentStudy['recovery'];onAction:(action:AgentAction)=>void}){
  const focus:FocusGrid|undefined=view?.selection===report.context?.selection&&['meeting','map'].includes(view.page)?
    (cell,frame,preview)=>onAction({type:'showGrid',grid:{cell,frame,preview,selection:report.context.selection}}):undefined
  const traces=Array.isArray(report?.traces)?report.traces:[]
  const roster=Array.isArray(report?.roster)?report.roster:[]
  const tests=Array.isArray(report?.tests)&&report.tests.length?report.tests:undefined
  const {title,detail,next,limit,site}=report
  return <div className="agent-forest">
    <div className="forest-verdict">
      <h3>{title}</h3>
      <p className="forest-place">{site}</p>
      <p>{report.context?.topic==='gaps'&&roster.length?'先查缺一期的相邻组合，再按时间和格号排列。':detail}</p>
      <p className="forest-limit"><Info size={15}/>{limit}</p>
      <div className="forest-next"><ScanSearch size={18}/><div><strong>下一步</strong>{next}</div></div>
    </div>
    {tests&&<div className="forest-trials">
      <h4>固定 {tests[0].rows.length} 个持续下降格</h4>
      {tests.map(test=><details key={test.line} open={test.line===report.requested}>
        <summary>{test.label} {test.line} · 达线 {test.confirmed} 格，缺测未定 {test.unknown} 格</summary>
        {test.rows.map(row=><p key={row.id}><b>{row.id}</b> {row.change||(row.confirm?'第 '+row.confirm+' 期首次达线':'结论不变')}</p>)}
      </details>)}
    </div>}
    {traces.length>0&&<Timeline report={report} focus={focus}/>}
    {!!roster.length&&<div className="forest-roster">
      <h4>{report.context.topic==='gaps'?'待补证林格':'逐格结论'}<small>{roster.length+' 格'}</small></h4>
      {roster.map(row=>{
        const content=<><b>{row.id}</b><span>{row.status==='confirmed'&&<CheckCircle2 size={14}/>}{row.label}</span>
          <small>{row.priority.length?'补查第 '+row.priority.join('、')+' 期 · '+row.reason+(row.alternative?' 备选第 '+row.alternative.join('、')+' 期。':''):
            row.reason||(row.gaps.length?'缺第 '+row.gaps.join('、')+' 期':'')}</small></>
        return focus?<button key={row.id} type="button" title="定位此格" onClick={()=>focus(row.id,row.frame)}>{content}<ChevronRight size={15}/></button>:
          <a key={row.id} href={sourceLink(row.url)} target="_blank" rel="noreferrer">{content}<ArrowUpRight size={15}/></a>
      })}
    </div>}
  </div>
}
