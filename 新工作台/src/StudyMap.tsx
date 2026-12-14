import { useEffect,useState } from 'react'
import { registerMap,use as useCharts } from 'echarts/core'
import { GeoComponent } from 'echarts/components'
import { LinesChart,ScatterChart } from 'echarts/charts'
import type { EChartsOption } from 'echarts'
import type { FeatureCollection,LineString,MultiLineString,Polygon,MultiPolygon } from 'geojson'
import { DashboardChart } from './DashboardChart'
import type { StudyRow } from './rain-study'
import { gold,mint } from './study-charts'

useCharts([GeoComponent,LinesChart,ScatterChart])
const mapName='jinsha-research'
type Line={coords:number[][]}
let network:Line[]|undefined
async function loadNetwork(signal:AbortSignal) {
  const get=async (path:string)=>{
    const response=await fetch('/api/layers/'+path,{signal})
    if(!response.ok)throw Error()
    return response.json()
  }
  const [basin,rivers]:[FeatureCollection<Polygon|MultiPolygon>,FeatureCollection<LineString|MultiLineString>]=await Promise.all([get('basin'),get('river-network')])
  if(signal.aborted || network)return
  for(const feature of basin.features)feature.properties={name:String(feature.properties?.HYBAS_ID)}
  registerMap(mapName,basin as Parameters<typeof registerMap>[1])
  network=rivers.features.filter(feature=>feature.properties?.role==='main')
    .flatMap(({geometry})=>(geometry.type==='LineString'?[geometry.coordinates]:geometry.coordinates).map(coords=>({coords})))
}
export default function StudyMap({rows,candidates,selected,pick}:{rows:StudyRow[];candidates:StudyRow[];selected?:string;pick:(name:string)=>void}) {
  const [state,setState]=useState(network?'ready':'loading')
  useEffect(()=>{
    if(state!=='loading')return
    const controller=new AbortController()
    loadNetwork(AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      .then(()=>{if(!controller.signal.aborted)setState('ready')})
      .catch(()=>{if(!controller.signal.aborted)setState('error')})
    return ()=>controller.abort()
  },[state])
  if(state==='error')return <button onClick={()=>setState('loading')}>流域图读取失败，重新加载</button>
  if(!network)return <p role="status">正在读取子流域边界和河网…</p>
  const option:EChartsOption={
    animationDuration:200,aria:{enabled:true},
    geo:{map:mapName,roam:true,scaleLimit:{min:1,max:18},aspectScale:0.87,layoutCenter:['50%','50%'],layoutSize:'94%',
      silent:true,itemStyle:{areaColor:'#193547',borderColor:'#477a92',borderWidth:.8}},
    tooltip:{renderMode:'richText',confine:true,backgroundColor:'#101827',borderColor:'#395573',textStyle:{color:'#e6f5ff'}},
    series:[
      {type:'lines',coordinateSystem:'geo',polyline:true,silent:true,data:network,lineStyle:{color:'#64bfff',width:1.4,opacity:.9}},
      {type:'scatter',coordinateSystem:'geo',labelLayout:{hideOverlap:true},
        data:rows.slice().sort((a,b)=>Number(a.station.id===selected)-Number(b.station.id===selected)).map(row=>{
          const active=row.station.id===selected
          const flagged=candidates.includes(row)
          return {name:row.station.name,value:[row.station.lon,row.station.lat],symbol:flagged?'diamond':'circle',symbolSize:active?17:flagged?13:9,
            tooltip:{formatter:row.station.name+' · ΔNDVI '+row.ndvi+'\n降水变化 '+row.rain+' mm'},
            itemStyle:{color:flagged?gold:mint,opacity:1,borderWidth:active?2:1,borderColor:active?'#fff':'#0d1d35'},
            label:{show:active,formatter:'{b}',position:'right' as const,backgroundColor:'#0a101d',color:'#fff',padding:[4,6]}}
        })}
    ]}
  return <DashboardChart option={option} label="流域子区与可比站点，金色菱形标示本次候选站点。站点对照表可切换选中项。" onPick={pick}/>
}
