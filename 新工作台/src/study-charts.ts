import type { EChartsOption } from 'echarts'
import type { StudyRow,Plan } from './rain-study'

export const mint='#087e68',gold='#eb7824',blue='#327bc4',violet='#8359b4'
const textStyle={color:'#425b58',fontFamily:'Microsoft YaHei, sans-serif',fontSize:12}
const base:EChartsOption={
  textStyle,animationDuration:250,aria:{enabled:true},
  tooltip:{renderMode:'richText',confine:true,backgroundColor:'#0d1628',borderColor:'#456083',textStyle:{color:'#f4f8ff',fontSize:12}},
  grid:{left:57,right:30,top:34,bottom:40},
}
const axis={axisLine:{show:false},axisTick:{show:false},axisLabel:{color:'#58716e',hideOverlap:true},
  splitLine:{lineStyle:{color:'#d8e5e1',type:'dashed' as const}}}
export function rainScatter(rows:StudyRow[],drop:number,plan:Plan,candidates:StudyRow[],selected?:string):EChartsOption {
  const low=plan==='low'
  const measure=(row:StudyRow)=>low?row.gap!:row.ndvi!
  if(low)drop=0
  const x=Math.max(50,Math.ceil(Math.max(...rows.map(row=>Math.abs(row.rain!)))*1.12/50)*50)
  const y=Math.max(.04,Math.ceil(Math.max(drop,...rows.map(row=>Math.abs(measure(row))))*1.18/.02)*.02)
  const label=(v:number)=>String(Number(v.toFixed(4)))
  return {...base,grid:{left:55,right:28,top:30,bottom:48},
    xAxis:{...axis,type:'value',min:-x,max:x,splitNumber:6,name:'年降水变化 (mm)',nameLocation:'middle',nameGap:28},
    yAxis:{...axis,type:'value',min:-y,max:y,name:low?'距前五年最低值':'Δ NDVI',nameLocation:'end',nameGap:12,axisLabel:{...axis.axisLabel,formatter:label}},
    series:[{type:'scatter',name:'站点',dimensions:['降水变化 (mm)',low?'距前五年最低值':'NDVI 变化'],
      tooltip:{formatter:'{b}\n降水变化  {@[0]} mm\n'+(low?'距前五年最低值':'NDVI 变化')+'  {@[1]}'},
      markArea:{silent:true,itemStyle:{color:'rgba(246,175,72,.095)'},data:[[{xAxis:plan==='rain'?0:-x,yAxis:-y},{xAxis:x,yAxis:-drop}]]},
      markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:'#80958e',width:1},
        data:[{xAxis:0},{yAxis:0},...(drop?[{yAxis:-drop,lineStyle:{color:gold,type:'dashed' as const}}]:[])]},
      labelLayout:{hideOverlap:true},
      data:rows.map(row=>{
        const active=row.station.id===selected
        const flagged=candidates.includes(row)
        const color=flagged?gold:mint
        return {name:row.station.name,value:[row.rain!,measure(row)],symbol:flagged?'diamond':'circle',
          symbolSize:active?18:flagged?14:10,
          itemStyle:{color,opacity:1,borderColor:active?'#143e38':'#fff',borderWidth:active?2:1,shadowBlur:active?12:0,shadowColor:color},
          label:{show:active,formatter:'{b}',color:'#fff',backgroundColor:'#143e38',padding:[3,5],borderRadius:4,
            position:measure(row)>0?'bottom' as const:'top' as const,fontWeight:600}}
      })
    }]}
}
export function seriesChart(labels:string[],series:{name:string;color:string;values:(number|null)[]}[],kind:'line'|'bar'):EChartsOption {
  return {...base,grid:{left:54,right:20,top:46,bottom:30},
    tooltip:{...base.tooltip,trigger:'axis'},legend:{top:5,textStyle,itemWidth:15,itemHeight:9},
    xAxis:{...axis,type:'category',data:labels,splitLine:{show:false},boundaryGap:kind==='bar'},
    yAxis:{...axis,type:'value',scale:kind==='line'},
    series:series.map(row=>({type:kind,name:row.name,data:row.values,itemStyle:{color:row.color},symbolSize:6,barMaxWidth:18}))}
}
