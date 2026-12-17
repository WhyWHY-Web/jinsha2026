import {axisInk,cursorInk,gridLine,tooltipStyle} from './chart-palette.ts'
import {useMemo} from 'react'
import type {EChartsOption} from 'echarts'
import {DashboardChart} from './DashboardChart'
import type {EcologyHistory,YearMetric} from '../server/year-types.ts'
import type {PeriodAssessment} from '../server/period-assessment.ts'
import {annualLabels,reading} from './year-series'
import {ArrowUpRight} from 'lucide-react'

type Props={history:EcologyHistory;summary:PeriodAssessment;year:number;metric:YearMetric;select:(m:YearMetric)=>void;seek:(y:number)=>void}
function Trace({history,summary,year,metric,select,seek,current}:{current:YearMetric}&Props){
  const {name,unit,color}=annualLabels[metric]
  const frames=history.frames
  const {series,n}=summary.metrics.find(m=>m.metric===metric)!
  const i=frames.findIndex(f=>f.year===year)
  const before=frames.findIndex(f=>f.year===frames[i].before)
  const option=useMemo<EChartsOption>(()=>{
    const labels={color:axisInk,fontSize:12,hideOverlap:true}
    const average=summary.scope!=='station'
    const domain=average?series.filter((v):v is number=>v!==null):frames.flatMap(f=>f.points.flatMap(p=>p.values[metric]===null?[]:[p.values[metric]]))
    const step=(average?{ndvi:.02,precip:250,temp:1,eei:1,risk:1,water:50,carbon:1}:{ndvi:.1,precip:250,temp:5,eei:5,risk:5,water:250,carbon:10})[metric]
    const min=metric==='precip'||!domain.length?0:Math.floor(Math.min(...domain)/step)*step
    const max=domain.length?Math.max(min+step,Math.ceil(Math.max(...domain)/step)*step):step
    const rain=metric==='precip'
    return {animation:false,aria:{enabled:true},
      tooltip:{...tooltipStyle,trigger:'axis',confine:true,renderMode:'richText',valueFormatter:v=>reading(metric,v as number|null)+' '+unit},
      grid:{left:metric==='precip'||metric==='water'?42:35,right:18,bottom:26,top:12},
      xAxis:{type:'category',data:frames.map(f=>String(f.year)),axisLabel:{...labels,interval:4,showMaxLabel:true},
        axisTick:{show:false},axisLine:{show:false},boundaryGap:true},
      yAxis:{type:'value',min,max,interval:(max-min)/2,axisLabel:labels,splitLine:{lineStyle:{color:gridLine,type:'dashed'}}},
      series:[{type:rain?'bar':'line',name:name+(unit?' · '+unit:''),showSymbol:true,connectNulls:false,symbol:'circle',symbolSize:5,
        itemStyle:{color},barMaxWidth:18,lineStyle:{width:2,color},areaStyle:rain?undefined:{color,opacity:.09},
        data:series.map((v,k)=>v===null?null:({value:v,symbolSize:k===i?9:5,
          itemStyle:{color:k===i?cursorInk:color,opacity:rain&&k!==i?.78:1}})),
        markLine:{silent:true,symbol:'none',label:{show:false},data:[
          {xAxis:i,lineStyle:{color:cursorInk,type:'solid',width:1.4}},
          ...(before>=0&&before!==i?[{xAxis:before,lineStyle:{color:'#b9c5dd',type:'dashed' as const}}]:[])
        ]}
      }]}
  },[frames,i,before,series,metric,summary.scope])
  return <section className="yr-trace" data-selected={current===metric}>
    <button onClick={()=>select(metric)} title="在地图上查看该指标" aria-pressed={current===metric}>
      <span>{name}{n!==summary.stations.length?' · '+n+' 站':metric==='ndvi'?' · NDVI':''}<ArrowUpRight/></span>
      <b style={{color}}>{reading(metric,series[i])} <small>{unit}</small></b>
    </button>
    <DashboardChart label={summary.name+' '+n+' 站 '+name+'年度值，'+frames.map((f,k)=>f.year+' 年 '+reading(metric,series[k])).join('，')}
      option={option} onAxisPick={k=>{if(frames[k])seek(frames[k].year)}}/>
  </section>
}

export default function YearTraces(props:Props){
  const metrics:YearMetric[]=['ndvi','precip','temp','eei']
  if(!metrics.includes(props.metric))metrics[3]=props.metric
  return <div className="yr-traces">{metrics.map(m=><Trace key={m} {...props} metric={m} current={props.metric}/>)}</div>
}
