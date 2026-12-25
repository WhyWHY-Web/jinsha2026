import { useEffect, useRef, useState } from 'react'
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson'
import type { RseiPair } from './ecology-types'
import { downloadText } from './assessment-export'
import { rseiEvidence, saveRun } from './saved-runs'
import {changeColors} from './chart-palette'
import {rseiAreaCsv,rseiChangeBounds,rseiDifference} from './rsei-comparison'
import {useTheme} from './theme'
import './rsei-pair.css'

type Basins=FeatureCollection<Polygon|MultiPolygon,{HYBAS_ID:string|number}>
const colors=['#bc846b','#c8ad67','#90be78','#45ad8e','#43caba']
const missing='#647f90'
const number=(value:number|null|undefined,digits=3)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits})

function PairMap({features,caption,areas,period,selected,onSelect}:{
  features:Basins['features'];caption:string;areas:RseiPair['areas'];period:'start'|'end'|'change';selected:string;onSelect:(id:string)=>void
}) {
  const theme=useTheme()
  const dark=theme==='dark'
  const canvas=useRef<HTMLCanvasElement>(null)
  const paths=useRef<{id:string;shape:Path2D}[]>([])
  useEffect(()=>{
    const node=canvas.current,context=node?.getContext('2d')
    if(!node || !context || !features.length)return
    const polygons=features.map(({geometry,properties})=>({id:'subbasin:'+properties.HYBAS_ID,
      polygons:geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates}))
    const points=polygons.flatMap(row=>row.polygons.flat(2))
    const west=points.reduce((value,point)=>Math.min(value,point[0]),Infinity),east=points.reduce((value,point)=>Math.max(value,point[0]),-Infinity)
    const south=points.reduce((value,point)=>Math.min(value,point[1]),Infinity),north=points.reduce((value,point)=>Math.max(value,point[1]),-Infinity)
    const longitudeScale=Math.cos((south+north)*Math.PI/360)
    function draw() {
      const width=node!.clientWidth,height=node!.clientHeight
      if(width<20 || height<20)return
      const ratio=Math.min(window.devicePixelRatio || 1,2)
      node!.width=width*ratio;node!.height=height*ratio
      context!.scale(ratio,ratio)
      const scale=Math.min((width-16)/((east-west)*longitudeScale),(height-16)/(north-south))
      const left=(width-(east-west)*scale*longitudeScale)/2,top=(height-(north-south)*scale)/2
      paths.current=polygons.map(row=>{
        const shape=new Path2D()
        for(const polygon of row.polygons)for(const ring of polygon) {
          ring.forEach(([lon,lat],index)=>{
            const x=left+(lon-west)*scale*longitudeScale,y=top+(north-lat)*scale
            if(index===0)shape.moveTo(x,y);else shape.lineTo(x,y)
          })
          shape.closePath()
        }
        return {id:row.id,shape}
      })
      for(const {id,shape} of paths.current) {
        const value=period==='change'?areas[id]?.pairedDelta:areas[id]?.[period].value
        context!.fillStyle=value==null?missing:period==='change'?changeColors[rseiChangeBounds.filter(v=>value>=v).length]:
          colors[Math.min(4,Math.floor(Math.max(0,value)*5))]
        context!.fill(shape,'evenodd')
        context!.lineWidth=0.8;context!.strokeStyle=dark?'#091117':'#ffffff';context!.stroke(shape)
      }
      const focused=paths.current.find(row=>row.id===selected)
      if(focused){
        context!.lineWidth=5;context!.strokeStyle=dark?'#091117':'#ffffff';context!.stroke(focused.shape)
        context!.lineWidth=2.5;context!.strokeStyle=dark?'#f2b646':'#b86a14';context!.stroke(focused.shape)
      }
    }
    draw()
    const observer=new ResizeObserver(draw)
    observer.observe(node)
    return ()=>observer.disconnect()
  },[features,areas,period,selected,theme])
  return <figure><figcaption>{caption}</figcaption><canvas ref={canvas} aria-label={caption+' 子流域 RSEI 地图'} role="img" onClick={event=>{
    const context=event.currentTarget.getContext('2d')
    if(!context)return
    const bounds=event.currentTarget.getBoundingClientRect(),ratio=event.currentTarget.width/bounds.width
    const row=paths.current.find(({shape})=>context.isPointInPath(shape,(event.clientX-bounds.left)*ratio,(event.clientY-bounds.top)*ratio,'evenodd'))
    if(row)onSelect(row.id)
  }}/></figure>
}

export function RseiPairMaps({startYear,endYear,mask,basin,startSensor,endSensor,showChange=false}:{
  startYear:number;endYear:number;mask:'pair'|'annual';basin:string|null;startSensor:string;endSensor:string;showChange?:boolean
}) {
  const [boundary,setBoundary]=useState<Basins|null>(null)
  const [boundaryError,setBoundaryError]=useState('')
  const [retry,setRetry]=useState(0)
  const [saveResult,setSaveResult]=useState<{key:string;message:string}|null>(null)
  const [selected,setSelected]=useState(basin?'subbasin:'+basin:'basin')
  const [change,setChange]=useState(showChange)
  const key=startYear+'|'+endYear+'|'+mask+'|'+retry
  const [response,setResponse]=useState<{key:string;data?:RseiPair;error?:string}|null>(null)
  useEffect(()=>{
    if(boundary)return
    const controller=new AbortController()
    setBoundaryError('')
    fetch('/api/layers/basin',{signal:controller.signal}).then(result=>{
      if(!result.ok)throw new Error('流域边界读取失败')
      return result.json()
    }).then(setBoundary).catch(error=>{if(!controller.signal.aborted)setBoundaryError(error.message)})
    return ()=>controller.abort()
  },[boundary,retry])
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/layers/rsei-pair?startYear='+startYear+'&endYear='+endYear+'&mask='+mask,{signal:controller.signal}).then(async result=>{
      const payload=await result.json()
      if(!result.ok)throw new Error(payload.error ?? '双期统计读取失败')
      if(!controller.signal.aborted)setResponse({key,data:payload})
    }).catch(error=>{if(!controller.signal.aborted)setResponse({key,error:error.message})})
    return ()=>controller.abort()
  },[key,startYear,endYear,mask])
  const current=response?.key===key?response:null
  const error=boundaryError || current?.error
  if(error)return <p className="eco-error" role="alert">{error} <button type="button" onClick={()=>setRetry(count=>count+1)}>重试双图</button></p>
  if(!boundary || !current?.data)return <p role="status">读取同尺度双图…</p>
  const data=current.data
  const features=basin?boundary.features.filter(row=>String(row.properties.HYBAS_ID)===basin):boundary.features
  const scope=data.areas[selected]
  if(!scope)return <p role="alert">所选区域缺少面积统计，无法核查。</p>
  const differences=mask==='pair'&&change
  const ids=features.map(f=>'subbasin:'+f.properties.HYBAS_ID)
  const flips=ids.filter(id=>data.areas[id]?.commonCheck?.opposite)
  const deltas=ids.map(id=>data.areas[id]?.pairedDelta).filter((d):d is number=>typeof d==='number')
  const check=scope.commonCheck
  const caption=mask==='pair'?'两期共同有效覆盖':'各期独立有效覆盖'
  const startLabel=startYear+' · '+startSensor,endLabel=endYear+' · '+endSensor
  const evidenceKey=key+'|'+selected
  async function capture(save:boolean) {
    try {
      const evidence=await rseiEvidence(data,selected,{start:startSensor,end:endSensor},window.location.href)
      if(save)await saveRun(evidence)
      else downloadText('金沙江-RSEI双图-'+startYear+'-'+endYear+'.json',JSON.stringify(evidence,null,2))
      setSaveResult({key:evidenceKey,message:save?'已保存到成果中心。':'双图证据已导出。'})
    } catch(error) {setSaveResult({key:evidenceKey,message:(error as Error).message})}
  }
  return <section className="rsei-pair" aria-label="RSEI 同尺度双图">
    {mask==='pair'&&<div className="rsei-display" role="group" aria-label="遥感地图视图">
      <button type="button" aria-pressed={change} onClick={()=>setChange(true)}>变化图</button>
      <button type="button" aria-pressed={!change} onClick={()=>setChange(false)}>同尺度双图</button>
      <button type="button" onClick={()=>downloadText('金沙江-RSEI-子流域-'+startYear+'-'+endYear+'.csv',rseiAreaCsv(data,ids),'text/csv;charset=UTF-8')}>子流域 CSV</button>
    </div>}
    {differences?<div className="rsei-pair-grid rsei-change">
      <PairMap features={features} caption={endLabel+' 减 '+startLabel+' · 两期共同像元'} areas={data.areas}
        period="change" selected={selected} onSelect={setSelected}/>
      <div className="rsei-check">
        <b>{selected==='basin'?'全流域':'子流域 '+selected.slice(9)} · {rseiDifference(scope.pairedDelta)}</b>
        <p>升 {deltas.filter(d=>d>0).length}　降 {deltas.filter(d=>d<0).length}　持平 {deltas.filter(d=>d===0).length}　缺测 {ids.length-deltas.length} 个子流域</p>
        <div className="rsei-swatch" aria-hidden="true">{changeColors.map(c=><i key={c} style={{background:c}}/>)}</div>
        <div className="rsei-scale">{rseiChangeBounds.map(n=><span key={n}>{n}</span>)}</div>
        <p>橙色降低，青色升高。中间浅色为接近零，灰色为缺测。分界值只用于读图。</p>
        {flips.map(id=><button type="button" className="rsei-flip" key={id} onClick={()=>setSelected(id)}>
          核查方向相反的 {id.slice(9)}</button>)}
      </div>
    </div>:<>
    <div className="rsei-pair-grid">
      <PairMap features={features} caption={startLabel} areas={data.areas} period="start" selected={selected} onSelect={setSelected}/>
      <PairMap features={features} caption={endLabel} areas={data.areas} period="end" selected={selected} onSelect={setSelected}/>
    </div>
    <div className="rsei-pair-legend">{colors.map((color,index)=><span key={color}><i style={{background:color}}/>{(index/5).toFixed(1)}–{((index+1)/5).toFixed(1)}</span>)}<span><i style={{background:missing}}/>无有效像元</span></div>
    </>}
    <p className="eco-note">子流域均值 · {caption} · 按像元面积加权</p>
    <label>核查范围 <select aria-label="双图核查范围" value={selected} onChange={event=>setSelected(event.target.value)}>
      {!basin && <option value="basin">全流域</option>}{features.map(row=><option key={row.properties.HYBAS_ID} value={'subbasin:'+row.properties.HYBAS_ID}>子流域 {row.properties.HYBAS_ID}</option>)}
    </select></label>
    <dl className="eco-metrics">{(['start','end'] as const).map(period=>{
      const item=scope[period],rate=scope.areaKm2>0?item.coverageKm2/scope.areaKm2*100:0
      return <div key={period}><dt>{period==='start'?startYear:endYear} RSEI · {number(item.value,6)}</dt><dd>{number(item.coverageKm2,1)} km² · {number(rate,2)}%</dd>
        <dd><meter min="0" max="100" value={Math.min(100,rate)} aria-label={(period==='start'?startYear:endYear)+' 年有效面积覆盖率'}/></dd></div>
    })}</dl>
    {mask==='pair' && <div className="rsei-support" aria-live="polite">
      <p>两期共同像元差值 {rseiDifference(scope.pairedDelta)} · {number(scope.start.validPixels,0)} 个像元</p>
      {check&&<p>限定 {check.years.join('、')} 年均有效的区域，差值 {rseiDifference(check.delta)} · {number(check.coverageKm2,2)} km² · {number(check.validPixels,0)} 个像元</p>}
      {check?.opposite&&<p className="rsei-caution">两种覆盖范围下变化方向相反。请复核缺测分布和传感器差异，暂不判断改善或退化。</p>}
    </div>}
    <button type="button" onClick={()=>void capture(true)}>保存双图成果</button>
    <button type="button" onClick={()=>void capture(false)}>导出双图证据 JSON</button>
    {saveResult?.key===evidenceKey && <p role="status">{saveResult.message}</p>}
  </section>
}
