import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {Crosshair,LocateFixed,Minus,Plus,Route,ZoomIn} from 'lucide-react'
import type {MapConfig} from './data'
import type {YearMetric} from '../server/year-types.ts'
import {cached,fit,loadNetwork,north,type View,type Bounds,type Layers} from './study-network'
import {drawAnchors,stationSymbols} from './station-symbols'
import {annualLabels,metricAlert,reading,scaleFor,type Mode,type YearRow} from './year-series'
import {useTheme} from './theme'

type Props={
  map?:MapConfig;year:number;before:number|null;rows:YearRow[];active:string;metric:YearMetric;mode:Mode
  basinCount:number;wide:boolean
  pick:(id:string)=>void;hover?:(id?:string)=>void;highlight?:string
}
type Rect={x:number;y:number;w:number;h:number}
const touches=(a:Rect,b:Rect)=>a.x<b.x+b.w&&a.y<b.y+b.h&&a.x+a.w>b.x&&a.y+a.h>b.y
const zoomFor=(camera:View,factor:number,low:number,high:number)=>({...camera,scale:Math.max(low,Math.min(high,camera.scale*factor))})
const supported=(rows:YearRow[])=>new Set(rows.filter(r=>r.value!==null).flatMap(r=>r.basins))
const distance=(scale:number,lat:number)=>{
  const kmPerPx=111.32*Math.cos(lat*Math.PI/180)/scale
  const km=[1000,500,200,100,50,20,10,5,2,1].find(km=>km/kmPerPx<=94)??1
  return {km,width:km/kmPerPx}
}

function glyphInk(hex:string,dark:boolean){
  if(!/^#[0-9a-f]{6}$/i.test(hex))return dark?'#ecf4f2':'#172326'
  const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16)
  const luma=(0.299*r+0.587*g+0.114*b)/255
  return luma>0.58?'#0c1614':'#f7fbfa'
}

type Camera=View|'basin'|null
export default function YearMap(props:Props){
  const {mode,metric,rows,before}=props
  const [layers,setLayers]=useState(cached)
  const [failed,fail]=useState(false)
  const [camera,set]=useState<Camera>(null)
  const [compact,setCompact]=useState(()=>window.matchMedia('(max-width: 640px)').matches)
  const [prior,setPrior]=useState(false)
  useEffect(()=>{
    const query=window.matchMedia('(max-width: 640px)')
    const update=()=>setCompact(query.matches)
    query.addEventListener('change',update)
    return ()=>query.removeEventListener('change',update)
  },[])
  useEffect(()=>{
    if(failed||layers)return
    const stop=new AbortController()
    loadNetwork(AbortSignal.any([stop.signal,AbortSignal.timeout(40000)]))
      .then(l=>{if(!stop.signal.aborted)setLayers(l)}).catch(()=>{if(!stop.signal.aborted)fail(true)})
    return ()=>stop.abort()
  },[failed,layers])
  const pair=mode==='pair'&&before!==null
  const meta=annualLabels[metric],changed=mode!=='level'&&!pair
  const colorScale=scaleFor(metric,mode)
  const shared={...props,camera,set,layers}
  const comparison=pair?rows.map(row=>({...row,review:null,value:row.prior})):[]
  const basinTotal=props.basinCount
  const basinSample=new Set(rows.flatMap(row=>row.basins)).size
  return <section className="yr-map-block">
    {compact&&pair&&<div className="yr-swap" role="group" aria-label="同位置前后切换">
      <button aria-pressed={prior} onClick={()=>setPrior(true)}>对照年 {before}</button>
      <button aria-pressed={!prior} onClick={()=>setPrior(false)}>当前年 {props.year}</button>
    </div>}
    <div className="yr-views" data-pair={pair&&!compact}>
      {pair&&(!compact||prior)&&<MapPanel {...shared} year={before} rows={comparison} reference showTools={compact}/>}
      {(!pair||!compact||!prior)&&<MapPanel {...shared}/>}
      {failed?<button className="yr-retry" onClick={()=>fail(false)}>边界读取失败，重新加载</button>:
        !layers?<span className="yr-retry" role="status">正在读取河网与边界…</span>:null}
    </div>
    <div className="yr-key">
      <div aria-label="全期固定色阶，分界值归入右侧区间" role="img" className="yr-colors">
        {colorScale.colors.map((c,i)=><i key={c} style={{background:c}}>{i>0&&<span>{colorScale.stops[i-1]}</span>}</i>)}
      </div>
      <span className="yr-support">{basinSample}/{basinTotal} 子流域有站 · </span><span>{meta.short}{meta.unit?' · '+meta.unit:''} · {changed?'− 降低　+ 升高':'由浅至深'} · × 缺测</span>
    </div>
  </section>
}

function MapPanel({rows,active,map,metric,mode,year,before,pick,hover,highlight,camera,set,layers,reference=false,showTools=true,wide}:Props&{
  camera:Camera;set:(v:Camera)=>void;layers?:Layers;reference?:boolean;showTools?:boolean
}){
  const theme=useTheme()
  const dark=theme==='dark'
  const ref=useRef<HTMLCanvasElement>(null)
  const [size,resize]=useState({w:1,h:1})
  const [missingRelief,setMissing]=useState(false)
  const drag=useRef<{x:number;y:number;start:View;moving:boolean}|null>(null)
  const {w,h}=size
  const domain=useMemo(()=>{
    const xs=rows.map(s=>s.lon),ys=rows.map(s=>s.lat)
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)] as Bounds
  },[rows])
  const frame=(bounds:Bounds)=>fit(bounds,Math.max(1,w-(w<500?28:40)),Math.max(1,h-(w<500?44:26)))
  const basin=frame(layers?.bounds??domain),stations=frame(domain)
  const view=camera==='basin'?basin:camera??stations
  const {x,y,scale}=view
  const px=(lon:number)=>w/2+(lon-x)*scale,py=(lat:number)=>h/2+(y-north(lat))*scale
  const selected=rows.find(s=>s.id===active)!
  const colorScale=scaleFor(metric,mode)
  const meta=annualLabels[metric],changed=mode!=='level'&&mode!=='pair'
  const markers=stationSymbols(rows.map(row=>({row,left:px(row.lon),top:py(row.lat)})),w<480?26:38)
    .map(p=>({...p,cx:p.left,cy:p.top,chosen:p.row.id===active,lit:p.row.id===highlight}))
  const support=supported(rows)
  const center=markers.find(p=>p.chosen)!
  const minScale=basin.scale,maxScale=stations.scale*10
  const zoom=(n:number)=>set(zoomFor(view,n,minScale,maxScale))
  const focus=()=>set({x:selected.lon,y:north(selected.lat),scale:Math.max(stations.scale*2.2,scale)})
  const focusCluster=()=>set({x:101.85,y:north(27.05),scale:Math.min(maxScale,Math.max(stations.scale*2.05,scale))})
  const ruler=distance(scale,Math.atan(Math.sinh(y*Math.PI/180))*180/Math.PI)
  const relief=map?.context
  const bounds=relief?.bounds
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:{width:w,height:h}}])=>{if(w&&h)resize({w,h})})
    observer.observe(ref.current!)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    const el=ref.current
    if(!el)return
    const wheel=(e:WheelEvent)=>{
      e.preventDefault()
      const factor=e.deltaY>0?0.84:1.19
      const next=Math.max(minScale,Math.min(maxScale,scale*factor))
      if(next===scale)return
      const dx=e.offsetX-w/2,dy=e.offsetY-h/2
      const shift=1/scale-1/next
      set({x:x+dx*shift,y:y-dy*shift,scale:next})
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[x,y,scale,w,h,minScale,maxScale,set])
  useEffect(()=>{
    if(camera&&camera!=='basin'&&(center.cx<22||center.cx>w-48||center.cy<28||center.cy>h-24))
      set({x:selected.lon,y:north(selected.lat),scale})
  },[active])
  useLayoutEffect(()=>{
    const canvas=ref.current!,ctx=canvas.getContext('2d')
    if(!ctx)return
    const dpr=Math.min(2,window.devicePixelRatio||1)
    const width=Math.round(w*dpr),height=Math.round(h*dpr)
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.clearRect(0,0,w,h)
    ctx.save()
    ctx.translate(w/2-x*scale,h/2+y*scale)
    ctx.scale(scale,scale)
    ctx.lineCap='round';ctx.lineJoin='round'
    const basinFill=dark?'rgba(46,196,151,.10)':'rgba(20,108,86,.07)'
    const unsupportedFill=dark?'rgba(110,136,142,.15)':'rgba(180,192,188,.32)'
    const areaStroke=dark?'rgba(146,186,186,.26)':'rgba(90,115,112,.38)'
    const selectedBasinColor=dark?'#e8b349':'#b86a14'
    const streamColor=dark?'rgba(70,188,224,.36)':'rgba(37,127,161,.40)'
    const riverColor=dark?'#46bce0':'#257fa1'
    if(layers){
      const stroke=(path:Path2D,color:string,weight:number)=>{
        ctx.lineWidth=weight/scale;ctx.strokeStyle=color;ctx.stroke(path)
      }
      ctx.save()
      ctx.shadowColor=dark?'rgba(46,196,151,0.16)':'rgba(20,108,86,0.09)'
      ctx.shadowBlur=14
      ctx.fillStyle=basinFill
      ctx.fill(layers.basin,'evenodd')
      ctx.restore()
      for(const [id,area] of layers.areas){
        if(!support.has(id)){
          ctx.fillStyle=unsupportedFill
          ctx.fill(area,'evenodd')
        }
        stroke(area,areaStroke,.8)
      }
      for(const id of selected.basins){
        const area=layers.areas.get(id)
        if(area)stroke(area,selectedBasinColor,1.75)
      }
      stroke(layers.streams,streamColor,.9)
      stroke(layers.river,dark?'rgba(70,188,224,0.20)':'rgba(37,127,161,0.16)',5.5)
      stroke(layers.river,riverColor,2.3)
    }
    ctx.restore()
    drawAnchors(ctx,markers,7.5,{
      stroke:dark?'rgba(166,198,196,.72)':'#6c8280',
      dot:dark?'#9ed6cc':'#172326'
    })
    const blocked:Rect[]=[
      {x:0,y:0,w:w<500?112:182,h:w<500?68:78},{x:w-56,y:0,w:56,h:265},
      {x:0,y:h-42,w:116,h:42},{x:w-215,y:h-34,w:215,h:34},
      ...markers.map(p=>({x:p.cx-14,y:p.cy-14,w:28,h:28}))
    ]
    const priority=(p:typeof markers[number])=>p.chosen?3:p.lit?2:1
    const order=[...markers].sort((a,b)=>priority(b)-priority(a))
    const labels:{text:string;rect:Rect;point:typeof markers[number];font:string}[]=[]
    for(const p of order){
      if(p.cx<0||p.cy<0||p.cx>w||p.cy>h)continue
      const current=p.chosen||p.lit
      const text=p.row.name+(p.chosen&&w>=390?'  '+reading(metric,p.row.value,changed):'')
      ctx.font=(p.chosen?'700 14':p.lit?'600 13.5':w<500?'500 12':'500 13')+'px "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif'
      const lw=ctx.measureText(text).width+(current?22:10),lh=current?28:20
      const gap=current?22:15
      const possible:[number,number][]=[
        [gap,-lh/2],[-gap-lw,-lh/2],[-lw/2,-gap-lh],[-lw/2,gap],
        [gap,-lh-8],[-gap-lw,-lh-8],[gap,8],[-gap-lw,8]
      ]
      for(const dy of [24,-24,48,-48,72,-72,96,-96]){
        possible.push([gap+6,dy-lh/2],[-lw-gap-6,dy-lh/2])
      }
      if(w>=390)for(const offset of [48,78,108])for(const dy of [0,26,-26,52,-52]){
        possible.push([offset,dy-lh/2],[-lw-offset,dy-lh/2])
      }
      const rect=possible.map(([dx,dy])=>({x:p.cx+dx,y:p.cy+dy,w:lw,h:lh}))
        .find(b=>b.x>3&&b.y>3&&b.x+b.w<w-3&&b.y+b.h<h-3&&!blocked.some(o=>touches(o,b)))
      if(!rect)continue
      const {x:lx,y:ly,w:rw,h:rh}=rect
      blocked.push({x:lx-2,y:ly-2,w:rw+4,h:rh+4})
      if(Math.abs(ly+rh/2-p.cy)>15||Math.abs(lx+rw/2-p.cx)>rw/2+16||current){
        ctx.beginPath();ctx.moveTo(p.cx,p.cy)
        ctx.lineTo(Math.max(lx,Math.min(lx+rw,p.cx)),Math.max(ly,Math.min(ly+rh,p.cy)))
        ctx.strokeStyle=p.chosen?selectedBasinColor:p.lit?(dark?'#32c79a':'#186a58'):(dark?'rgba(158,196,192,.48)':'rgba(108,130,128,.55)')
        ctx.lineWidth=p.chosen?1.5:0.9;ctx.stroke()
      }
      labels.push({rect,text,point:p,font:ctx.font})
    }
    ctx.textAlign='center';ctx.textBaseline='middle'
    for(const {rect:{x,y,w,h},point,text,font} of labels){
      ctx.font=font
      if(point.chosen||point.lit){
        ctx.fillStyle=point.chosen?(dark?'#292112':'#fef3dc'):(dark?'#14352d':'#e7f3ef')
        ctx.beginPath();ctx.roundRect(x,y,w,h,6);ctx.fill()
        ctx.strokeStyle=point.chosen?selectedBasinColor:(dark?'#32c79a':'#186a58')
        ctx.lineWidth=point.chosen?1.5:1.2;ctx.stroke()
        ctx.fillStyle=point.chosen?(dark?'#ffe8b6':'#5e3107'):(dark?'#d7f7ed':'#135547')
        ctx.fillText(text,x+w/2,y+h/2)
      }else{
        ctx.lineJoin='round';ctx.lineWidth=4
        ctx.strokeStyle=dark?'rgba(9,17,23,0.92)':'rgba(255,255,255,0.94)'
        ctx.strokeText(text,x+w/2,y+h/2)
        ctx.fillStyle=dark?'#dfecea':'#172326'
        ctx.fillText(text,x+w/2,y+h/2)
      }
    }
    for(const {row,cx,cy,chosen,lit} of order.reverse()){
      const value=row.value,fill=colorScale.color(value)
      ctx.save();ctx.translate(cx,cy)
      const r=chosen||lit?13.5:(w<480?9.4:10.8)
      if(chosen||lit){
        ctx.lineWidth=2.6;ctx.strokeStyle=chosen?selectedBasinColor:(dark?'#32c79a':'#186a58')
        ctx.beginPath();ctx.arc(0,0,r+5.5,0,Math.PI*2);ctx.stroke()
      }
      ctx.save()
      ctx.shadowColor=dark?'rgba(0,0,0,0.42)':'rgba(16,26,30,0.18)'
      ctx.shadowBlur=6
      ctx.shadowOffsetY=2
      ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill()
      ctx.restore()
      ctx.strokeStyle=chosen?'#ffffff':(dark?'#080d12':'#ffffff');ctx.lineWidth=chosen?2.6:2;ctx.stroke()
      ctx.fillStyle=glyphInk(fill,dark);ctx.font='700 '+(chosen||lit?'15':'13.5')+'px "Segoe UI",sans-serif'
      if(value===null)ctx.fillText('×',0,-.5)
      else if(changed)ctx.fillText(value===0?'=':value>0?'+':'−',0,-.5)
      if(metricAlert(row,metric)){
        ctx.beginPath();ctx.moveTo(0,-r-8);ctx.lineTo(-4,-r-2);ctx.lineTo(4,-r-2);ctx.closePath()
        ctx.fillStyle=selectedBasinColor;ctx.fill()
      }
      ctx.restore()
    }
    hitBoxes.current=labels.map(l=>({...l.rect,id:l.point.row.id}))
  },[rows,active,highlight,metric,mode,w,h,x,y,scale,layers,theme])
  const hitBoxes=useRef<(Rect&{id:string})[]>([])
  function nearest(e:PointerEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top
    const label=hitBoxes.current.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h)
    if(label)return label.id
    return markers.map(p=>({id:p.row.id,d:Math.hypot(x-p.cx,y-p.cy)})).filter(p=>p.d<17).sort((a,b)=>a.d-b.d)[0]?.id
  }
  return <div className="yr-map" data-stations={rows.length} data-station-ids={rows.map(row=>row.id).join(',')} data-year={year}
    data-view={[x,y,scale].map(v=>v.toFixed(3)).join(',')}>
      {bounds&&relief&&!missingRelief&&<img alt="" draggable={false} src={relief.url} onError={()=>setMissing(true)}
        style={{left:px(bounds[0]),top:py(bounds[3]),width:(bounds[2]-bounds[0])*scale,height:py(bounds[1])-py(bounds[3])}}/>}
      <canvas ref={ref} role="img" aria-label={year+' 年'+meta.name+'站点地图，选中'+selected.name+'。可用站点表切换。'}
        style={{cursor:highlight?'pointer':'grab'}}
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,start:view,moving:false}}}
        onPointerMove={e=>{
          const d=drag.current
          if(!d){hover?.(nearest(e));return}
          if(e.pointerType==='touch'&&!wide)return
          const dx=e.clientX-d.x,dy=e.clientY-d.y
          if(!d.moving&&Math.hypot(dx,dy)<4)return
          d.moving=true;hover?.(undefined)
          set({x:d.start.x-dx/d.start.scale,y:d.start.y+dy/d.start.scale,scale:d.start.scale})
        }}
        onPointerUp={e=>{
          const target=nearest(e)
          if(drag.current&&!drag.current.moving&&target)pick(target)
          drag.current=null;hover?.(undefined)
        }}
        onPointerCancel={()=>{drag.current=null;hover?.(undefined)}} onPointerLeave={()=>hover?.(undefined)}/>
      <div className="yr-stamp"><strong key={year}>{year}</strong>
        <span>{mode==='pair'?(reference?'对照年':'当前年'):changed?before===null?'窗内无上年':'相对 '+before+' 年':'年度值'} · 北向上</span>
      </div>
      {showTools&&<div className="yr-map-tools">{([
        ['放大地图',Plus,()=>zoom(1.5),scale>=maxScale],['缩小地图',Minus,()=>zoom(1/1.5),scale<=minScale],
        ['聚焦中下游密集区',ZoomIn,focusCluster,false],['定位当前站',LocateFixed,focus,false],
        ['全部站点',Crosshair,()=>set(null),false],['查看全流域',Route,()=>set('basin'),false]
      ] as const).map(([label,Icon,action,disabled])=><button key={label} aria-label={label} title={label} disabled={disabled} onClick={action}><Icon/></button>)}</div>}
      <span className="yr-ruler" style={{width:ruler.width}}>{ruler.km} km</span>
      <span className="yr-credit">HydroSHEDS{bounds&&!missingRelief?' · Mapzen':''}</span>
    </div>
}
