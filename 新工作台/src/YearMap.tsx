import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {Crosshair,LocateFixed,Minus,Plus,Route} from 'lucide-react'
import type {MapConfig} from './data'
import type {YearMetric} from '../server/year-types.ts'
import {cached,fit,loadNetwork,north,type View,type Bounds,type Layers} from './study-network'
import {drawAnchors,stationSymbols} from './station-symbols'
import {annualLabels,metricAlert,reading,scaleFor,type Mode,type YearRow} from './year-series'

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
      <span>{meta.short}{meta.unit?' · '+meta.unit:''}　{changed?'− 降低　+ 升高':'由浅至深'}　× 缺测</span>
    </div>
    <p className="yr-support">{basinSample}/{basinTotal} 子流域有站 · 有值 {pair&&supported(comparison).size+' → '}{supported(rows).size} / {basinTotal}。
      {pair?'两期同色阶。':'深色区无有效站。'}{rows.some(row=>metricAlert(row,metric))&&'三角标示本指标突变。'}站点值不代表区域。</p>
  </section>
}

function MapPanel({rows,active,map,metric,mode,year,before,pick,hover,highlight,camera,set,layers,reference=false,showTools=true,wide}:Props&{
  camera:Camera;set:(v:Camera)=>void;layers?:Layers;reference?:boolean;showTools?:boolean
}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [size,resize]=useState({w:1,h:1})
  const [missingRelief,setMissing]=useState(false)
  const drag=useRef<{x:number;y:number;start:View;moving:boolean}|null>(null)
  const {w,h}=size
  const domain=useMemo(()=>{
    const xs=rows.map(s=>s.lon),ys=rows.map(s=>s.lat)
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)] as Bounds
  },[rows])
  const frame=(bounds:Bounds)=>fit(bounds,Math.max(1,w-(w<500?76:180)),Math.max(1,h-(w<500?112:70)))
  const basin=frame(layers?.bounds??domain),stations=frame(domain)
  const view=camera==='basin'?basin:camera??stations
  const {x,y,scale}=view
  const px=(lon:number)=>w/2+(lon-x)*scale,py=(lat:number)=>h/2+(y-north(lat))*scale
  const selected=rows.find(s=>s.id===active)!
  const colorScale=scaleFor(metric,mode)
  const meta=annualLabels[metric],changed=mode!=='level'&&mode!=='pair'
  const markers=stationSymbols(rows.map(row=>({row,left:px(row.lon),top:py(row.lat)})),w<480?19:22)
    .map(p=>({...p,cx:p.left,cy:p.top,chosen:p.row.id===active,lit:p.row.id===highlight}))
  const support=supported(rows)
  const center=markers.find(p=>p.chosen)!
  const zoom=(n:number)=>set(zoomFor(view,n,basin.scale,stations.scale*10))
  const focus=()=>set({x:selected.lon,y:north(selected.lat),scale:Math.max(stations.scale*2.2,scale)})
  const ruler=distance(scale,Math.atan(Math.sinh(y*Math.PI/180))*180/Math.PI)
  const relief=map?.context
  const bounds=relief?.bounds
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:{width:w,height:h}}])=>{if(w&&h)resize({w,h})})
    observer.observe(ref.current!)
    return ()=>observer.disconnect()
  },[])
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
    if(layers){
      const stroke=(path:Path2D,color:string,weight:number)=>{
        ctx.lineWidth=weight/scale;ctx.strokeStyle=color;ctx.stroke(path)
      }
      ctx.fillStyle='rgba(32,103,129,.25)'
      ctx.fill(layers.basin,'evenodd')
      for(const [id,area] of layers.areas){
        if(!support.has(id)){
          ctx.fillStyle='rgba(3,14,29,.44)'
          ctx.fill(area,'evenodd')
        }
        stroke(area,'rgba(131,195,216,.65)',.8)
      }
      for(const id of selected.basins){
        const area=layers.areas.get(id)
        if(area)stroke(area,'#fbc376',1.5)
      }
      stroke(layers.streams,'rgba(115,205,234,.57)',.85)
      ctx.shadowBlur=7;ctx.shadowColor='#29cfd9'
      stroke(layers.river,'#72ede4',2)
    }
    ctx.restore()
    drawAnchors(ctx,markers,7)
    const blocked:Rect[]=[
      {x:0,y:0,w:w<500?98:157,h:w<500?60:94},{x:w-54,y:0,w:54,h:265},
      {x:0,y:h-42,w:112,h:42},{x:w-215,y:h-30,w:215,h:30},
      ...markers.map(p=>({x:p.cx-11,y:p.cy-11,w:22,h:22}))
    ]
    const priority=(p:typeof markers[number])=>p.chosen?2:1
    const order=[...markers].sort((a,b)=>priority(b)-priority(a))
    const labels:{text:string;rect:Rect;point:typeof markers[number];font:string}[]=[]
    for(const p of order){
      if(p.cx<0||p.cy<0||p.cx>w||p.cy>h)continue
      const current=p.chosen
      const text=p.row.name+(current&&w>=390?'  '+reading(metric,p.row.value,changed):'')
      ctx.font=(current?'600 14':w<500?'500 12':'500 13')+'px "Segoe UI","Microsoft YaHei",sans-serif'
      const lw=ctx.measureText(text).width+(current?22:10),lh=current?28:21
      const gap=current?18:12
      const possible=[[gap,-lh/2],[-gap-lw,-lh/2],[-lw/2,-gap-lh],[-lw/2,gap]]
      for(const dy of [22,-22,44,-44,66,-66,88,-88]){
        possible.push([gap+6,dy-lh/2],[-lw-gap-6,dy-lh/2])
      }
      if(w>=390)for(const offset of [48,78,108])for(const dy of [0,25,-25,50,-50]){
        possible.push([offset,dy-lh/2],[-lw-offset,dy-lh/2])
      }
      const rect=possible.map(([dx,dy])=>({x:p.cx+dx,y:p.cy+dy,w:lw,h:lh}))
        .find(b=>b.x>3&&b.y>3&&b.x+b.w<w-3&&b.y+b.h<h-3&&!blocked.some(o=>touches(o,b)))
      if(!rect)continue
      const {x:lx,y:ly,w:rw,h:rh}=rect
      blocked.push({x:lx-2,y:ly-2,w:rw+4,h:rh+4})
      if(Math.abs(ly+rh/2-p.cy)>14||Math.abs(lx+rw/2-p.cx)>rw/2+15||current){
        ctx.beginPath();ctx.moveTo(p.cx,p.cy)
        ctx.lineTo(Math.max(lx,Math.min(lx+rw,p.cx)),Math.max(ly,Math.min(ly+rh,p.cy)))
        ctx.strokeStyle=current?'#ffc878':'#afd6e4';ctx.lineWidth=1;ctx.stroke()
      }
      labels.push({rect,text,point:p,font:ctx.font})
    }
    ctx.textAlign='center';ctx.textBaseline='middle'
    for(const {rect:{x,y,w,h},point,text,font} of labels){
      const current=point.lit||point.chosen
      ctx.font=font
      ctx.fillStyle=point.chosen?'#ffd28b':point.lit?'#86e9eb':'rgba(6,21,36,.84)'
      ctx.beginPath();ctx.roundRect(x,y,w,h,4);ctx.fill()
      ctx.fillStyle=current?'#142539':'#edf6ff';ctx.fillText(text,x+w/2,y+h/2)
    }
    for(const {row,cx,cy,chosen,lit} of order.reverse()){
      const value=row.value,fill=colorScale.color(value)
      ctx.save();ctx.translate(cx,cy)
      const r=chosen||lit?9:7.5
      if(chosen||lit){
        ctx.lineWidth=2;ctx.strokeStyle=chosen?'#ffd286':'#86e9eb'
        ctx.beginPath();ctx.arc(0,0,r+5,0,Math.PI*2);ctx.stroke()
      }
      ctx.shadowColor=fill;ctx.shadowBlur=chosen?13:5
      ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill()
      ctx.shadowBlur=0;ctx.strokeStyle='#0a1d31';ctx.lineWidth=1.5;ctx.stroke()
      ctx.fillStyle='#08182d';ctx.font='bold 12px "Segoe UI",sans-serif'
      if(value===null)ctx.fillText('×',0,-.5)
      else if(changed)ctx.fillText(value===0?'=':value>0?'+':'−',0,-.5)
      if(metricAlert(row,metric)){
        ctx.beginPath();ctx.moveTo(0,-r-7);ctx.lineTo(-3.5,-r-2);ctx.lineTo(3.5,-r-2);ctx.closePath()
        ctx.fillStyle='#ffcf77';ctx.fill()
      }
      ctx.restore()
    }
    hitBoxes.current=labels.map(l=>({...l.rect,id:l.point.row.id}))
  },[rows,active,highlight,metric,mode,w,h,x,y,scale,layers])
  const hitBoxes=useRef<(Rect&{id:string})[]>([])
  function nearest(e:PointerEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top
    const label=hitBoxes.current.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h)
    if(label)return label.id
    return markers.map(p=>({id:p.row.id,d:Math.hypot(x-p.cx,y-p.cy)})).filter(p=>p.d<15).sort((a,b)=>a.d-b.d)[0]?.id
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
        ['放大地图',Plus,()=>zoom(1.5),scale>=stations.scale*10],['缩小地图',Minus,()=>zoom(1/1.5),scale<=basin.scale],
        ['定位当前站',LocateFixed,focus,false],['全部站点',Crosshair,()=>set(null),false],['查看全流域',Route,()=>set('basin'),false]
      ] as const).map(([label,Icon,action,disabled])=><button key={label} aria-label={label} title={label} disabled={disabled} onClick={action}><Icon/></button>)}</div>}
      <span className="yr-ruler" style={{width:ruler.width}}>{ruler.km} km</span>
      <span className="yr-credit">HydroSHEDS{bounds&&!missingRelief?' · Mapzen':''}</span>
    </div>
}
