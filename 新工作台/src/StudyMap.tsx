import { useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent } from 'react'
import { Crosshair,Minus,Plus,Route } from 'lucide-react'
import {cached,loadNetwork,fit,north,type Layers,type Bounds,type View} from './study-network'
import type { MapConfig } from './data'
import type { StudyRow } from './rain-study'
import { gold,mint } from './study-charts'
import { change } from './StudyPanels'
import {drawAnchors,stationSymbols} from './station-symbols'
import {useTheme} from './theme'
import {getChartPalette} from './chart-palette'


export default function StudyMap({config,rows,candidates,selected,pick,expanded,low}:{
  expanded:boolean;low:boolean;config:MapConfig;rows:StudyRow[];candidates:StudyRow[];selected?:string;pick:(name:string)=>void
}) {
  const theme=useTheme()
  const dark=theme==='dark'
  const palette=getChartPalette(theme)
  const canvas=useRef<HTMLCanvasElement>(null)
  const [layers,setLayers]=useState(cached)
  const [failed,setFailed]=useState(false)
  const [size,setSize]=useState({w:1,h:1})
  const [camera,setCamera]=useState<View|'basin'|null>(null)
  const [hover,setHover]=useState<string>()
  const drag=useRef<{x:number;y:number;view:View;moving:boolean}|null>(null)
  const {w,h}=size
  const unit=Math.max(.88,Math.min(w/700,h/580,1.75))
  const stationBounds=useMemo<Bounds>(()=>{
    const xs=rows.map(row=>row.station.lon),ys=rows.map(row=>row.station.lat)
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]
  },[rows])
  const frame=(bounds:Bounds)=>fit(bounds,Math.max(1,w-84*unit),Math.max(1,h-110*unit))
  const minScale=layers?frame(layers.bounds).scale:1
  const view=camera==='basin' && layers?frame(layers.bounds):camera && camera!=='basin'?camera:frame(stationBounds)
  const inspected=rows.find(row=>row.station.id===(hover ?? (expanded?selected:undefined)))
  const {x,y,scale}=view
  const px=(lon:number)=>w/2+(lon-x)*scale
  const py=(lat:number)=>h/2+(y-north(lat))*scale
  const points=stationSymbols(rows.map(row=>({station:row.station,flag:candidates.includes(row),active:row.station.id===selected,
    left:px(row.station.lon),top:py(row.station.lat)})),22*unit).sort((a,b)=>Number(a.active)-Number(b.active)||Number(a.flag)-Number(b.flag))
  useEffect(()=>{
    if(layers || failed)return
    const controller=new AbortController()
    loadNetwork(AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      .then(data=>{if(!controller.signal.aborted)setLayers(data)})
      .catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>controller.abort()
  },[layers,failed])
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:r}])=>{
      if(r.width && r.height)setSize({w:r.width,h:r.height})
    })
    observer.observe(canvas.current!)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    const pt=points.find(p=>p.active)
    if(camera && camera!=='basin' && pt && (pt.left<30 || pt.top<60 || pt.left>w-30 || pt.top>h-60))
      setCamera({x:pt.station.lon,y:north(pt.station.lat),scale})
  },[selected])

  useLayoutEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d')
    if(!ctx || !layers)return
    const ratio=Math.max(1,Math.min(window.devicePixelRatio || 1,2))
    el.width=Math.round(w*ratio);el.height=Math.round(h*ratio)
    ctx.scale(ratio,ratio)
    ctx.save()
    ctx.translate(w/2-x*scale,h/2+y*scale)
    ctx.scale(scale,scale)
    ctx.lineJoin='round';ctx.lineCap='round'
    ctx.fillStyle=dark?'rgba(42,140,128,.14)':'rgba(24,106,88,.08)'
    ctx.fill(layers.basin,'evenodd')
    ctx.strokeStyle=dark?'rgba(132,180,178,.32)':'rgba(90,115,112,.45)';ctx.lineWidth=unit/scale
    ctx.stroke(layers.basin)
    ctx.strokeStyle=dark?'#091117':'#ffffff';ctx.lineWidth=3.9*unit/scale;ctx.stroke(layers.river)
    ctx.strokeStyle=dark?'#38a8cf':'#2880a1';ctx.lineWidth=2.3*unit/scale;ctx.stroke(layers.river)
    ctx.restore()
    drawAnchors(ctx,points,5*unit,dark?{stroke:'rgba(166,198,196,.72)',dot:'#9ed6cc'}:undefined)
    const labels:{l:number;r:number;t:number;b:number}[]=[]
    for(const p of points){
      const {left,top,active,flag}=p
      const radius=(active?8.5:flag?7:5.8)*unit
      ctx.save();ctx.translate(left,top)
      if(active){
        ctx.strokeStyle=dark?'#f2b646':'#b86a14';ctx.lineWidth=1.8*unit
        ctx.beginPath();ctx.arc(0,0,radius+5*unit,0,2*Math.PI);ctx.stroke()
      }
      ctx.beginPath()
      if(flag){ctx.rotate(Math.PI/4);ctx.rect(-radius*.8,-radius*.8,1.6*radius,1.6*radius)}
      else ctx.arc(0,0,radius,0,2*Math.PI)
      ctx.fillStyle=flag?palette.gold:palette.accent;ctx.strokeStyle=active?'#ffffff':(dark?'#091117':'#ffffff');ctx.lineWidth=2*unit
      ctx.fill();ctx.stroke();ctx.restore()
    }
    // Place the current and hovered names first, then fit other labels clear of every marker.
    const priority=(p:typeof points[number])=>p.station.id===hover?3:p.active?2:p.flag?1:0
    for(const p of points.slice().sort((a,b)=>priority(b)-priority(a))){
      const highlight=priority(p)>1
      ctx.font=(highlight?'600 ':'500 ')+(highlight?14:12)*unit+'px "Microsoft YaHei", sans-serif'
      const label=p.station.name
      const width=ctx.measureText(label).width+(highlight?20:6)*unit,height=(highlight?29:19)*unit
      const gap=(highlight?17:9)*unit
      for(const [dx,dy] of [[gap,-height/2],[-gap-width,-height/2],[-width/2,-height-gap],[-width/2,gap]]){
        const l=p.left+dx,t=p.top+dy,r=l+width,b=t+height
        if(l<2 || r>w-2 || t<3 || b>h-4 || labels.some(a=>l<a.r && r>a.l && t<a.b && b>a.t))continue
        if(points.some(a=>a!==p && a.left>l-8*unit && a.left<r+8*unit && a.top>t-8*unit && a.top<b+8*unit))continue
        if(highlight){
          ctx.fillStyle=dark?'#292112':'#fef3dc';ctx.beginPath();ctx.roundRect(l,t,width,height,5*unit);ctx.fill()
          ctx.strokeStyle=dark?'#f2b646':'#b86a14';ctx.lineWidth=1;ctx.stroke()
        }
        ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round'
        if(!highlight){ctx.lineWidth=3*unit;ctx.strokeStyle=dark?'rgba(9,17,23,.92)':'rgba(255,255,255,.92)';ctx.strokeText(label,l+width/2,t+height/2)}
        ctx.fillStyle=highlight?(dark?'#ffe8b6':'#5e3107'):(dark?'#ecf4f2':'#172326');ctx.fillText(label,l+width/2,t+height/2)
        labels.push({l:l-2,r:r+2,t:t-2,b:b+2})
        break
      }
    }
  },[layers,w,h,x,y,scale,hover,rows,candidates,selected,theme])

  function zoom(factor:number,dx=0,dy=0){
    const next=Math.max(minScale,Math.min(1600*unit,scale*factor))
    const shift=1/scale-1/next
    setCamera({x:x+dx*shift,y:y-dy*shift,scale:next})
  }
  useEffect(()=>{
    const el=canvas.current!
    function wheel(event:WheelEvent){
      event.preventDefault()
      zoom(event.deltaY>0?.82:1.22,event.offsetX-w/2,event.offsetY-h/2)
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[w,h,x,y,scale,minScale])
  function nearest(event:PointerEvent<HTMLCanvasElement>){
    const {offsetX,offsetY}=event.nativeEvent
    const distance=(p:typeof points[number])=>Math.hypot(p.left-offsetX,p.top-offsetY)
    return points.filter(p=>distance(p)<14*unit).sort((a,b)=>distance(a)-distance(b))[0]?.station
  }
  const bounds=config.context?.bounds
  const source=config.context?.url
  return <>
    {source && bounds && <img className="js-relief" alt="" draggable={false} src={source}
      style={{left:px(bounds[0]),top:py(bounds[3]),width:(bounds[2]-bounds[0])*scale,height:py(bounds[1])-py(bounds[3])}}/>}
    <canvas ref={canvas} className="js-basin" role="img" aria-label={'金沙江流域，'+rows.length+' 个可比站，'+candidates.length+' 个候选站。可在核查排序表中切换站点。'}
      style={{cursor:hover?'pointer':'grab'}}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,view,moving:false}}}
      onPointerMove={e=>{
        const start=drag.current
        if(!start){setHover(nearest(e)?.id);return}
        const dx=e.clientX-start.x,dy=e.clientY-start.y
        if(!start.moving && Math.hypot(dx,dy)<4)return
        start.moving=true
        setHover(undefined);setCamera({x:start.view.x-dx/scale,y:start.view.y+dy/scale,scale})
      }}
      onPointerLeave={()=>setHover(undefined)} onPointerCancel={()=>{drag.current=null}}
      onPointerUp={e=>{
        const station=nearest(e)
        if(station && drag.current && !drag.current.moving)pick(station.name)
        drag.current=null
      }}/>
    {failed?<button className="js-map-retry" onClick={()=>setFailed(false)}>流域图读取失败，重新加载</button>:
      !layers?<p role="status">正在读取流域边界和河网…</p>:
      <div className="js-map-tools">
        <button title="放大" aria-label="放大地图" onClick={()=>zoom(1.5)}><Plus/></button>
        <button title="缩小" aria-label="缩小地图" disabled={scale<=minScale} onClick={()=>zoom(1/1.5)}><Minus/></button>
        <button title="定位可比站点" aria-label="定位可比站点" onClick={()=>setCamera(null)}><Crosshair/></button>
        <button title="查看全流域" aria-label="查看全流域" onClick={()=>setCamera('basin')}><Route/></button>
      </div>}
    {inspected && <div className="js-map-values">
      <strong>{inspected.station.name}</strong>
      <span>{low?'距前低':'ΔNDVI'} {change(low?inspected.gap:inspected.ndvi,4)}</span>
      <span>Δ降水 {change(inspected.rain,1)} mm</span>
    </div>}
    <small className="js-map-credit">HydroSHEDS · {source && 'Mapzen · '}研究站点</small>
  </>
}


// Recovery areas share the existing local basin and river projection. Markers
// identify an AOI center, never a station buffer or an independent field site.
export function RecoveryAreas({areas,current,pick}:{areas:{area:string;name:string;bounds:number[][];counts:{candidates:number}}[];current:string;pick:(id:string)=>void}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [size,setSize]=useState({width:0,height:0})
  const [layers,setLayers]=useState<Layers|undefined>(cached)
  const [error,setError]=useState(false)
  useEffect(()=>{
    if(layers)return
    const signal=new AbortController()
    loadNetwork(signal.signal).then(data=>{if(!signal.signal.aborted)setLayers(data)})
      .catch(()=>{if(!signal.signal.aborted)setError(true)})
    return ()=>signal.abort()
  },[layers])
  useLayoutEffect(()=>{
    const watch=new ResizeObserver(([entry])=>setSize(entry.contentRect))
    if(ref.current)watch.observe(ref.current)
    return ()=>watch.disconnect()
  },[])
  const {width:w,height:h}=size
  // Keep the real centres on the map. The labels occupy a separate column,
  // ordered by latitude so the tightly clustered valley sites stay distinct.
  const inset=w<400?94:120
  const layout=useMemo(()=>{
    if(!layers||w<inset+32||!h)return
    const camera=fit(layers.bounds,w-inset-30,h-38)
    const positions=areas.map(area=>{
      const [lon,lat]=area.bounds.slice(0,4).reduce(([x,y],[u,v])=>[x+u/4,y+v/4],[0,0])
      return {...area,x:(w-inset)/2+(lon-camera.x)*camera.scale,y:h/2+(camera.y-north(lat))*camera.scale}
    }).sort((a,b)=>a.y-b.y)
    return {camera,positions}
  },[layers,w,h,inset,areas])
  useLayoutEffect(()=>{
    const el=ref.current,ctx=el?.getContext('2d')
    if(!el||!ctx||!layers||!layout)return
    const {x,y,scale}=layout.camera,dpr=Math.min(2,devicePixelRatio)
    el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)
    ctx.scale(dpr,dpr);ctx.save();ctx.translate((w-inset)/2-x*scale,h/2+y*scale);ctx.scale(scale,scale)
    ctx.lineJoin='round';ctx.fillStyle='rgba(24,106,88,.12)';ctx.fill(layers.basin,'evenodd')
    ctx.strokeStyle='#7e9491';ctx.lineWidth=.9/scale;ctx.stroke(layers.basin)
    ctx.strokeStyle='#2880a1';ctx.lineWidth=1.8/scale;ctx.stroke(layers.river)
    ctx.restore()
    const markers=layout.positions.map((p,i)=>({...p,top:8+(i+.5)*(h-16)/areas.length,active:p.area===current}))
      .sort((a,b)=>Number(a.active)-Number(b.active))
    for(const p of markers){
      ctx.beginPath();ctx.moveTo(p.x,p.y)
      ctx.lineTo(w-inset-8,p.top);ctx.lineTo(w-inset+2,p.top)
      ctx.lineWidth=p.active?2:1;ctx.strokeStyle=p.active?'#186a58':'#8fa39f';ctx.stroke()
    }
    for(const p of markers){
      ctx.beginPath();ctx.arc(p.x,p.y,p.active?5.5:3.8,0,Math.PI*2)
      ctx.fillStyle=p.active?'#b86a14':'#186a58';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#ffffff';ctx.stroke()
    }
  },[layers,w,h,layout,current,inset,areas])
  return <div className="rg-area-map" style={{minHeight:areas.length*58+16}}><canvas ref={ref} aria-label="金沙江流域与样区位置" role="img"/>
    {error&&<p>流域概览暂不可用，请用样区选择框。</p>}
    {layout&&<div style={{width:inset-8}}>{layout.positions.map(area=>
      <button key={area.area} aria-pressed={area.area===current} onClick={()=>pick(area.area)} aria-label={area.name+'，'+area.counts.candidates+' 个候选林格'}>
        {area.name}<small>{area.counts.candidates} 格</small>
      </button>)}</div>}
  </div>
}
