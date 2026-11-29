import { addProtocol, removeProtocol } from 'maplibre-gl'
import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson'
import type { MapConfig } from './data'
import { mercator, modelBoundary } from './basin-model'
import { createTileCache } from './basin-tile-cache'
import { basinTileRenderer } from './basin-tile-client'

let sequence=0
const readTile=createTileCache(24*1024*1024)

export async function basinProtocol(config:MapConfig,signal:AbortSignal) {
  const [response,riverResponse]=await Promise.all([fetch(config.basinUrl,{signal}),fetch(config.riverUrl,{signal})])
  if(!response.ok)throw new Error('真实流域边界未能读取')
  if(!riverResponse.ok)throw new Error('真实河网未能读取')
  const [collection,riverCollection]=await Promise.all([
    response.json() as Promise<FeatureCollection<Polygon|MultiPolygon>>,
    riverResponse.json() as Promise<FeatureCollection<LineString|MultiLineString>>
  ])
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
  const revision=(response:Response)=>response.headers.get('etag') ?? response.headers.get('last-modified') ?? scheme
  const geometryKey=JSON.stringify([config.basinUrl,revision(response),config.riverUrl,revision(riverResponse)])
  addProtocol(scheme,async (request,controller)=>{
    const requestSignal=AbortSignal.any([controller.signal,lifetime.signal])
    const match=/^\w[\w-]*:\/\/(dem|local|imagery|rivers)\/(\d+)\/(\d+)\/(\d+)$/.exec(request.url)
    if(!match)throw new Error('无效的流域模型瓦片')
    const [,kind,zz,xx,yy]=match,z=Number(zz),x=Number(xx),y=Number(yy)
    const pattern=kind==='dem'?config.modelTerrain?.url:kind==='local'?config.regionalTerrain?.url:kind==='imagery'?config.onlineImagery?.url:undefined
    const blob=await readTile(JSON.stringify([geometryKey,pattern,kind,z,x,y]),requestSignal,
      tileSignal=>renderer.render({kind,z,x,y,pattern},tileSignal))
    const data=await blob.arrayBuffer()
    requestSignal.throwIfAborted()
    return {data}
  })
  return {url,bounds,collection,dispose:()=>{lifetime.abort();removeProtocol(scheme);renderer.dispose()}}
}
