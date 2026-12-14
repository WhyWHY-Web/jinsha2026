import type { EChartsOption } from 'echarts'
import type { Dashboard,Station } from './data'
import type { AssessmentReport,MetricValues } from './ecology-types'
import { rankStationRisk } from './monitoring-data.ts'

export const riskPalette:Record<string,string>={'高':'#b63b35','中':'#966007','低':'#08775d','无法评估':'#586e76'}
export const radarDimensions=[{id:'fvc',name:'植被覆盖'},{id:'habitat',name:'生境质量'},{id:'biodiversity',name:'多样性代理'},{id:'climate',name:'气候调节'},{id:'resilience',name:'生态韧性'},{id:'lowDisturbance',name:'低干扰'}]
const runoffColors=['#2f7eb0','#08775d','#966007','#b34e42','#735ca2']
const base:EChartsOption={animationDuration:300,textStyle:{color:'#415f56',fontFamily:'Microsoft YaHei, sans-serif',fontSize:11},tooltip:{trigger:'item',renderMode:'richText',confine:true,backgroundColor:'#143e38',borderColor:'#143e38',textStyle:{color:'#ffffff'}},aria:{enabled:true}}
const axis={axisLine:{lineStyle:{color:'#acc5b9'}},axisTick:{show:false},axisLabel:{color:'#415f56',fontSize:12},splitLine:{lineStyle:{color:'#dce9e4',type:'dashed' as const}}}
const finite=(value:unknown):value is number=>typeof value==='number' && Number.isFinite(value)
export function radarValues(values:MetricValues|null|undefined):number[]|null {
  if(!values)return null
  const series=radarDimensions.map(item=>item.id==='lowDisturbance'?finite(values.disturbance)?1-values.disturbance:null:values[item.id])
  return series.every(value=>finite(value) && value>=0 && value<=1)?series as number[]:null
}
export function coverComposition(stations:Station[],selected:Station|null) {
  const covers=(selected?[selected]:stations).flatMap(row=>{
    if(!row.cover)return []
    const values=Object.values(row.cover),sum=values.reduce((total,value)=>total+value,0)
    if(values.some(value=>!finite(value) || value<0) || Math.abs(sum-1)>.01 && Math.abs(sum-100)>1)return []
    const scale=sum>2?100:1
    return [Object.fromEntries(Object.entries(row.cover).map(([key,value])=>[key,value/scale]))]
  })
  const keys=[...new Set(covers.flatMap(cover=>Object.keys(cover)))]
  return keys.flatMap(name=>{
    const values=covers.map(row=>row[name] ?? 0)
    return values.length?[{name,value:values.reduce((sum,value)=>sum+value,0)/values.length}]:[]
  }).filter(row=>row.value>0)
}
export function dashboardCharts(data:Dashboard,report:AssessmentReport|null,selected:Station|null,year:number,level='全部',ndviValues:Record<string,number|null>={}) {
  const ranked=rankStationRisk(data.stations,report),valid=ranked.filter(row=>row.score!==null)
  const filtered=ranked.filter(row=>level==='全部' || row.level===level)
  const distribution=['高','中','低','无法评估'].map(name=>({name,value:ranked.filter(row=>row.level===name).length,itemStyle:{color:riskPalette[name]}}))
  const zones=[...new Set(data.stations.map(row=>row.zone))].map(zone=>{
    const rows=report?.stations.filter(row=>row.zone===zone && finite(row.metrics.eei)) ?? []
    return {zone,count:rows.length,value:rows.length?rows.reduce((sum,row)=>sum+row.metrics.eei!,0)/rows.length:null}
  })
  const model=report?.stations.find(row=>row.id===selected?.id)
  const means=selected ? model?.metrics : report?.summary.means
  const selectedRadar=radarValues(model?.metrics),basinRadar=radarValues(report?.summary.means)
  const top=filtered.filter(row=>row.score!==null).slice(0,8)
  const cover=coverComposition(data.stations,selected)
  const runoffRows=data.runoff ?? [],runoffMonthlyRows=data.runoffMonthly ?? [],stationOrder=new Map(data.stations.map((station,index)=>[station.name,index]))
  const runoffStations=[...new Set([...runoffRows.map(row=>row.station),...runoffMonthlyRows.map(row=>row.station)])].sort((left,right)=>(stationOrder.get(left) ?? Infinity)-(stationOrder.get(right) ?? Infinity) || left.localeCompare(right,'zh-CN'))
  const runoffYears=[...new Set(runoffRows.map(row=>row.year).filter(Number.isInteger))].sort((left,right)=>left-right)
  const runoffCompareRows=runoffStations.map(station=>{
    const row=runoffRows.find(item=>item.station===station && item.year===year)
    return {station,mean:finite(row?.mean)?row.mean:null,min:finite(row?.min)?row.min:null,max:finite(row?.max)?row.max:null}
  })
  const runoffTrendRows=runoffYears.map(runoffYear=>({year:runoffYear,values:runoffStations.map(station=>runoffRows.find(row=>row.station===station && row.year===runoffYear)?.mean ?? null)}))
  const runoffMonths=[...new Set(runoffMonthlyRows.map(row=>row.month).filter(month=>Number.isInteger(month) && month>=1 && month<=12))].sort((left,right)=>left-right)
  const runoffMonthlyYears=[...new Set(runoffMonthlyRows.map(row=>row.year).filter(Number.isInteger))].sort((left,right)=>left-right)
  const runoffMonthlyCompareRows=runoffMonths.map(month=>({month,values:runoffStations.map(station=>runoffMonthlyRows.find(row=>row.station===station && row.year===year && row.month===month)?.mean ?? null)}))
  const risk:EChartsOption={...base,legend:{bottom:2,itemWidth:8,itemHeight:8,textStyle:{color:'#415f56',fontSize:12}},
    title:{text:report?String(valid.length):'—',subtext:'可评估站点',left:'center',top:'31%',textStyle:{color:'#103d35',fontSize:27,fontWeight:600},subtextStyle:{color:'#415f56',fontSize:12}},
    series:[{type:'pie',radius:['54%','76%'],center:['50%','44%'],avoidLabelOverlap:true,label:{show:false},emphasis:{label:{show:true,formatter:'{b}\n{c} 站',color:'#415f56',fontSize:12}},data:report?distribution:[]}]}
  const zone:EChartsOption={...base,grid:{left:80,right:42,top:12,bottom:40},xAxis:{...axis,type:'value',name:'EEI 分',nameTextStyle:{color:'#415f56'},nameLocation:'middle',nameGap:18},
    yAxis:{...axis,type:'category',inverse:true,data:zones.map(row=>row.zone),splitLine:{show:false}},series:[{type:'bar',barMaxWidth:10,data:zones.map(row=>row.value),itemStyle:{color:'#258c79',borderRadius:[0,4,4,0]},label:{show:true,position:'right',color:'#415f56',fontSize:12,valueAnimation:false,formatter:params=>finite(params.value)?params.value.toFixed(1):'—'}}]}
  const radarSeries=[...(basinRadar && (!selected || selectedRadar)?[{name:'站点等权均值',value:basinRadar}]:[]),...(selectedRadar && selected?[{name:selected.name,value:selectedRadar}]:[])]
  const radar:EChartsOption={...base,color:['#087e68','#ba6325'],legend:{bottom:0,itemWidth:10,itemHeight:6,textStyle:{fontSize:12,color:'#415f56'}},
    radar:{indicator:radarDimensions.map(item=>({name:item.name,max:1,min:0})),center:['50%','43%'],radius:'55%',axisNameGap:6,splitNumber:4,axisName:{color:'#415f56',fontSize:12},axisLine:{lineStyle:{color:'#bdcec7'}},splitLine:{lineStyle:{color:'#bdcec7'}},splitArea:{areaStyle:{color:['#f5faf7','#ffffff']}}},
    series:[{type:'radar',symbolSize:3,lineStyle:{width:2},areaStyle:{opacity:.14},data:radarSeries}]}
  const riskBars:EChartsOption={...base,grid:{left:59,right:43,top:8,bottom:18},xAxis:{...axis,type:'value',name:'分',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',inverse:true,data:top.map(row=>row.station.name),splitLine:{show:false}},
    series:[{type:'bar',barMaxWidth:9,data:top.map(row=>({value:row.score,itemStyle:{color:riskPalette[row.level]}})),label:{show:true,position:'right',fontSize:12,color:'#415f56',formatter:params=>finite(params.value)?params.value.toFixed(1):'—'},markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{type:'dashed',opacity:.6},data:[{xAxis:45,lineStyle:{color:riskPalette.中}},{xAxis:58,lineStyle:{color:riskPalette.高}}]}}]}
  const ndvi:EChartsOption={...base,grid:{left:40,right:18,top:16,bottom:25},tooltip:{...base.tooltip,trigger:'axis'},xAxis:{...axis,type:'category',data:data.ndvi.map(row=>String(row.year)),boundaryGap:false},yAxis:{...axis,type:'value',scale:true},
    series:[{name:'NDVI 站点均值',type:'line',smooth:false,symbolSize:4,connectNulls:false,lineStyle:{width:2,color:'#087e68'},itemStyle:{color:'#087e68'},areaStyle:{color:'#20a076',opacity:.12},data:data.ndvi.map(row=>row.value),
      markLine:{silent:true,symbol:'none',lineStyle:{color:'#b25a14',type:'dashed'},label:{show:true,position:'insideEndTop',color:'#91420e',fontSize:12},data:[{xAxis:String(year),name:String(year)}]}}]}
  const climate:EChartsOption={...base,legend:{top:0,itemWidth:10,itemHeight:6,textStyle:{fontSize:12,color:'#415f56'}},tooltip:{...base.tooltip,trigger:'axis'},grid:{left:48,right:40,top:32,bottom:23},
    xAxis:{...axis,type:'category',data:data.climate.map(row=>String(row.year)),axisLabel:{...axis.axisLabel,interval:'auto'}},yAxis:[{...axis,type:'value',name:'mm',nameTextStyle:{fontSize:11,color:'#415f56'}},{...axis,type:'value',name:'°C',scale:true,nameTextStyle:{fontSize:11,color:'#415f56'},splitLine:{show:false}}],
    series:[{name:'年降水 mm',type:'bar',barMaxWidth:8,itemStyle:{color:'#4389bb'},data:data.climate.map(row=>row.precip)},{name:'年均温 °C',type:'line',itemStyle:{color:'#b66318'},yAxisIndex:1,symbol:'none',connectNulls:false,lineStyle:{color:'#b66318',width:2},data:data.climate.map(row=>row.temp)}]}
  const land:EChartsOption={...base,color:['#2b87bf','#248363','#aa635a','#c7a15b','#99c8de','#88ae51','#e6b749'],legend:{orient:'vertical',right:1,top:'center',itemWidth:7,itemHeight:7,textStyle:{fontSize:12,color:'#415f56'}},
    series:[{type:'pie',radius:['27%','70%'],center:['35%','48%'],label:{show:false},emphasis:{label:{show:true,color:'#415f56',fontSize:11,formatter:'{b}\n{d}%'}},data:cover}]}
  const stationNdvi:EChartsOption={...base,grid:{left:37,right:12,top:15,bottom:42},xAxis:{...axis,type:'category',data:data.stations.map(row=>row.name),axisLabel:{...axis.axisLabel,interval:'auto',hideOverlap:true,rotate:40}},yAxis:{...axis,type:'value',min:-1,max:1},
    series:[{name:year+' 年 NDVI',type:'bar',barMaxWidth:18,data:data.stations.map(row=>({value:ndviValues[row.id] ?? null,itemStyle:{color:row.id===selected?.id?'#be5b1a':'#13866b'}}))}]}
  const driverNames=[['slide','滑坡敏感性'],['deg','退化压力'],['lsi','土地胁迫']] as const
  const driverValues=driverNames.map(([id,name])=>({name,value:means?.[id] ?? null}))
  const drivers:EChartsOption={...base,grid:{left:78,right:60,top:15,bottom:22},xAxis:{...axis,type:'value',name:'经验分',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',data:driverNames.map(([,name])=>name),splitLine:{show:false}},
    series:[{type:'bar',barMaxWidth:16,data:driverValues.map(({value},index)=>({value,itemStyle:{color:['#ba602f','#705a99','#2985ae'][index]}})),label:{show:true,position:'right',fontSize:12,color:'#415f56',formatter:params=>finite(params.value)?params.value.toFixed(1):'—'}}]}
  const runoffByStation=new Map(runoffCompareRows.map(row=>[row.station,row]))
  const runoffCompare:EChartsOption={...base,grid:{left:66,right:58,top:10,bottom:24},tooltip:{...base.tooltip,trigger:'item',formatter:params=>{
      const item=Array.isArray(params)?params[0]:params
      const name=item && typeof item==='object' && 'name' in item?String(item.name):''
      const row=runoffByStation.get(name)
      return row?`${row.station}\n年均流量：${finite(row.mean)?row.mean.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s\n年最低：${finite(row.min)?row.min.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s\n年最高：${finite(row.max)?row.max.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s`:`${name}\n当前年份暂无径流档案`
    }},xAxis:{...axis,type:'value',name:'m³/s',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',inverse:true,data:runoffCompareRows.map(row=>row.station),splitLine:{show:false}},
    series:[{name:'年均流量',type:'bar',barMaxWidth:18,data:runoffCompareRows.map((row,index)=>({value:row.mean,itemStyle:{color:row.station===selected?.name?'#966007':runoffColors[index%runoffColors.length]}})),label:{show:true,position:'right',fontSize:12,color:'#415f56',formatter:params=>finite(params.value)?params.value.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'}}]}
  const runoffTrend:EChartsOption={...base,legend:{top:0,itemWidth:10,itemHeight:6,textStyle:{fontSize:12,color:'#415f56'}},tooltip:{...base.tooltip,trigger:'axis'},grid:{left:56,right:26,top:34,bottom:24},xAxis:{...axis,type:'category',data:runoffYears.map(String),axisLabel:{...axis.axisLabel,interval:Math.max(0,Math.ceil(runoffYears.length/8)-1)}},yAxis:{...axis,type:'value',name:'m³/s',scale:true,nameTextStyle:{color:'#415f56'}},
    series:runoffStations.map((station,index)=>({name:station,type:'line',symbol:'none',smooth:false,lineStyle:{width:selected?.name===station?2.5:1.4,opacity:selected && selected.name!==station ? .35 : 1,color:runoffColors[index%runoffColors.length]},itemStyle:{color:runoffColors[index%runoffColors.length]},data:runoffYears.map(runoffYear=>runoffRows.find(row=>row.station===station && row.year===runoffYear)?.mean ?? null),...(index===0 && runoffYears.includes(year)?{markLine:{silent:true,symbol:'none',lineStyle:{color:'#b25a14',type:'dashed'},label:{show:true,position:'insideEndTop',color:'#91420e',fontSize:12},data:[{xAxis:String(year),name:String(year)}]}}:{})}))}
  const runoffMonthly:EChartsOption={...base,color:runoffColors,legend:{top:0,itemWidth:10,itemHeight:6,textStyle:{fontSize:12,color:'#415f56'}},tooltip:{...base.tooltip,trigger:'axis',formatter:params=>{
      const items=Array.isArray(params)?params:[params],month=String(items[0]?.name ?? ''),monthNumber=Number(month.replace('月',''))
      return [month,...items.map(item=>{
        const station=String(item.seriesName ?? ''),row=runoffMonthlyRows.find(value=>value.station===station && value.year===year && value.month===monthNumber)
        const mean=finite(row?.mean)?row.mean.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—',max=finite(row?.max)?row.max.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'
        return `${item.marker ?? ''}${station}：${mean} m³/s · 月内日最高 ${max} m³/s`
      })].join('\n')
    }},grid:{left:56,right:26,top:34,bottom:24},xAxis:{...axis,type:'category',data:runoffMonths.map(month=>month+'月')},yAxis:{...axis,type:'value',name:'m³/s',scale:true,nameTextStyle:{color:'#415f56'}},
    series:runoffStations.map((station,index)=>({name:station,type:'line',symbol:'circle',symbolSize:selected?.name===station?5:3,smooth:false,lineStyle:{width:selected?.name===station?2.5:1.4,opacity:selected && selected.name!==station ? .35 : 1,color:runoffColors[index%runoffColors.length]},itemStyle:{color:runoffColors[index%runoffColors.length]},data:runoffMonths.map(month=>runoffMonthlyRows.find(row=>row.station===station && row.year===year && row.month===month)?.mean ?? null)}))}
  const eeiPie:EChartsOption={...risk,title:{text:report?String(report.summary.count):'—',subtext:'有效评估站点',left:'center',top:'31%',textStyle:{color:'#103d35',fontSize:27,fontWeight:600},subtextStyle:{color:'#415f56',fontSize:12}},
    series:[{type:'pie',radius:['54%','76%'],center:['50%','44%'],label:{show:false},emphasis:{label:{show:true,formatter:'{b} 组\n{c} 站',color:'#415f56',fontSize:12}},data:['A','B','C','D'].map((name,index)=>({name,value:report?.summary.grades[name] ?? 0,itemStyle:{color:['#0b896c','#2e78aa','#d5972b','#be5548'][index]}}))}]}
  return {risk,zone,radar,riskBars,ndvi,stationNdvi,climate,land,drivers,eeiPie,runoffCompare,runoffTrend,runoffMonthly,zones,top,cover,distribution,driverValues,radarSeries,runoffCompareRows,runoffTrendRows,runoffStations,runoffYears,runoffMonths,runoffMonthlyYears,runoffMonthlyCompareRows}
}
