import { useEffect,useRef } from 'react'
import { init,use as useCharts,type EChartsType } from 'echarts/core'
import { BarChart,LineChart,PieChart,RadarChart } from 'echarts/charts'
import { AriaComponent,DataZoomSliderComponent,GridComponent,LegendComponent,MarkLineComponent,TitleComponent,TooltipComponent } from 'echarts/components'
import { LabelLayout } from 'echarts/features'
import { SVGRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'

useCharts([BarChart,LineChart,PieChart,RadarChart,AriaComponent,DataZoomSliderComponent,GridComponent,LegendComponent,MarkLineComponent,TitleComponent,TooltipComponent,LabelLayout,SVGRenderer])

type Props={
  option:EChartsOption
  label:string
  onPick?:(name:string,series:string)=>void
  onAxisPick?:(index:number)=>void
}

export function DashboardChart({option,label,onPick,onAxisPick}:Props) {
  const host=useRef<HTMLDivElement>(null)
  const latest=useRef({option,onPick,onAxisPick})
  const refresh=useRef<()=>void>(()=>{})
  useEffect(()=>{
    latest.current={option,onPick,onAxisPick}
    refresh.current()
  },[option,onPick,onAxisPick])
  useEffect(()=>{
    const element=host.current
    if(!element)return
    let chart:EChartsType|undefined
    let rendered:EChartsOption|undefined
    const update=()=>{
      if(!element.clientWidth || !element.clientHeight)return
      if(!chart){
        chart=init(element,undefined,{renderer:'svg'})
        chart.on('click',event=>{
          if(event.componentType==='series' && typeof event.name==='string')
            latest.current.onPick?.(event.name,event.seriesName ?? '')
        })
        // An annual line can be selected anywhere in the corresponding year column.
        chart.getZr().on('click',event=>{
          if(!chart || !latest.current.onAxisPick)return
          const point=[event.offsetX,event.offsetY]
          if(!chart.containPixel({seriesIndex:'all'},point))return
          const index=chart.convertFromPixel({xAxisIndex:0},event.offsetX)
          if(Number.isInteger(index))latest.current.onAxisPick(index)
        })
      } else if(chart.getWidth()!==element.clientWidth || chart.getHeight()!==element.clientHeight){
        chart.resize()
      }
      const next=latest.current.option
      if(rendered===next)return
      chart.setOption({...next,animation:next.animation!==false && !window.matchMedia('(prefers-reduced-motion: reduce)').matches},{notMerge:true})
      rendered=next
    }
    refresh.current=update
    const observer=new ResizeObserver(update)
    observer.observe(element)
    update()
    return ()=>{observer.disconnect();chart?.dispose();refresh.current=()=>{}}
  },[])
  return <div ref={host} className="dashboard-echart" role="img" aria-label={label}/>
}
