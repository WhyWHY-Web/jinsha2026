import {useMemo} from 'react'
import type {Point,ResultCell,RunInfo,Terrain} from '../server/recovery-types'
import {useRecovery} from './recovery-data'

const assets=import.meta.glob<string>('./assets/recovery/contours-*.json',{eager:true,query:'?url',import:'default'})
type Source={dem:string;unit:number;center:Point;river:string;riverLabel?:Point;lines:{z:number;path:string;labels:Point[]}[]}

export function useContours(info:RunInfo){
  const {value}=useRecovery<Source>(assets['./assets/recovery/contours-'+info.spec.area+'.json']??null)
  return useMemo(()=>{
    if(!value||value.dem!==info.provenance.dem)return
    return {...value,river:value.river?new Path2D(value.river):undefined,
      lines:value.lines.map(line=>({...line,path:new Path2D(line.path)}))}
  },[value,info.provenance.dem])
}
type Contours=NonNullable<ReturnType<typeof useContours>>
type Pen=CanvasRenderingContext2D

function caption(ctx:Pen,text:string,x:number,y:number,ink:string){
  ctx.lineWidth=3
  ctx.strokeStyle='#102330e6'
  ctx.strokeText(text,x,y)
  ctx.fillStyle=ink
  ctx.fillText(text,x,y)
}

// Paths and label anchors share the DEM's north-west origin, in projected metres.
export function drawContours(ctx:Pen,map:Contours,[left,top]:Point,scale:number,w:number,h:number,centers:Point[],locator:boolean){
  const k=map.unit*scale
  const interval=scale>=.095?50:scale>=.047?100:200
  const index=interval===50?100:interval*2
  ctx.save()
  ctx.translate(left,top)
  ctx.scale(k,k)
  ctx.lineJoin='round'
  for(const line of map.lines){
    if(line.z%interval)continue
    const major=line.z%index===0
    ctx.lineWidth=(major?1.1:.75)/k
    ctx.strokeStyle=major?'#f4efc87d':'#e7f1df55'
    ctx.stroke(line.path)
  }
  ctx.restore()
  ctx.save()
  ctx.font='600 13px system-ui, sans-serif'
  ctx.lineJoin='round'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  const used:[number,number,number][]=[]
  for(const line of map.lines){
    if(line.z%index)continue
    for(const [u,v] of line.labels){
      const x=left+u*k,y=top+v*k
      if(x<35||x>w-76||y<38||y>h-54||x<176&&(y<78||locator&&y>h-215)||x<74&&y<119)continue
      if(used.some(([a,b,z])=>z===line.z?Math.hypot(x-a,y-b)<224:Math.abs(x-a)<142&&Math.abs(y-b)<84))continue
      if(centers.some(([a,b])=>Math.abs(a-x)<440*scale+25&&Math.abs(b-y)<250*scale+10))continue
      caption(ctx,line.z+' m',x,y,'#fff8dc')
      used.push([x,y,line.z])
    }
  }
  ctx.restore()
}

export function drawLocator(ctx:Pen,t:Terrain,image:HTMLCanvasElement,map:Contours,cell:ResultCell,bottom:number){
  const w=142,h=142
  const k=Math.min(w/(t.width*t.step),h/(t.height*t.step))
  const x=(w-t.width*t.step*k)/2,y=(h-t.height*t.step*k)/2
  const cx=x+map.center[0]*map.unit*k,cy=y+map.center[1]*map.unit*k
  const px=x+(cell.east-t.west)*k,py=y+(t.north-cell.north)*k
  ctx.save()
  ctx.translate(12,bottom-h)
  const border=new Path2D()
  border.roundRect(0,0,w,h,7)
  ctx.fillStyle='#0c1a29'
  ctx.fill(border)
  ctx.clip(border)
  ctx.drawImage(image,x,y,t.width*t.step*k,t.height*t.step*k)
  ctx.lineJoin='round'
  ctx.font='600 12px system-ui, sans-serif'
  if(map.river){
    ctx.save()
    ctx.translate(x,y)
    ctx.scale(map.unit*k,map.unit*k)
    ctx.strokeStyle='#78d3ff'
    ctx.lineWidth=2.4/(map.unit*k)
    ctx.stroke(map.river)
    ctx.restore()
    if(map.riverLabel){
      ctx.textAlign='center'
      caption(ctx,'金沙江',Math.min(w-25,Math.max(25,x+map.riverLabel[0]*map.unit*k)),
        Math.min(h-8,Math.max(16,y+map.riverLabel[1]*map.unit*k+15)),'#a7e5ff')
    }
  }
  ctx.beginPath()
  ctx.moveTo(cx,cy)
  ctx.lineTo(px,py)
  ctx.setLineDash([3,2])
  ctx.strokeStyle='#ffdf8a'
  ctx.lineWidth=1.5
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle='white'
  ctx.fillRect(cx-3,cy-3,6,6)
  ctx.textAlign=cx>w/2?'right':'left'
  caption(ctx,'样区中心',cx+(cx>w/2?-7:7),cy+4,'white')
  ctx.beginPath()
  ctx.arc(px,py,4.5,0,Math.PI*2)
  ctx.fillStyle='#ffd071'
  ctx.fill()
  ctx.strokeStyle='#0f2131'
  ctx.stroke()
  ctx.lineWidth=2
  ctx.strokeStyle='#c4dbed9e'
  ctx.stroke(border)
  ctx.restore()
}

export function relativePosition(site:RunInfo['provenance']['site'],cell:ResultCell){
  const east=(cell.lon-site.lon)*111320*Math.cos(site.lat*Math.PI/180)
  const north=(cell.lat-site.lat)*110900
  const distance=Math.hypot(east,north)
  const direction=['北','东北','东','东南','南','西南','西','西北'][(Math.round(Math.atan2(east,north)*4/Math.PI)+8)%8]
  return distance<50?'样区中心附近':'样区中心'+direction+'约 '+(distance<1000?Math.round(distance)+' m':(distance/1000).toFixed(1)+' km')
}
