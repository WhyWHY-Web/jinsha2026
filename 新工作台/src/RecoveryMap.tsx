import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {ChevronLeft,ChevronRight,Crosshair,Minus,Pause,Play,Plus,Scan,SquareDashedMousePointer,X} from 'lucide-react'
import type {Frame,Point,ResultCell,Terrain} from '../server/recovery-types.ts'
import type {StudyView} from './recovery-view.ts'
import {dateLabel,deltaLabel,display,layerLabel,phaseName,useRecovery,type Context} from './recovery-data.ts'
import {changeColors as ramp} from './chart-palette'
import {referenceLabel} from '../server/study-window.ts'

const breaks=[-.08,-.04,-.01,.01,.04,.08]
const progressColors=['#56dca8','#2aa688','#137269'],greens=['#eef0c8','#bccf93','#75ab87','#378470','#124e49']
const noDrop='#91a7bf',waiting='#9c7cdb',missing='#c9a6ed',competitor='#695d7c'
const segment=(n:number,limits:number[],colors:string[])=>colors[limits.filter(k=>n>=k).length]
const unit=(n:number)=>n>=1000?String(n/1000)+' km':n+' m'
const pairColor=(x:number)=>segment(x,[.2,.4,.6,.8],greens)
const validIn=(cell:ResultCell,i:number)=>cell.delta[i]!=null
type Layer=StudyView['layer']

function mark(c:ResultCell,layer:Layer,f:Frame,i:number,reference:boolean){
  if(layer==='altitude')return segment(c.z,[1500,2000,2500,3000],['#e6dfa6','#b8c891','#79aa86','#428573','#1c5156'])
  if(layer==='soil')return c.clay===null?null:segment(c.clay,[20,25,30,35],['#f3dfb8','#dcac72','#b67449','#8e4b2e','#5c351e'])
  if(layer==='quality')return ['#eceef0','#c8d0cc','#9ab5a8','#3b9484','#095e52'][c.validity[i]]
  if(layer==='progress'){
    if(c.status==='noDrop')return noDrop
    if(c.decline===null)return null
    const step=f.step??0
    if(c.confirm!==null&&c.confirm<=step)return c.confirm<=2?progressColors[0]:c.confirm<=4?progressColors[1]:progressColors[2]
    if(step>c.followed&&['cover','recurrent'].includes(c.status))return competitor
    return step&&!validIn(c,i)?null:waiting
  }
  if(!validIn(c,i))return null
  if(layer==='pair')return pairColor((reference?c.base:c.level)[i]!)
  return segment(c.delta[i]!,breaks,ramp)
}
function DeltaLegend(){
  return <div className="rg-ramp" role="img" aria-label="绿度相对同季参照的差值，低于 −0.08 为最深橙，−0.01 到 +0.01 近零，达到 +0.08 为最深青。分界点归入右侧区间。">
    {ramp.map((color,i)=><i key={color} style={{background:color}}>
      {i>0&&<span>{(breaks[i-1]>0?'+':'−')+Math.abs(breaks[i-1]).toFixed(2)}</span>}</i>)}
  </div>
}
function legend(layer:Layer):[string,string][] {
  switch(layer){
    case 'progress':return [[noDrop,'未检出下降'],[waiting,'未确认'],[progressColors[0],'2 期'],[progressColors[1],'3–4 期'],[progressColors[2],'5–8 期'],[competitor,'再旱 / 转类']]
    case 'altitude':return ['< 1500','1500–','2000–','2500–','≥ 3000 m'].map((label,i)=>[['#e6dfa6','#b8c891','#79aa86','#428573','#1c5156'][i],label])
    case 'soil':return ['< 20','20–','25–','30–','≥ 35%'].map((label,i)=>[['#f3dfb8','#dcac72','#b67449','#8e4b2e','#5c351e'][i],label])
    case 'pair':return ['< 0.2','0.2–','0.4–','0.6–','≥ 0.8'].map((label,i)=>[greens[i],label])
    case 'quality':return ['0 格','1 格','2 格','3 格','4 格'].map((label,i)=>[['#eceef0','#c8d0cc','#9ab5a8','#3b9484','#095e52'][i],label])
    case 'delta':return []
  }
}
function relief(t:Terrain){
  const img=document.createElement('canvas')
  img.width=t.width;img.height=t.height
  const ctx=img.getContext('2d')
  if(!ctx)return
  const pixels=ctx.createImageData(t.width,t.height),shade=atob(t.shade)
  for(let i=0;i<shade.length;i++){
    const v=shade.charCodeAt(i)
    // Fade the boundary of the DEM without extending it beyond its measured footprint.
    const x=i%t.width,y=Math.floor(i/t.width)
    const opacity=Math.min(1,Math.min(x,t.width-1-x,y,t.height-1-y)/34)
    const light=(v-152)*.49
    pixels.data.set([14+light*.62,37+light,50+light,opacity*255],i*4)
  }
  ctx.putImageData(pixels,0,0)
  return img
}
function bounds(rows:ResultCell[]){
  const x=rows.flatMap(r=>r.xy.map(p=>p[0])),y=rows.flatMap(r=>r.xy.map(p=>p[1]))
  const minX=Math.min(...x),maxX=Math.max(...x),minY=Math.min(...y),maxY=Math.max(...y)
  return {x:(minX+maxX)/2,y:(minY+maxY)/2,w:Math.max(maxX-minX,1000),h:Math.max(maxY-minY,1000)}
}
type BaseMap={terrain:Terrain;image:HTMLCanvasElement|undefined}
type GridProps={cx:Context;base?:BaseMap;boxing:boolean;boxed:()=>void;reference?:boolean}
const limit=(n:number,max:number)=>Math.max(-max,Math.min(max,n))
type Move={origin:Point;start:Point;end:Point;boxing:boolean}
function Grid({cx,base,boxing,boxed,reference=false}:GridProps){
  const {info,view,change,frame,rows,visible,selected,choose}=cx
  const canvas=useRef<HTMLCanvasElement>(null)
  const [hover,setHover]=useState<string>()
  const [move,setMove]=useState<Move>()
  const [failed,setFailed]=useState(false)
  const [size,setSize]=useState({w:0,h:0})
  const box=useMemo(()=>bounds(rows),[rows])
  const enabled=useMemo(()=>new Set(visible.map(c=>c.id)),[visible])
  const {w,h}=size,zoom=view.zoom??1
  const scale=Math.max(.0001,Math.min((w-(w<510?78:72))/box.w,(h-52)/box.h)*zoom)
  const cx0=w/2+(view.panX??0)*w,cy0=h/2+(view.panY??0)*h
  const project=([east,north]:Point):Point=>[cx0+(east-box.x)*scale,cy0-(north-box.y)*scale]
  const center=(c:ResultCell)=>project([c.east,c.north])
  const paths=useRef<{c:ResultCell;path:Path2D}[]>([])
  const active=visible.find(c=>c.id===hover)??selected
  const [ax,ay]=active?center(active):[-1,-1]
  const ruler=[2000,1000,500,200,100,50].find(d=>d*scale<=w*.19)??50
  const f=info.frames[frame]
  useLayoutEffect(()=>{
    if(!canvas.current)return
    const watch=new ResizeObserver(([entry])=>setSize({w:entry.contentRect.width,h:entry.contentRect.height}))
    watch.observe(canvas.current)
    return ()=>watch.disconnect()
  },[])
  useLayoutEffect(()=>{
    const el=canvas.current
    if(!el||!w||!h)return
    const ctx=el.getContext('2d')
    if(!ctx){setFailed(true);return}
    const ratio=Math.min(2,window.devicePixelRatio||1)
    if(el.width!==Math.round(w*ratio))el.width=Math.round(w*ratio)
    if(el.height!==Math.round(h*ratio))el.height=Math.round(h*ratio)
    ctx.setTransform(ratio,0,0,ratio,0,0)
    ctx.fillStyle='#0b1a2a'
    ctx.fillRect(0,0,w,h)
    if(base?.image){
      const t=base.terrain
      ctx.drawImage(base.image,...project([t.west,t.north]),t.width*t.step*scale,t.height*t.step*scale)
    }
    const hatch=document.createElement('canvas')
    hatch.width=hatch.height=7
    const g=hatch.getContext('2d')!
    g.fillStyle='#302a46';g.fillRect(0,0,7,7);g.strokeStyle=missing;g.lineWidth=1.5
    for(const t of [0,7]){g.moveTo(t-1,8);g.lineTo(t+7,0)}
    g.stroke()
    const pattern=ctx.createPattern(hatch,'repeat')??missing
    paths.current=rows.map(c=>{
      const path=new Path2D()
      c.xy.forEach((p,i)=>i?path.lineTo(...project(p)):path.moveTo(...project(p)))
      path.closePath()
      if(enabled.has(c.id)){
        ctx.fillStyle=mark(c,view.layer,f,frame,reference)??pattern
        ctx.fill(path)
        ctx.lineWidth=.9;ctx.strokeStyle='#13263a'
      }else{
        ctx.fillStyle='rgba(7,19,32,.32)'
        ctx.fill(path)
        ctx.lineWidth=.6;ctx.strokeStyle='rgba(151,183,208,.32)'
      }
      ctx.stroke(path)
      return {c,path}
    })
    ctx.lineJoin='round'
    for(const {c,path} of paths.current){
      if(!enabled.has(c.id)||c.id!==selected?.id&&c.id!==hover)continue
      ctx.strokeStyle='#112c28';ctx.lineWidth=4.8;ctx.stroke(path)
      ctx.strokeStyle=c.id===selected?.id?'white':'#95fce1';ctx.lineWidth=2.2;ctx.stroke(path)
      const [x,y]=center(c)
      ctx.beginPath();ctx.arc(x,y,3.6,0,2*Math.PI);ctx.fillStyle='#152f2b';ctx.fill()
      ctx.lineWidth=1.4;ctx.strokeStyle='white';ctx.stroke()
    }
    if(move?.boxing){
      ctx.lineWidth=1.6;ctx.strokeStyle='#65eddb';ctx.fillStyle='#65eddb24'
      const area=[...move.start,move.end[0]-move.start[0],move.end[1]-move.start[1]] as const
      ctx.fillRect(...area);ctx.setLineDash([5,3]);ctx.strokeRect(...area);ctx.setLineDash([])
    }
  },[w,h,view.layer,frame,rows,enabled,hover,selected?.id,move,base,reference,scale,cx0,cy0])
  const local=(e:PointerEvent<HTMLCanvasElement>):Point=>{
    const r=e.currentTarget.getBoundingClientRect()
    return [e.clientX-r.left,e.clientY-r.top]
  }
  const hit=(pt:Point)=>{
    const ctx=canvas.current?.getContext('2d')
    if(!ctx)return
    ctx.save();ctx.resetTransform()
    const c=paths.current.find(({c,path})=>enabled.has(c.id)&&ctx.isPointInPath(path,...pt))?.c
    ctx.restore()
    return c
  }
  const pick=(e:PointerEvent<HTMLCanvasElement>)=>{
    const p=local(e)
    if(!move){setHover(hit(p)?.id);return}
    if(!move.boxing&&zoom>1){
      const dx=move.origin[0]+(p[0]-move.start[0])/w,dy=move.origin[1]+(p[1]-move.start[1])/h
      change({panX:+limit(dx,(zoom-1)/2).toFixed(4),panY:+limit(dy,(zoom-1)/2).toFixed(4)})
    }
    setMove({...move,end:p})
  }
  function finish(e:PointerEvent<HTMLCanvasElement>){
    if(!move)return
    setMove(undefined)
    const [x,y]=local(e),[a,b]=move.start
    if(Math.hypot(x-a,y-b)<5){
      const c=hit([x,y])
      if(c)choose(c.id,window.matchMedia('(max-width:959px)').matches)
    }else if(move.boxing){
      const inside=rows.filter(c=>{
        const [u,v]=center(c)
        return (u-x)*(u-a)<=0&&(v-y)*(v-b)<=0
      })
      // Snap selection to grid centers. Filtering remains exact on WGS84 coordinates on both hosts.
      const xx=inside.map(c=>c.lon),yy=inside.map(c=>c.lat)
      if(inside.length){
        const dx=.0000001
        change({cell:undefined,filter:{...view.filter,bbox:[
          +(Math.min(...xx)-dx).toFixed(7),+(Math.min(...yy)-dx).toFixed(7),
          +(Math.max(...xx)+dx).toFixed(7),+(Math.max(...yy)+dx).toFixed(7)]}},true)
      }else setHover('empty')
      boxed()
    }
  }
  const label=active&&(view.layer==='altitude'?display(active.z)+' m':view.layer==='soil'?active.clay==null?'未匹配':display(active.clay,1)+'%':
    view.layer==='quality'?active.validity[frame]+'/4':view.layer==='progress'?active.status==='noDrop'?'未检出下降':active.decline===null?'无法判定':
      active.confirm&&active.confirm<=(f.step??0)?'第 '+active.confirm+' 期':(f.step??0)>active.followed&&['cover','recurrent'].includes(active.status)?'再旱 / 转类':f.step&&!validIn(active,frame)?'缺测':'未确认':
    view.layer==='pair'?display((reference?active.base:active.level)[frame],3):deltaLabel(active.delta[frame],3))
  return <div className="rg-grid">
    <canvas ref={canvas} role="img" aria-label={info.name+'林格地图，北向。可在右侧林格选择框或下方明细表选择。'}
      style={{cursor:boxing?'crosshair':hover?'pointer':move?'grabbing':zoom>1?'grab':'default',touchAction:boxing||zoom>1?'none':'pan-y'}}
      onPointerDown={e=>{if(e.button!==0)return
        const p=local(e);setHover(undefined)
        e.currentTarget.setPointerCapture(e.pointerId)
        setMove({origin:[view.panX??0,view.panY??0],start:p,end:p,boxing})
      }} onPointerMove={pick} onPointerUp={finish} onPointerCancel={()=>setMove(undefined)} onPointerLeave={()=>setHover(undefined)}/>
    {!reference&&<div aria-hidden="true" className="rg-north">N<svg width="22" height="27" viewBox="0 0 22 27"><path fill="currentColor" d="M11 1 21 26 11 20 1 26Z"/><path fill="#13263a" d="M11 5 18 22 11 18Z"/></svg></div>}
    <span className="rg-ruler"><i style={{width:ruler*scale}}/>{unit(ruler)}</span>
    {hover==='empty'?<span className="rg-grid-warning">框内没有候选格</span>:
      active&&ax>0&&ax<w&&ay>0&&ay<h&&<span className="rg-callout" style={{left:Math.min(w-85,Math.max(85,ax)),top:ay<65?ay+14:ay-(hover?60:42)}}>
        <b>{active.id}</b> {label}
        {hover&&<><br/>{f.start} · {deltaLabel(active.delta[frame],5)} · {active.validity[frame]}/4</>}
      </span>}
    {view.layer==='pair'&&<strong className="rg-pair-title">{reference?referenceLabel+' 同期中位数':'本期 '+info.spec.index}</strong>}
    {failed&&<span className="rg-grid-warning">地图不可用，请使用下方明细表</span>}
  </div>
}

export function RecoveryMap({cx,playing,play}:{cx:Context;playing:boolean;play:(value:boolean)=>void}){
  const {info,view,change,frame,visible,totals}=cx
  const terrain=useRecovery<{version:string;terrain:Terrain}>('/api/recovery/terrain?area='+info.spec.area+'&version='+info.spec.version)
  const base=useMemo(()=>terrain.value?.version===info.spec.version?
    {terrain:terrain.value.terrain,image:relief(terrain.value.terrain)}:undefined,[terrain.value,info.spec.version])
  const [boxing,box]=useState(false)
  const boxButton=useRef<HTMLButtonElement>(null)
  const n=info.frames.length,f=info.frames[frame],layer=view.layer
  const ready=visible.filter(c=>validIn(c,frame)).length
  const last=n-1
  const setFrame=(i:number)=>{play(false);change({frame:i})}
  const next=useRef(()=>{})
  next.current=()=>{if(frame>=last||document.hidden||document.querySelector('dialog[open]'))play(false);else change({frame:frame+1})}
  useEffect(()=>{
    if(!playing)return
    const timer=window.setInterval(()=>next.current(),1200)
    return ()=>window.clearInterval(timer)
  },[playing])
  useEffect(()=>{play(false);box(false)},[info.runId,cx.selection,cx.selected?.id])
  useEffect(()=>{
    if(!boxing)return
    const cancel=(e:KeyboardEvent)=>{if(e.key==='Escape'){box(false);boxButton.current?.focus()}}
    window.addEventListener('keydown',cancel)
    return ()=>window.removeEventListener('keydown',cancel)
  },[boxing])
  function zoom(d:number){
    const z=Math.max(1,Math.min(6,(view.zoom??1)+d))
    change({zoom:z,panX:limit(view.panX??0,(z-1)/2),panY:limit(view.panY??0,(z-1)/2)})
  }
  const remaining=visible.filter(c=>c.confirm&&c.confirm<=(f.step??0)).length
  if(view.page==='meeting')return <section className="mt-map rg-surface" aria-label="林格空间证据">
    <header><h3>林格分布 <small>{visible.length} 格</small></h3>
      <button aria-pressed={layer==='progress'} onClick={()=>change({layer:'progress'})}>累计首达</button>
      <button aria-pressed={layer==='quality'} onClick={()=>change({layer:'quality'})}>本期有效性</button>
    </header>
    <div className="rg-canvas">
      <Grid cx={cx} base={base} boxing={false} boxed={()=>{}}/>
      <div className="rg-zoom">
        <button aria-label="放大" disabled={view.zoom===6} onClick={()=>zoom(1)}><Plus/></button>
        <button aria-label="缩小" disabled={(view.zoom??1)===1} onClick={()=>zoom(-1)}><Minus/></button>
        <button aria-label="重置视野" onClick={()=>change({zoom:undefined,panX:undefined,panY:undefined})}><Scan/></button>
      </div>
      <span className="rg-credit">Mapzen · USGS · MODIS</span>
    </div>
    <div className="rg-legend">
      {legend(layer).filter((_,i)=>layer==='quality'||i>0).map(([color,label])=><span key={label}><i style={{background:color}}/>{label}</span>)}
      {layer==='progress'&&<span><i className="rg-hatch"/>当期缺测且未确认</span>}
    </div>
    <footer>{dateLabel(f)} · 累计首达 {remaining} 格 · 当期偏差有效 {ready} 格</footer>
  </section>
  const metric=layer==='altitude'?'高程中位数 · m':layer==='soil'?'0–30 cm 黏粒比例':layer==='progress'?
    (totals.declined?remaining+' / '+totals.declined+' 下降格已确认':'无持续下降格'):layer==='quality'?'每格 4 个子格':
    info.spec.index+(layer==='pair'?' 共同有效 ':' 偏差有效 ')+ready+' / '+visible.length+' 格'
  return <section className="rg-map rg-surface" aria-label="林格空间证据">
    <header className="rg-map-head">
      <select className="rg-layer-select" aria-label="当前地图图层" value={layer} onChange={e=>{
        play(false);change({layer:e.target.value as Layer,frame:e.target.value==='progress'&&f.phase!=='after'?last:frame})
      }}>{(Object.keys(layerLabel) as Layer[]).map(k=><option key={k} value={k}>{layerLabel[k]}</option>)}</select>
      <div className="rg-toggle" role="group" aria-label="地图图层">{(Object.keys(layerLabel) as Layer[]).map(k=>
        <button key={k} aria-pressed={layer===k} onClick={()=>{
          play(false)
          change({layer:k,frame:k==='progress'&&f.phase!=='after'?last:frame})
        }}>{layerLabel[k]}</button>)}</div>
      <button ref={boxButton} className="rg-tool" aria-label="框选林格" aria-pressed={boxing} onClick={()=>box(!boxing)}>
        <SquareDashedMousePointer/>框选</button>
    </header>
    <div className={'rg-canvas'+(layer==='pair'?' rg-twin':'')}>
      {layer==='pair'&&<Grid cx={cx} base={base} boxing={boxing} boxed={()=>box(false)} reference/>}
      <Grid cx={cx} base={base} boxing={boxing} boxed={()=>box(false)}/>
      <div className="rg-zoom">
        <button title="放大" aria-label="放大" disabled={view.zoom===6} onClick={()=>zoom(1)}><Plus/></button>
        <button title="缩小" aria-label="缩小" disabled={(view.zoom??1)===1} onClick={()=>zoom(-1)}><Minus/></button>
        <button title="重置视野" aria-label="重置视野" onClick={()=>change({zoom:undefined,panX:undefined,panY:undefined})}><Scan/></button>
        {cx.selected&&<button title="定位选中格" aria-label="定位选中格" onClick={()=>{
          const b=bounds(cx.rows),s=cx.selected!
          const root=document.querySelector<HTMLElement>('.rg-grid')!
          const k=Math.min((root.clientWidth-(root.clientWidth<510?78:72))/b.w,(root.clientHeight-52)/b.h)*3
          change({zoom:3,panX:+limit((b.x-s.east)*k/root.clientWidth,1).toFixed(4),panY:+limit((s.north-b.y)*k/root.clientHeight,1).toFixed(4)})
        }}><Crosshair/></button>}
      </div>
      <span className="rg-credit">Mapzen · USGS · MODIS</span>
      {boxing?<button className="rg-float" onClick={()=>box(false)}>拖动矩形，按林格中心筛选 <X/></button>:
       view.filter.bbox?<button className="rg-float" onClick={()=>change({filter:{...view.filter,bbox:undefined}},true)}>清除框选 <X/></button>:null}
      {terrain.error&&<button className="rg-grid-warning" onClick={terrain.retry}>地形未载入，重试</button>}
    </div>
    <div className="rg-legend" aria-label="图例">
      {layer==='delta'&&<DeltaLegend/>}
      {legend(layer).map(([color,label])=><span key={label}><i style={{background:color}}/>{label}</span>)}
      {!['altitude','quality'].includes(layer)&&<span><i className="rg-hatch"/>缺测</span>}
    </div>
    <div className="rg-player">
      <div><strong>{dateLabel(f)}</strong><small>{phaseName[f.phase]}{f.step?' '+f.step+'/8':''} · {metric}</small></div>
      <div className="rg-playbar">
        <button disabled={!frame} title="上一期" aria-label="上一期" onClick={()=>setFrame(frame-1)}><ChevronLeft/></button>
        <button className="rg-primary" title={playing?'暂停':'播放'} aria-label={playing?'暂停':'播放'} onClick={()=>{
          if(!playing&&frame===last)change({frame:0})
          play(!playing)
        }}>{playing?<Pause/>:<Play/>}</button>
        <div className="rg-rail"><input aria-label="合成期" type="range" min={0} max={last} step={1} value={frame} aria-valuetext={dateLabel(f)} onChange={e=>setFrame(+e.target.value)}/>
          <div aria-hidden="true">{info.frames.map((p,i)=><i key={p.i} className={p.phase+(i===frame?' active':'')}/>)}</div>
        </div>
        <button disabled={frame===last} title="下一期" aria-label="下一期" onClick={()=>setFrame(frame+1)}><ChevronRight/></button>
      </div>
    </div>
  </section>
}
