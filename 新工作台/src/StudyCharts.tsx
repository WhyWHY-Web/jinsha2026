import { use as useCharts } from 'echarts/core'
import { ScatterChart } from 'echarts/charts'
import { MarkAreaComponent } from 'echarts/components'
import type { EChartsOption } from 'echarts'
import { DashboardChart } from './DashboardChart'

useCharts([ScatterChart,MarkAreaComponent])

export default function StudyCharts(props:{option:EChartsOption;label:string;onPick?:(name:string)=>void}) {
  return <DashboardChart {...props}/>
}
