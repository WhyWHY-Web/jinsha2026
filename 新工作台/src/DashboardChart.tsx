import { useEffect,useRef } from 'react'
import { init,use as useCharts,type EChartsType } from 'echarts/core'
import { BarChart,LineChart,PieChart,RadarChart } from 'echarts/charts'
import { AriaComponent,GridComponent,LegendComponent,MarkLineComponent,TitleComponent,TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'

useCharts([BarChart,LineChart,PieChart,RadarChart,AriaComponent,GridComponent,LegendComponent,MarkLineComponent,TitleComponent,TooltipComponent,CanvasRenderer])

export function DashboardChart({option,label,onPick}:{option:EChartsOption;label:string;onPick?:(name:string)=>void}) {
  const host=useRef<HTMLDivElement>(null),chart=useRef<EChartsType|null>(null),pick=useRef(onPick)
  pick.current=onPick
  useEffect(()=>{
    if(!host.current)return
    const instance=init(host.current,undefined,{renderer:'canvas',devicePixelRatio:Math.min(window.devicePixelRatio || 1,2)})
    chart.current=instance
    instance.on('click',params=>{if(typeof params.name==='string')pick.current?.(params.name)})
    const observer=new ResizeObserver(()=>instance.resize())
    observer.observe(host.current)
    return ()=>{observer.disconnect();instance.dispose();chart.current=null}
  },[])
  useEffect(()=>{chart.current?.setOption({...option,animation:!window.matchMedia('(prefers-reduced-motion: reduce)').matches},{notMerge:true})},[option])
  return <div ref={host} className="dashboard-echart" role="img" aria-label={label}/>
}
