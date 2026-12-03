import { addProtocol, removeProtocol } from 'maplibre-gl'
import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson'
import type { MapConfig } from './data'
import { mercator, modelBoundary, modelFitPoints, MODEL_DETAIL_ZOOM } from './basin-model'
import { createTileCache } from './basin-tile-cache'
import { basinTileRenderer } from './basin-tile-client'

let sequence=0
const readTile=createTileCache(24*1024*1024)

export async function basinProtocol(config:MapConfig,signal:AbortSignal) {
  const [response,riverResponse]=await Promise.all([fetch(config.basinUrl,{signal}),fetch(config.riverUrl,{signal})])
  if(!response.ok)throw new Error('真实流域边界未能读取')
  if(!riverResponse.ok)throw new Error('真实河网未能读取')
  const [boundaryText,riverText]=await Promise.all([response.text(),riverResponse.text()])
  const collection=JSON.parse(boundaryText) as FeatureCollection<Polygon|MultiPolygon>
  const riverCollection=JSON.parse(riverText) as FeatureCollection<LineString|MultiLineString>
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(boundaryText+'\n'+riverText))
  signal.throwIfAborted()
  const geometryKey=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
  const {polygons,bounds}=modelBoundary(collection)
  const lines=riverCollection.features.flatMap(feature=>(feature.geometry.type==='LineString'?[feature.geometry.coordinates]:feature.geometry.coordinates).map(line=>{
    const points=line.map(([lon,lat])=>mercator(lon,lat)),extent=[Infinity,Infinity,-Infinity,-Infinity]
    for(const [x,y] of points){extent[0]=Math.min(extent[0],x);extent[1]=Math.min(extent[1],y);extent[2]=Math.max(extent[2],x);extent[3]=Math.max(extent[3],y)}
    return {points,bounds:extent,main:feature.properties?.role==='main'}
  }))
  const scheme='jinsha-basin-'+(++sequence)
  const url=(kind:string)=>`${scheme}://${kind}/{z}/{x}/{y}`
  const renderer=basinTileRenderer(polygons,lines)
  const lifetime=new AbortController()
  const read=async(kind:string,z:number,x:number,y:number,signal:AbortSignal)=>{
    const pattern=kind==='dem'?config.modelTerrain?.url:kind==='local'?config.regionalTerrain?.url:kind==='imagery'?config.onlineImagery?.url:undefined
    const continuous=z>=MODEL_DETAIL_ZOOM && (kind==='dem' || kind==='imagery')
    return readTile(JSON.stringify([geometryKey,pattern,kind,z,x,y,continuous]),signal,
      tileSignal=>renderer.render({kind,z,x,y,pattern,continuous},tileSignal))
  }
  addProtocol(scheme,async (request,controller)=>{
    const requestSignal=AbortSignal.any([controller.signal,lifetime.signal])
    const match=/^\w[\w-]*:\/\/(dem|local|imagery|rivers)\/(\d+)\/(\d+)\/(\d+)$/.exec(request.url)
    if(!match)throw new Error('无效的流域模型瓦片')
    const [,kind,zz,xx,yy]=match,z=Number(zz),x=Number(xx),y=Number(yy)
    const blob=await read(kind,z,x,y,requestSignal)
    const data=await blob.arrayBuffer()
    requestSignal.throwIfAborted()
    return {data}
  })
  return {url,bounds,fitPoints:modelFitPoints(polygons),
    async prefetch(lon:number,lat:number,zoom:number,signal:AbortSignal) {
      const z=Math.min(Math.floor(zoom),config.onlineImagery?.maxZoom ?? 14),scale=2**z
      const [mx,my]=mercator(lon,lat),x=Math.floor(mx*scale),y=Math.floor(my*scale)
      await Promise.allSettled(['imagery',...(config.modelTerrain?['dem']:[])].flatMap(kind=>
        [[x,y],[x-1,y],[x+1,y],[x,y-1],[x,y+1]].map(([xx,yy])=>read(kind,z,xx,yy,AbortSignal.any([signal,lifetime.signal])))))
    },dispose:()=>{lifetime.abort();removeProtocol(scheme);renderer.dispose()}}
}
