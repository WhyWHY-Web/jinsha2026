import type { EChartsOption } from 'echarts'
import type { Dashboard,Station } from './data'
import type { AssessmentReport,MetricValues } from './ecology-types'
import { rankStationRisk } from './monitoring-data.ts'

export const riskPalette:Record<string,string>={'高':'#b63b35','中':'#966007','低':'#08775d','无法评估':'#586e76'}
export const radarDimensions=[{id:'fvc',name:'植被覆盖'},{id:'habitat',name:'生境质量'},{id:'biodiversity',name:'多样性代理'},{id:'climate',name:'气候调节'},{id:'resilience',name:'生态韧性'},{id:'lowDisturbance',name:'低干扰'}]
const runoffColors=['#2f7eb0','#08775d','#966007','#b34e42','#735ca2']
const base:EChartsOption={animationDuration:300,textStyle:{color:'#415f56',fontFamily:'Microsoft YaHei, sans-serif',fontSize:14},tooltip:{trigger:'item',renderMode:'richText',confine:true,backgroundColor:'#143e38',borderColor:'#143e38',textStyle:{color:'#ffffff',fontSize:15,lineHeight:22}},aria:{enabled:true}}
const axis={axisLine:{lineStyle:{color:'#acc5b9'}},axisTick:{show:false},axisLabel:{color:'#415f56',fontSize:14,hideOverlap:true},splitLine:{lineStyle:{color:'#dce9e4',type:'dashed' as const}}}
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
  const risk:EChartsOption={...base,tooltip:{...base.tooltip,formatter:'{b}  {c} 站 ({d}%)'},legend:{bottom:2,selectedMode:false,itemWidth:12,itemHeight:12,textStyle:{color:'#415f56',fontSize:14}},
    title:{text:report?String(valid.length):'—',subtext:'可评估站点',left:'center',top:'32%',itemGap:4,textStyle:{color:'#103d35',fontSize:27,fontWeight:600},subtextStyle:{color:'#415f56',fontSize:14}},
    series:[{type:'pie',stillShowZeroSum:false,radius:['50%','72%'],center:['50%','44%'],avoidLabelOverlap:true,label:{show:false},data:report?distribution:[]}]}
  const zone:EChartsOption={...base,grid:{left:94,right:56,top:16,bottom:56},xAxis:{...axis,type:'value',name:'EEI 分',nameTextStyle:{color:'#415f56'},nameLocation:'middle',nameGap:32},
    yAxis:{...axis,type:'category',inverse:true,data:zones.map(row=>row.zone),splitLine:{show:false}},series:[{type:'bar',barMaxWidth:20,data:zones.map(row=>row.value),itemStyle:{color:'#258c79',borderRadius:[0,4,4,0]},label:{show:true,position:'right',color:'#415f56',fontSize:14,valueAnimation:false,formatter:params=>finite(params.value)?params.value.toFixed(1):'—'}}]}
  const radarSeries=[...(basinRadar && (!selected || selectedRadar)?[{name:'站点等权均值',value:basinRadar}]:[]),...(selectedRadar && selected?[{name:selected.name,value:selectedRadar}]:[])]
  const radar:EChartsOption={...base,
    media:[
      {query:{maxWidth:385},option:{radar:{radius:'60%',axisNameGap:5,axisName:{fontSize:14}}}},
      {query:{maxWidth:335},option:{radar:{radius:'53%',axisNameGap:4,axisName:{fontSize:14}}}},
      {option:{radar:{radius:'68%',axisNameGap:9,axisName:{fontSize:15}}}}
    ],color:['#087e68','#ba5521'],
    tooltip:{...base.tooltip,formatter:params=>{
      const point=Array.isArray(params)?params[0]:params
      const row=radarSeries[point.dataIndex]
      return row?[row.name,...radarDimensions.map((dimension,i)=>dimension.name+'  '+row.value[i].toFixed(4))].join('\n'):''
    }},
    legend:{bottom:2,itemWidth:16,itemHeight:10,textStyle:{fontSize:14,color:'#415f56'}},
    radar:{indicator:radarDimensions.map(item=>({name:item.name,max:1,min:0})),center:['50%','45%'],radius:'68%',axisNameGap:9,splitNumber:4,axisName:{color:'#244a41',fontSize:15,fontWeight:500},axisLine:{lineStyle:{color:'#bdcec7'}},splitLine:{lineStyle:{color:'#bdcec7'}},splitArea:{areaStyle:{color:['#f5faf7','#ffffff']}}},
    series:[{type:'radar',symbolSize:6,lineStyle:{width:2.5},areaStyle:{opacity:.12},data:radarSeries}]}
  const riskBars:EChartsOption={...base,grid:{left:74,right:54,top:16,bottom:36},xAxis:{...axis,type:'value',name:'分',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',inverse:true,data:top.map(row=>row.station.name),splitLine:{show:false}},
    series:[{type:'bar',barMaxWidth:18,data:top.map(row=>({value:row.score,itemStyle:{color:riskPalette[row.level]}})),label:{show:true,position:'right',fontSize:14,color:'#415f56',formatter:params=>finite(params.value)?params.value.toFixed(1):'—'},markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{type:'dashed',opacity:.6},data:[{xAxis:45,lineStyle:{color:riskPalette.中}},{xAxis:58,lineStyle:{color:riskPalette.高}}]}}]}
  const ndvi:EChartsOption={...base,grid:{left:66,right:26,top:24,bottom:36},tooltip:{...base.tooltip,trigger:'axis'},xAxis:{...axis,type:'category',data:data.ndvi.map(row=>String(row.year)),boundaryGap:false},yAxis:{...axis,type:'value',scale:true},
    series:[{name:'NDVI 站点均值',type:'line',smooth:false,symbolSize:7,connectNulls:false,lineStyle:{width:2,color:'#087e68'},itemStyle:{color:'#087e68'},data:data.ndvi.map(row=>row.value),
      markLine:{silent:true,symbol:'none',lineStyle:{color:'#b25a14',type:'dashed'},label:{show:true,position:'insideEndTop',color:'#91420e',fontSize:14},data:[{xAxis:String(year),name:String(year)}]}}]}
  const climateYears=data.climate.map(row=>String(row.year))
  const climate:EChartsOption={...base,
    tooltip:{...base.tooltip,trigger:'axis'},axisPointer:{link:[{xAxisIndex:'all'}]},
    grid:[{left:64,right:25,top:'12%',height:'31%'},{left:64,right:25,top:'58%',bottom:36}],
    xAxis:[0,1].map(gridIndex=>({...axis,gridIndex,type:'category' as const,data:climateYears,axisLabel:{...axis.axisLabel,show:gridIndex===1}})),
    yAxis:[
      {...axis,type:'value',name:'年降水 (mm)',nameTextStyle:{fontSize:14,color:'#28658c',align:'left'},splitNumber:3},
      {...axis,gridIndex:1,type:'value',name:'年均温 (°C)',scale:true,nameTextStyle:{fontSize:14,color:'#9e4a10',align:'left'},splitNumber:3}
    ],
    series:[
      {name:'年降水 mm',type:'bar',barMaxWidth:20,itemStyle:{color:'#3881b4'},data:data.climate.map(row=>row.precip)},
      {name:'年均温 °C',type:'line',xAxisIndex:1,yAxisIndex:1,itemStyle:{color:'#b66318'},symbolSize:5,connectNulls:false,lineStyle:{color:'#b66318',width:2},data:data.climate.map(row=>row.temp)}
    ]}
  const land:EChartsOption={...base,color:['#2b87bf','#248363','#aa635a','#c7a15b','#99c8de','#88ae51','#e6b749'],tooltip:{...base.tooltip,formatter:'{b}  {d}%'},legend:{orient:'vertical',right:8,top:'center',itemWidth:12,itemHeight:12,textStyle:{fontSize:14,color:'#415f56'}},
    series:[{type:'pie',radius:['28%','56%'],center:['34%','50%'],label:{show:false},data:cover}]}
  const stationCount=data.stations.length
  const selectedIndex=data.stations.findIndex(station=>station.id===selected?.id)
  function stationWindow(limit:number) {
    const start=Math.max(0,Math.min(selectedIndex-Math.floor(limit/2),stationCount-limit))
    const show=stationCount>limit
    return {
      grid:{bottom:show?96:62},
      dataZoom:[{type:'slider' as const,show,startValue:start,endValue:Math.max(0,Math.min(stationCount,start+limit)-1),
        xAxisIndex:0,bottom:6,height:26,showDetail:false,brushSelect:false,showDataShadow:false,
        borderColor:'#c8dcd4',fillerColor:'#087e6829',handleSize:'110%'}]
    }
  }
  const stationNdvi:EChartsOption={...base,
    media:[
      {query:{maxWidth:409},option:stationWindow(8)},
      {query:{minWidth:410,maxWidth:599},option:stationWindow(12)},
      {option:stationWindow(stationCount)}
    ],grid:{left:48,right:14,top:20,bottom:62},xAxis:{...axis,type:'category',data:data.stations.map(row=>row.name),axisLabel:{...axis.axisLabel,interval:0,rotate:45}},yAxis:{...axis,type:'value',min:-1,max:1},
    series:[{name:year+' 年 NDVI',type:'bar',barMaxWidth:18,data:data.stations.map(row=>({value:ndviValues[row.id] ?? null,itemStyle:{color:row.id===selected?.id?'#be5b1a':'#13866b'}}))}]}
  const driverNames=[['slide','滑坡敏感性'],['deg','退化压力'],['lsi','土地胁迫']] as const
  const driverValues=driverNames.map(([id,name])=>({name,value:means?.[id] ?? null}))
  const drivers:EChartsOption={...base,grid:{left:94,right:62,top:20,bottom:36},xAxis:{...axis,type:'value',name:'经验分',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',data:driverNames.map(([,name])=>name),splitLine:{show:false}},
    series:[{type:'bar',barMaxWidth:16,data:driverValues.map(({value},index)=>({value,itemStyle:{color:['#ba602f','#705a99','#2985ae'][index]}})),label:{show:true,position:'right',fontSize:14,color:'#415f56',formatter:params=>finite(params.value)?params.value.toFixed(1):'—'}}]}
  const runoffByStation=new Map(runoffCompareRows.map(row=>[row.station,row]))
  const runoffCompare:EChartsOption={...base,grid:{left:76,right:84,top:16,bottom:36},tooltip:{...base.tooltip,trigger:'item',formatter:params=>{
      const item=Array.isArray(params)?params[0]:params
      const name=item && typeof item==='object' && 'name' in item?String(item.name):''
      const row=runoffByStation.get(name)
      return row?`${row.station}\n年均流量：${finite(row.mean)?row.mean.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s\n年最低：${finite(row.min)?row.min.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s\n年最高：${finite(row.max)?row.max.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'} m³/s`:`${name}\n当前年份暂无径流档案`
    }},xAxis:{...axis,type:'value',name:'m³/s',nameTextStyle:{color:'#415f56'}},yAxis:{...axis,type:'category',inverse:true,data:runoffCompareRows.map(row=>row.station),splitLine:{show:false}},
    series:[{name:'年均流量',type:'bar',barMaxWidth:18,data:runoffCompareRows.map((row,index)=>({value:row.mean,itemStyle:{color:row.station===selected?.name?'#966007':runoffColors[index%runoffColors.length]}})),label:{show:true,position:'right',fontSize:14,color:'#415f56',formatter:params=>finite(params.value)?params.value.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'}}]}
  const runoffTrend:EChartsOption={...base,legend:{type:'scroll',top:6,itemWidth:16,itemHeight:10,textStyle:{fontSize:14,color:'#415f56'}},tooltip:{...base.tooltip,trigger:'axis'},grid:{left:70,right:26,top:72,bottom:38},xAxis:{...axis,type:'category',data:runoffYears.map(String),axisLabel:{...axis.axisLabel,interval:'auto'}},yAxis:{...axis,type:'value',name:'m³/s',scale:true,nameTextStyle:{color:'#415f56'}},
    series:runoffStations.map((station,index)=>({name:station,type:'line',symbol:'none',smooth:false,lineStyle:{width:selected?.name===station?3:2,opacity:selected && selected.name!==station ? .35 : 1,color:runoffColors[index%runoffColors.length]},itemStyle:{color:runoffColors[index%runoffColors.length]},data:runoffYears.map(runoffYear=>runoffRows.find(row=>row.station===station && row.year===runoffYear)?.mean ?? null),...(index===0 && runoffYears.includes(year)?{markLine:{silent:true,symbol:'none',lineStyle:{color:'#b25a14',type:'dashed'},label:{show:true,position:'insideEndTop',color:'#91420e',fontSize:14},data:[{xAxis:String(year),name:String(year)}]}}:{})}))}
  const runoffMonthly:EChartsOption={...base,color:runoffColors,legend:{type:'scroll',top:6,itemWidth:16,itemHeight:10,textStyle:{fontSize:14,color:'#415f56'}},tooltip:{...base.tooltip,trigger:'axis',formatter:params=>{
      const items=Array.isArray(params)?params:[params],month=String(items[0]?.name ?? ''),monthNumber=Number(month.replace('月',''))
      return [month+' · 月均流量 (m³/s)',...items.map(item=>{
        const station=String(item.seriesName ?? ''),row=runoffMonthlyRows.find(value=>value.station===station && value.year===year && value.month===monthNumber)
        const mean=finite(row?.mean)?row.mean.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—',max=finite(row?.max)?row.max.toLocaleString('zh-CN',{maximumFractionDigits:1}):'—'
        return `${item.marker ?? ''}${station}：${mean} · 日最高 ${max} m³/s`
      })].join('\n')
    }},grid:{left:70,right:26,top:72,bottom:38},xAxis:{...axis,type:'category',data:runoffMonths.map(month=>month+'月')},yAxis:{...axis,type:'value',name:'m³/s',scale:true,nameTextStyle:{color:'#415f56'}},
    series:runoffStations.map((station,index)=>({name:station,type:'line',symbol:'circle',symbolSize:selected?.name===station?9:7,smooth:false,lineStyle:{width:selected?.name===station?3:2,opacity:selected && selected.name!==station ? .35 : 1,color:runoffColors[index%runoffColors.length]},itemStyle:{color:runoffColors[index%runoffColors.length]},data:runoffMonths.map(month=>runoffMonthlyRows.find(row=>row.station===station && row.year===year && row.month===month)?.mean ?? null)}))}
  const eeiPie:EChartsOption={...risk,title:{text:report?String(report.summary.count):'—',subtext:'有效评估站点',left:'center',top:'32%',itemGap:4,textStyle:{color:'#103d35',fontSize:27,fontWeight:600},subtextStyle:{color:'#415f56',fontSize:14}},
    series:[{type:'pie',stillShowZeroSum:false,radius:['50%','72%'],center:['50%','44%'],label:{show:false},data:['A','B','C','D'].map((name,index)=>({name,value:report?.summary.grades[name] ?? 0,itemStyle:{color:['#0b896c','#2e78aa','#d5972b','#be5548'][index]}}))}]}
  return {risk,zone,radar,riskBars,ndvi,stationNdvi,climate,land,drivers,eeiPie,runoffCompare,runoffTrend,runoffMonthly,zones,top,cover,distribution,driverValues,radarSeries,runoffCompareRows,runoffTrendRows,runoffStations,runoffYears,runoffMonths,runoffMonthlyYears,runoffMonthlyCompareRows}
}
