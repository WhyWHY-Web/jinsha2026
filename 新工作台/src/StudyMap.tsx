import { useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent } from 'react'
import { Crosshair,Minus,Plus,Route } from 'lucide-react'
import type { FeatureCollection,LineString,MultiLineString,Polygon,MultiPolygon,Position } from 'geojson'
import type { MapConfig } from './data'
import type { StudyRow } from './rain-study'
import { gold,mint } from './study-charts'
import { change } from './StudyPanels'

// Longitude and Mercator northing in degrees, matching the offline regional raster.
const north=(lat:number)=>180/Math.PI*Math.asinh(Math.tan(lat*Math.PI/180))
type Bounds=[number,number,number,number]
type View={x:number;y:number;scale:number}
type Layers={basin:Path2D;river:Path2D;bounds:Bounds}
let cached:Layers|undefined

async function loadNetwork(signal:AbortSignal):Promise<Layers> {
  const get=async (path:string)=>{
    const response=await fetch('/api/layers/'+path,{signal})
    if(!response.ok)throw Error()
    return response.json()
  }
  const [areas,lines]:[FeatureCollection<Polygon|MultiPolygon>,FeatureCollection<LineString|MultiLineString>]=await Promise.all([get('basin'),get('river-network')])
  const basin=new Path2D(),river=new Path2D()
  let west=180,south=90,east=-180,top=-90
  function trace(path:Path2D,points:Position[]) {
    points.forEach(([lon,lat],index)=>{
      if(index)path.lineTo(lon,-north(lat))
      else path.moveTo(lon,-north(lat))
      west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);top=Math.max(top,lat)
    })
  }
  for(const {geometry:g} of areas.features){
    for(const ring of g.type==='Polygon'?g.coordinates:g.coordinates.flat()){trace(basin,ring);basin.closePath()}
  }
  for(const {geometry:g,properties} of lines.features){
    if(properties?.role==='main')for(const coords of g.type==='LineString'?[g.coordinates]:g.coordinates)trace(river,coords)
  }
  return cached={basin,river,bounds:[west,south,east,top]}
}

function fit([w,s,e,n]:Bounds,width:number,height:number):View {
  const y=(north(n)+north(s))/2
  return {x:(w+e)/2,y,scale:Math.min(width/Math.max(1.8,e-w),height/Math.max(1.8,north(n)-north(s)))}
}

export default function StudyMap({config,rows,candidates,selected,pick,expanded,low}:{
  expanded:boolean;low:boolean;config:MapConfig;rows:StudyRow[];candidates:StudyRow[];selected?:string;pick:(name:string)=>void
}) {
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
  const frame=(bounds:Bounds)=>fit(bounds,Math.max(1,w-112*unit),Math.max(1,h-164*unit))
  const minScale=layers?frame(layers.bounds).scale:1
  const view=camera==='basin' && layers?frame(layers.bounds):camera && camera!=='basin'?camera:frame(stationBounds)
  const inspected=rows.find(row=>row.station.id===(hover ?? (expanded?selected:undefined)))
  const {x,y,scale}=view
  const px=(lon:number)=>w/2+(lon-x)*scale
  const py=(lat:number)=>h/2+(y-north(lat))*scale
  const points=rows.map(row=>({station:row.station,flag:candidates.includes(row),active:row.station.id===selected,
    left:px(row.station.lon),top:py(row.station.lat)})).sort((a,b)=>Number(a.active)-Number(b.active)||Number(a.flag)-Number(b.flag))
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
    ctx.fillStyle='rgba(58,155,110,.31)'
    ctx.fill(layers.basin,'evenodd')
    ctx.strokeStyle='rgba(32,104,80,.6)';ctx.lineWidth=unit/scale
    ctx.stroke(layers.basin)
    ctx.strokeStyle='#edfaff';ctx.lineWidth=3.9*unit/scale;ctx.stroke(layers.river)
    ctx.strokeStyle='#2586be';ctx.lineWidth=2.3*unit/scale;ctx.stroke(layers.river)
    ctx.restore()
    const labels:{l:number;r:number;t:number;b:number}[]=[]
    for(const p of points){
      const {left,top,active,flag}=p
      const radius=(active?8:flag?6.7:5.4)*unit
      ctx.save();ctx.translate(left,top)
      if(active){
        ctx.strokeStyle='#154e43';ctx.lineWidth=1.5*unit
        ctx.beginPath();ctx.arc(0,0,radius+5*unit,0,2*Math.PI);ctx.stroke()
      }
      ctx.beginPath()
      if(flag){ctx.rotate(Math.PI/4);ctx.rect(-radius*.8,-radius*.8,1.6*radius,1.6*radius)}
      else ctx.arc(0,0,radius,0,2*Math.PI)
      ctx.fillStyle=flag?gold:mint;ctx.strokeStyle='white';ctx.lineWidth=2*unit
      ctx.shadowBlur=4;ctx.shadowColor='#173c3866';ctx.fill();ctx.shadowBlur=0;ctx.stroke();ctx.restore()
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
          ctx.fillStyle='#123f38';ctx.beginPath();ctx.roundRect(l,t,width,height,5*unit);ctx.fill()
        }
        ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round'
        if(!highlight){ctx.lineWidth=3*unit;ctx.strokeStyle='#ffffffdf';ctx.strokeText(label,l+width/2,t+height/2)}
        ctx.fillStyle=highlight?'#fff':'#183c37';ctx.fillText(label,l+width/2,t+height/2)
        labels.push({l:l-2,r:r+2,t:t-2,b:b+2})
        break
      }
    }
  },[layers,w,h,x,y,scale,hover,rows,candidates,selected])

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
