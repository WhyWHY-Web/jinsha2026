import {axisInk,gridLine,tooltipStyle} from './chart-palette.ts'
import type { EChartsOption } from 'echarts'
import type { StudyRow,Plan,replayStudy } from './rain-study'

export const mint='#186a58',gold='#b86a14',blue='#216ca8',violet='#6e52a8'
const textStyle={color:axisInk,fontFamily:'Microsoft YaHei, sans-serif',fontSize:14}
const base:EChartsOption={
  textStyle,animationDuration:250,aria:{enabled:true},
  tooltip:{renderMode:'richText',confine:true,...tooltipStyle},
  grid:{left:57,right:30,top:34,bottom:40},
}
const axis={axisLine:{show:false},axisTick:{show:false},axisLabel:{color:axisInk,fontSize:14,hideOverlap:true},
  splitLine:{lineStyle:{color:gridLine,type:'dashed' as const}}}
export function annualGapChart(folds:ReturnType<typeof replayStudy>['folds']):EChartsOption {
  const difference=(f:typeof folds[number])=>(f.jointHits-f.simpleHits)*100/f.joint.length
  const tick=Math.max(10,Math.ceil(Math.max(0,...folds.filter(f=>f.included).map(f=>Math.abs(difference(f))))/20)*10)
  return {...base,grid:{left:48,right:16,top:36,bottom:52},
    tooltip:{...base.tooltip,trigger:'item',formatter:params=>{
      const f=folds[(Array.isArray(params)?params[0]:params).dataIndex],n=f.joint.length
      return [f.year+' 年 · 两组各 '+n+' 站','增雨且降绿  '+f.jointHits+' / '+n,'仅按降幅  '+f.simpleHits+' / '+n,
        '差值  '+(difference(f)>0?'+':'')+Number(difference(f).toFixed(1))+' 个百分点'].join('\n')
    }},
    xAxis:{type:'category',axisLine:{onZero:false},axisTick:{show:false},data:folds.map(f=>String(f.year)),
      axisLabel:{...axis.axisLabel,fontSize:12,lineHeight:17,formatter:(name,i)=>name+'\n'+(folds[i].included?'n='+folds[i].joint.length:'未纳入')}},
    yAxis:{...axis,type:'value',name:'差值（百分点）',nameLocation:'end',nameGap:12,nameTextStyle:{align:'left'},
      min:-2*tick,max:2*tick,interval:tick,axisLabel:{...axis.axisLabel,formatter:(v:number)=>(v>0?'+':'')+v}},
    series:[{name:'联合命中率 − 仅按降幅命中率',type:'scatter',symbolSize:13,
      markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:'#839591',type:'solid'},data:[{yAxis:0}]},
      data:folds.map(f=>!f.included?'-':{value:difference(f),itemStyle:{color:f.jointHits>f.simpleHits?mint:f.jointHits<f.simpleHits?gold:'#536976'}})}]}
}

export function rainScatter(rows:StudyRow[],drop:number,plan:Plan,candidates:StudyRow[],selected?:string):EChartsOption {
  const low=plan==='low'
  const measure=(row:StudyRow)=>low?row.gap!:row.ndvi!
  if(low)drop=0
  const x=Math.max(50,Math.ceil(Math.max(...rows.map(row=>Math.abs(row.rain!)))*1.12/50)*50)
  const y=Math.max(.04,Math.ceil(Math.max(drop,...rows.map(row=>Math.abs(measure(row))))*1.18/.02)*.02)
  const label=(v:number)=>String(Number(v.toFixed(4)))
  const metric=low?'距前五年最低值':'NDVI 变化'
  const signed=(value:number,digits:number)=>(value>0?'+':'')+value.toFixed(digits)
  return {...base,grid:{left:62,right:28,top:36,bottom:54},
    tooltip:{...base.tooltip,trigger:'item',formatter:params=>{
      const point=Array.isArray(params)?params[0]:params
      const row=rows[point.dataIndex]
      return row?[row.station.name+(candidates.includes(row)?' · 候选站':''),'年降水变化  '+signed(row.rain!,1)+' mm',
        metric+'  '+signed(measure(row),4)].join('\n'):''
    }},
    xAxis:{...axis,type:'value',min:-x,max:x,splitNumber:5,nameTextStyle:{fontSize:14},name:'年降水变化 (mm)',nameLocation:'middle',nameGap:32},
    yAxis:{...axis,type:'value',min:-y,max:y,name:metric,nameTextStyle:{fontSize:14},axisLine:{show:false,onZero:false},nameLocation:'end',nameGap:14,axisLabel:{...axis.axisLabel,formatter:label}},
    series:[{type:'scatter',name:'站点',dimensions:['降水变化 (mm)',low?'距前五年最低值':'NDVI 变化'],
      markArea:{silent:true,itemStyle:{color:'rgba(246,175,72,.095)'},data:[[{xAxis:plan==='rain'?0:-x,yAxis:-y},{xAxis:x,yAxis:-drop}]]},
      markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:'#80958e',width:1},
        data:[{xAxis:0},{yAxis:0},...(drop?[{yAxis:-drop,lineStyle:{color:gold,type:'dashed' as const}}]:[])]},
      labelLayout:{hideOverlap:true},
      data:rows.map(row=>{
        const active=row.station.id===selected
        const flagged=candidates.includes(row)
        const color=flagged?gold:mint
        return {name:row.station.name,value:[row.rain!,measure(row)],symbol:flagged?'diamond':'circle',
          symbolSize:active?20:flagged?16:12,
          itemStyle:{color,opacity:1,borderColor:active?'#172326':'#ffffff',borderWidth:active?2:1,shadowBlur:0},
          label:{show:active,formatter:'{b}',color:'#ffffff',backgroundColor:'#172326',fontSize:14,padding:[4,7],borderRadius:4,
            position:measure(row)>0?'bottom' as const:'top' as const,fontWeight:600}}
      })
    }]}
}
export function seriesChart(labels:string[],series:{name:string;color:string;values:(number|null)[]}[],kind:'line'|'bar'):EChartsOption {
  return {...base,grid:{left:54,right:20,top:52,bottom:34},
    tooltip:{...base.tooltip,trigger:'axis'},legend:{top:5,textStyle,itemWidth:15,itemHeight:9},
    xAxis:{...axis,type:'category',data:labels,splitLine:{show:false},boundaryGap:kind==='bar'},
    yAxis:{...axis,type:'value',scale:kind==='line'},
    series:series.map(row=>({type:kind,name:row.name,data:row.values,itemStyle:{color:row.color},symbolSize:7,barMaxWidth:18}))}
}
