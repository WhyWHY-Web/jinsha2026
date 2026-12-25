import {getChartPalette} from './chart-palette.ts'
import {useMemo} from 'react'
import {use as register} from 'echarts/core'
import {MarkAreaComponent,MarkPointComponent} from 'echarts/components'
import type {EChartsOption,LineSeriesOption} from 'echarts'
import {DashboardChart} from './DashboardChart'
import type {Evidence,RunInfo} from '../server/recovery-types.ts'
import {display,deltaLabel} from './recovery-data.ts'
import {useTheme} from './theme'

register([MarkAreaComponent,MarkPointComponent])
const axisTicks={show:false}
const shortMonth=(v:string)=>v.slice(2,4)+'/'+v.slice(5,7)
type Props={e:Evidence;info:RunInfo;frame:number;pick:(i:number)=>void}
export default function RecoveryCharts({e,info,frame,pick}:Props){
  const theme=useTheme()
  const palette=getChartPalette(theme)
  const {axisInk:axis,chartInk:ink,cursorInk,gridLine,metricColor,tooltipStyle}=palette
  const dark=theme==='dark'
  const negative=dark?'#ff986a':'#c95b2b',positive=dark?'#4be2b0':'#186a58'
  const base:EChartsOption={
    animation:false,aria:{enabled:true},textStyle:{fontFamily:'Segoe UI, Microsoft YaHei, sans-serif',fontSize:13,color:axis},
    tooltip:{...tooltipStyle,trigger:'axis',confine:true,renderMode:'richText',axisPointer:{type:'line',lineStyle:{color:cursorInk,type:'solid'}}},
  }
  const labels={color:axis,fontSize:13,hideOverlap:true}
  const yAxis={type:'value' as const,axisLabel:labels,splitLine:{lineStyle:{color:gridLine,type:'dashed' as const}},splitNumber:3}
  const selected=(i:number):LineSeriesOption['markLine']=>({
    silent:true,symbol:'none',lineStyle:{type:'solid',width:1.7,color:cursorInk},label:{show:false},data:[{xAxis:i}],
  })
  const xLine={show:true,onZero:false,lineStyle:{color:dark?'#506781':'#8da19b'}}
  const {observations:obs,months}=e
  const period=obs[frame]
  const month=period.end.slice(0,7)
  const rows=useMemo(()=>{
    // Match a composite to the P3 month at its end. Every displayed bar
    // has at least one selectable composite, including New Year crossings.
    const available=new Set(obs.map(o=>o.end.slice(0,7)))
    return months.filter(m=>available.has(m.month))
  },[e])
  const rain=rows.find(r=>r.month===month)!
  const ref=info.spec.rain==='p15'?'P15':info.spec.rain==='p25'?'P25':'P20'
  const rainfall=useMemo<EChartsOption>(()=>({
    ...base,grid:{left:42,right:15,top:12,bottom:27},
    xAxis:{type:'category',data:rows.map(r=>r.month),axisLabel:{...labels,formatter:shortMonth},
      axisLine:xLine,axisTick:axisTicks},
    yAxis:{...yAxis,min:0,max:info.axes.rain,interval:info.axes.rain/(info.axes.rain%400===0?4:2)},
    series:[
      {name:'近三月累计',type:'bar',barMaxWidth:30,barWidth:'66%',data:rows.map(r=>({
        value:r.p3,itemStyle:{color:r.dry?negative:r.month===month?metricColor.precip:(dark?'#579ed4':'#3d88ba'),borderRadius:[2,2,0,0]},
      })),tooltip:{valueFormatter:v=>display(v as number,1)+' mm'},
      markPoint:{silent:true,label:{show:false},symbol:'triangle',symbolRotate:180,symbolSize:8,symbolOffset:[0,-6],
        itemStyle:{color:negative,borderWidth:1,borderColor:dark?'#0c1216':'#ffffff'},data:rows.flatMap((m,i)=>m.dry?[{name:'偏干触发',coord:[i,m.p3!]}]:[])}},
      {name:ref,type:'line',data:rows.map(r=>r.threshold),symbol:'diamond',symbolSize:6,
        itemStyle:{color:ink},lineStyle:{width:2,type:'dashed'},markLine:selected(rows.indexOf(rain)),
        tooltip:{valueFormatter:v=>display(v as number,1)+' mm'}},
    ],
  }),[rows,rain,ref,info.axes.rain,theme])
  const vi=useMemo<EChartsOption>(()=>{
    const x=obs.map(v=>v.start),ids=obs.flatMap((o,i)=>o.phase==='event'?[i]:[])
    const span=ids.length?{silent:true,itemStyle:{color:'rgba(178,85,38,.12)'},data:[[{xAxis:ids[0]},{xAxis:ids.at(-1)!}]]}:undefined
    const xAxis={type:'category' as const,axisLine:xLine,axisTick:axisTicks,data:x,boundaryGap:true}
    const limit=info.axes.delta
    return {...base,axisPointer:{link:[{xAxisIndex:'all'}]},
      grid:[{left:42,right:15,top:9,height:'47%'},{left:42,right:15,top:'62%',bottom:27}],
      xAxis:[{...xAxis,axisLabel:{show:false}},{...xAxis,gridIndex:1,axisLabel:{...labels,
        formatter:(v:string)=>shortMonth(v)+'/'+v.slice(8)}}],
      yAxis:[{...yAxis,min:info.axes.indexMin,max:1,interval:.5},
        {...yAxis,gridIndex:1,min:-limit,max:limit,interval:limit,axisLabel:{...labels,formatter:(v:number)=>v===0?'0':v.toFixed(1)}}],
      series:[
        {name:info.spec.index,type:'line',data:obs.map(o=>o.value),connectNulls:false,symbol:'circle',symbolSize:6,
          showAllSymbol:true,lineStyle:{width:2.6},itemStyle:{color:positive},markArea:span as LineSeriesOption['markArea'],markLine:selected(frame)},
        {name:'同季参照',type:'line',data:obs.map(o=>o.baseline),symbol:'emptyCircle',symbolSize:5,
          connectNulls:false,lineStyle:{width:2,type:'dashed'},itemStyle:{color:dark?'#afc1da':'#6e7f94'}},
        {name:'偏差',type:'bar',xAxisIndex:1,yAxisIndex:1,barMaxWidth:17,
          data:obs.map(o=>({value:o.delta,itemStyle:{color:(o.delta??0)<0?negative:positive}})),
          markLine:selected(frame),markPoint:{silent:true,label:{show:false},symbolSize:9,
            symbol:'path://M0,2 L2,0 L5,3 L8,0 L10,2 L7,5 L10,8 L8,10 L5,7 L2,10 L0,8 L3,5 Z',
            itemStyle:{color:dark?'#d9baf9':'#8a63bf'},data:obs.flatMap((o,i)=>o.delta===null?[{name:'缺测',coord:[i,0]}]:[])}},
      ],
    }
  },[e,frame,info.spec.index,info.axes,theme])
  return <>
    <figure className="rg-rain">
      <figcaption><strong>近三月降水 <small>mm</small></strong><span>{month}
        <i data-dry={rain.dry} style={{background:rain.dry?negative:positive}}/>{display(rain.p3,1)}
        <em/> {ref} {display(rain.threshold,1)}<b data-dry={rain.dry}>{rain.dry===null?'资料不足':rain.dry?'触发':'未触发'}</b>
      </span></figcaption>
      <DashboardChart option={rainfall} label={month+' 近三月降水 '+display(rain.p3,1)+' mm，同月 '+ref+' 为 '+display(rain.threshold,1)+' mm。倒三角标出偏干触发月。'}
        onAxisPick={i=>{
          const key=rows[i]?.month
          const target=obs.findIndex(o=>o.end.slice(0,7)===key)
          if(target!==-1&&month!==key)pick(target)
        }}/>
    </figure>
    <figure className="rg-vi">
      <figcaption><strong>{info.spec.index} 与偏差</strong><span><i/>当期 {display(period.value,3)} <em/>同季 {display(period.baseline,3)}
        {obs.some(o=>o.delta===null)&&<b className="rg-gap-mark">× 缺测</b>}</span></figcaption>
      <DashboardChart option={vi} label={period.start+' 观测和同历序参照，偏差 '+deltaLabel(period.delta)+'。空白表示资料不足。'}
        onAxisPick={i=>{if(obs[i])pick(i)}}/>
    </figure>
  </>
}
