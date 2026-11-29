import { addProtocol, removeProtocol } from 'maplibre-gl'
import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson'
import type { MapConfig } from './data'
import { cutElevation, mercator, modelBoundary, MODEL_BACKGROUND, tilePolygons } from './basin-model'

let sequence=0
export async function basinProtocol(config:MapConfig,signal:AbortSignal) {
  const response=await fetch(config.basinUrl,{signal})
  if(!response.ok)throw new Error('真实流域边界未能读取')
  const collection=await response.json() as FeatureCollection<Polygon|MultiPolygon>
  const {polygons,bounds}=modelBoundary(collection)
  const riverResponse=await fetch(config.riverUrl,{signal})
  if(!riverResponse.ok)throw new Error('真实河网未能读取')
  const riverCollection=await riverResponse.json() as FeatureCollection<LineString|MultiLineString>
  const lines=riverCollection.features.flatMap(feature=>(feature.geometry.type==='LineString'?[feature.geometry.coordinates]:feature.geometry.coordinates).map(line=>{
    const points=line.map(([lon,lat])=>mercator(lon,lat)),extent=[Infinity,Infinity,-Infinity,-Infinity]
    for(const [x,y] of points){extent[0]=Math.min(extent[0],x);extent[1]=Math.min(extent[1],y);extent[2]=Math.max(extent[2],x);extent[3]=Math.max(extent[3],y)}
    return {points,bounds:extent,main:feature.properties?.role==='main'}
  }))
  const scheme='jinsha-basin-'+(++sequence)
  const url=(kind:string)=>`${scheme}://${kind}/{z}/{x}/{y}`
  const tileUrl=(pattern:string,z:number,x:number,y:number)=>pattern.replace('{z}',String(z)).replace('{x}',String(x)).replace('{y}',String(y))
  addProtocol(scheme,async (request,controller)=>{
    const match=/^\w[\w-]*:\/\/(dem|local|imagery|base|rivers)\/(\d+)\/(\d+)\/(\d+)$/.exec(request.url)
    if(!match)throw new Error('无效的流域模型瓦片')
    const [,kind,zz,xx,yy]=match,z=Number(zz),x=Number(xx),y=Number(yy),scale=2**z
    const canvas=new OffscreenCanvas(256,256),ctx=canvas.getContext('2d',{willReadFrequently:true})!
    const mask=new OffscreenCanvas(256,256),clip=mask.getContext('2d',{willReadFrequently:true})!
    const parts=tilePolygons(polygons,z,x,y)
    for(const {rings} of parts) {
      clip.beginPath()
      for(const ring of rings) {
        ring.forEach(([px,py],i)=>{const tx=(px*scale-x)*256,ty=(py*scale-y)*256;i?clip.lineTo(tx,ty):clip.moveTo(tx,ty)})
        clip.closePath()
      }
      clip.fill('evenodd')
    }
    const alpha=clip.getImageData(0,0,256,256).data
    const covered=alpha.some((value,i)=>i%4===3 && value>=128)
    if(kind==='dem' || kind==='local') {
      if(covered) {
        const pattern=kind==='dem'?config.modelTerrain?.url:config.regionalTerrain?.url
        if(!pattern)throw new Error('全流域高程数据未配置')
        const image=await fetch(tileUrl(pattern,z,x,y),{signal:controller.signal})
        if(!image.ok)throw new Error(`真实高程瓦片读取失败 (${image.status})`)
        const bitmap=await createImageBitmap(await image.blob())
        ctx.drawImage(bitmap,0,0,256,256);bitmap.close()
      }
      const data=ctx.getImageData(0,0,256,256)
      cutElevation(data.data,alpha);ctx.putImageData(data,0,0)
    } else if(kind==='rivers') {
      for(const {points,bounds:b,main} of lines) {
        if(b[0]>(x+1)/scale || b[2]<x/scale || b[1]>(y+1)/scale || b[3]<y/scale)continue
        ctx.beginPath();points.forEach(([px,py],i)=>{const tx=(px*scale-x)*256,ty=(py*scale-y)*256;i?ctx.lineTo(tx,ty):ctx.moveTo(tx,ty)})
        ctx.strokeStyle=main?'#b5ecf2':'#428da0';ctx.lineWidth=main?1.6:.65;ctx.lineJoin='round';ctx.stroke()
      }
      ctx.globalCompositeOperation='destination-in';ctx.drawImage(mask,0,0)
    } else {
      if(covered && kind==='imagery' && config.onlineImagery) {
        const image=await fetch(tileUrl(config.onlineImagery.url,z,x,y),{signal:controller.signal})
        if(!image.ok)throw new Error(`真实卫星影像读取失败 (${image.status})`)
        const bitmap=await createImageBitmap(await image.blob())
        ctx.drawImage(bitmap,0,0,256,256);bitmap.close()
      } else {ctx.fillStyle='#64735a';ctx.fillRect(0,0,256,256)}
      ctx.globalCompositeOperation='destination-in';ctx.drawImage(mask,0,0)
      ctx.globalCompositeOperation='destination-over';ctx.fillStyle=MODEL_BACKGROUND;ctx.fillRect(0,0,256,256)
    }
    return {data:await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer()}
  })
  return {url,bounds,collection,dispose:()=>removeProtocol(scheme)}
}
