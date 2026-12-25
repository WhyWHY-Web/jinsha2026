import {getChartPalette} from './chart-palette.ts'
import { lazy, Suspense, useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import type { Point } from './data'
import {useTheme} from './theme'

const AnnualChart=lazy(()=>import('./DashboardChart').then(module=>({default:module.DashboardChart})))

export function TrendChart({ points, year, color, onSelect, label='年度趋势', unit }: {
  points: Point[], year: number, color: string, onSelect: (year: number) => void; label?:string; unit?:string
}) {
  const theme=useTheme()
  const {axisInk:ink,gridLine,tooltipStyle}=getChartPalette(theme)
  const {samples,years,validYears}=useMemo(()=>{
    const samples=new Map(points.flatMap(p=>Number.isInteger(p.year) && p.value!=null && Number.isFinite(p.value)?[[p.year,p.value] as const]:[]))
    const validYears=[...samples.keys()].sort((a,b)=>a-b)
    // A missing calendar year must break the line even when the API omits the row.
    const years=validYears.length?Array.from({length:validYears.at(-1)!-validYears[0]+1},(_,i)=>validYears[0]+i):[]
    return {samples,years,validYears}
  },[points])
  const selected=samples.get(year)
  const option=useMemo<EChartsOption>(()=>{
    return {
      animation:false,grid:{left:64,right:26,top:14,bottom:30},
      tooltip:{trigger:'axis',renderMode:'richText',confine:true,...tooltipStyle,valueFormatter:value=>typeof value==='number'?value.toLocaleString('zh-CN',{maximumFractionDigits:4})+(unit?' '+unit:''):'缺测'},
      xAxis:{type:'category',data:years.map(String),boundaryGap:false,axisTick:{show:false},
        axisLine:{onZero:false},axisLabel:{color:ink,fontSize:13,hideOverlap:true}},
      yAxis:{type:'value',scale:true,splitNumber:3,axisLabel:{color:ink,fontSize:13,hideOverlap:true},
        splitLine:{lineStyle:{color:gridLine,type:'dashed'}}},
      series:[{type:'line',name:label,itemStyle:{color},lineStyle:{color,width:2},symbol:'circle',
        data:years.map(y=>({value:samples.get(y) ?? null,symbolSize:y===year?10:5})),connectNulls:false,
        markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:ink,type:'dashed'},
          data:years.includes(year)?[{xAxis:String(year)}]:[]}}]
    }
  },[samples,years,year,color,label,unit,theme])
  if (!samples.size) return <div className="empty-chart" role="status">{label}：所选范围暂无可绘制的年值</div>
  const valueText = selected!==undefined ? `${year}年：${selected.toLocaleString('zh-CN',{maximumFractionDigits:3})}${unit?' '+unit:''}` : `${year}年暂无有效值，使用方向键选择有效年份`
  return <div className="annual-trend" role="slider" tabIndex={0} aria-label={label+(unit?'，单位'+unit:'')+'，点击或使用左右方向键、Home、End选择年份'}
    aria-orientation="horizontal" aria-valuemin={Math.min(year,validYears[0])} aria-valuemax={Math.max(year,validYears[validYears.length-1])}
    aria-valuenow={year} aria-valuetext={valueText} onKeyDown={event=>{
      let next:number | undefined
      if (event.key==='Home') next=validYears[0]
      else if (event.key==='End') next=validYears[validYears.length-1]
      else if (event.key==='ArrowRight') next=validYears.find(value=>value>year) ?? validYears[validYears.length-1]
      else if (event.key==='ArrowLeft') next=validYears.filter(value=>value<year).at(-1) ?? validYears[0]
      else return
      event.preventDefault()
      if (next!==undefined && next!==year) onSelect(next)
    }}>
    <Suspense fallback={<span role="status">正在加载年度趋势…</span>}>
      <AnnualChart option={option} label={label} onAxisPick={index=>{
        const target=years[index]
        if(samples.has(target))onSelect(target)
      }}/>
    </Suspense>
  </div>
}
