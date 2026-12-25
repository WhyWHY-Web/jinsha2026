import {useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {ArrowUpRight} from 'lucide-react'
import type {EcologyHistory,YearMetric} from '../server/year-types.ts'
import type {PeriodAssessment} from '../server/period-assessment.ts'
import {getChartPalette} from './chart-palette'
import {annualLabels,reading} from './year-series'
import {useTheme} from './theme'

type Props={history:EcologyHistory;summary:PeriodAssessment;year:number;metric:YearMetric;select:(m:YearMetric)=>void;seek:(y:number)=>void}
type Cursor={preview?:number;point:(index?:number)=>void}

// Keep the domain fixed as the station and playback year change. A single
// station uses the range of all stations, aggregated views use their own series.
function limits({frames}:EcologyHistory,summary:PeriodAssessment,metric:YearMetric){
  const {series,n}=summary.metrics.find(m=>m.metric===metric)!
  const station=summary.scope==='station'
  const values=station?frames.flatMap(f=>f.points.map(p=>p.values[metric])):series
  const domain=values.filter((v):v is number=>v!==null)
  const step=station?{ndvi:.1,precip:250,temp:5,eei:5,risk:5,water:250,carbon:10}[metric]
    :{ndvi:.02,precip:250,temp:1,eei:1,risk:1,water:50,carbon:1}[metric]
  const low=metric==='precip'||!domain.length?0:Math.floor(Math.min(...domain)/step)*step
  const high=domain.length?Math.max(low+step,Math.ceil(Math.max(...domain)/step)*step):step
  return {low,high,series,n}
}

function Trace({history,summary,year,metric,select,seek,current,preview,point}:Props&Cursor&{current:YearMetric}){
  const theme=useTheme()
  const palette=getChartPalette(theme)
  const {axisInk,gridLine,cursorInk}=palette
  const {name,unit}=annualLabels[metric]
  const color=palette.metricColor[metric]??annualLabels[metric].color
  const {frames}=history
  const {low,high,series,n}=useMemo(()=>limits(history,summary,metric),[history,summary,metric])
  const active=frames.findIndex(f=>f.year===year)
  const before=frames.findIndex(f=>f.year===frames[active].before)
  const focus=preview??active
  const host=useRef<HTMLDivElement>(null)
  const [{width,height},resize]=useState({width:300,height:100})
  useLayoutEffect(()=>{
    const node=host.current!
    const measure=()=>resize({width:node.clientWidth,height:node.clientHeight})
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(node)
    return ()=>observer.disconnect()
  },[])

  const right=width-17,bottom=height-20,top=9
  const compactY=bottom-top<32
  const ticks=(compactY?[low,high]:[low,(low+high)/2,high]).map(t=>String(+t.toFixed(3)))
  const left=Math.max(35,Math.max(...ticks.map(t=>t.length))*7+9)
  const stride=(right-left)/frames.length
  const x=(index:number)=>left+stride*(index+.5)
  const y=(v:number)=>bottom-(v-low)/(high-low)*(bottom-top)
  const last=frames.length-1
  const clamp=(i:number)=>Math.min(last,Math.max(0,i))
  const pick=(clientX:number)=>clamp(Math.floor((clientX-host.current!.getBoundingClientRect().left-left)/stride))
  const move=(i:number)=>{point();seek(frames[clamp(i)].year)}
  const key=(e:KeyboardEvent)=>{
    const steps:Record<string,number>={Home:0,End:last,ArrowLeft:active-1,ArrowDown:active-1,ArrowRight:active+1,ArrowUp:active+1}
    if(!Object.hasOwn(steps,e.key))return
    e.preventDefault()
    move(steps[e.key])
  }
  const bar=Math.min(18,stride*.7)
  const tick=(i:number)=>i===0||i===last||i===Math.floor(last/2)
  return <section className="yr-trace" data-selected={current===metric}>
    <button onClick={()=>select(metric)} title="在地图上查看该指标" aria-pressed={current===metric}>
      <span>{name}{n!==summary.stations.length?' · '+n+' 站':metric==='ndvi'?' · NDVI':''}<ArrowUpRight/></span>
      <b style={{color}}>{reading(metric,series[focus])} <small>{unit}</small></b>
    </button>
    <div ref={host} className="yr-spark" role="slider" tabIndex={0} aria-label={summary.name+' '+n+' 站 '+name+'回放年份'}
      aria-valuemin={frames[0].year} aria-valuemax={frames[last].year} aria-valuenow={year}
      aria-valuetext={year+' 年 '+reading(metric,series[active])+unit} onKeyDown={key}
      onPointerMove={e=>{if(e.pointerType!=='touch')point(pick(e.clientX))}} onPointerLeave={()=>point()}
      onClick={e=>move(pick(e.clientX))}>
      <svg width="100%" height="100%" aria-hidden="true" fontSize="11.5" fill={axisInk}>
        {ticks.map((label,k)=>{
          const pos=compactY?(k===0?bottom:top):bottom-k*(bottom-top)/2
          return <g key={k}><line x1={left} x2={right} y1={pos} y2={pos} stroke={gridLine} strokeDasharray="3 3"/>
            <text x={left-6} y={pos+4} textAnchor="end">{label}</text></g>
        })}
        {before>=0&&before!==active&&<line x1={x(before)} x2={x(before)} y1={top} y2={bottom} stroke={axisInk} strokeDasharray="4 3"/>}
        <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} stroke={cursorInk} strokeWidth="1.5"/>
        {metric!=='precip'&&<path d={series.map((v,i)=>v===null?'':(i&&series[i-1]!==null?'L':'M')+x(i)+' '+y(v)).join(' ')}
          stroke={color} strokeWidth="2" fill="none"/>}
        {frames.map(({year:label},i)=>{
          const v=series[i],ink=active===i?cursorInk:color
          return <g key={label}>
            {v!==null&&(metric==='precip'
              ?<rect x={x(i)-bar/2} y={y(v)} width={bar} height={bottom-y(v)} fill={ink} opacity={i===focus||i===active?1:.76}/>
              :<circle cx={x(i)} cy={y(v)} r={i===focus||i===active?4.3:2.5} fill={ink}/>)}
            {tick(i)&&(preview===undefined||Math.abs(x(i)-x(preview))>34)&&<text x={x(i)} y={height-6} textAnchor="middle">{label}</text>}
          </g>
        })}
        {preview!==undefined&&<g><line x1={x(focus)} x2={x(focus)} y1={top} y2={bottom} stroke="currentColor"/>
          <text x={x(focus)} y={height-6} textAnchor="middle" fontWeight="bold" fill="currentColor">{frames[focus].year}</text></g>}
      </svg>
    </div>
  </section>
}

export default function YearTraces(props:Props){
  const [preview,point]=useState<number>()
  const metrics:YearMetric[]=['ndvi','precip','temp','eei']
  if(!metrics.includes(props.metric))metrics[3]=props.metric
  return <div className="yr-traces">{metrics.map(m=><Trace key={m} {...props} metric={m} current={props.metric}
    preview={preview} point={point}/>)}</div>
}
