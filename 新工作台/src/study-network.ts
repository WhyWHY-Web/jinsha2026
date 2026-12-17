import type { FeatureCollection,LineString,MultiLineString,Polygon,MultiPolygon,Position } from 'geojson'

// Longitude and Mercator northing in degrees, matching the offline regional raster.
export const north=(lat:number)=>180/Math.PI*Math.asinh(Math.tan(lat*Math.PI/180))
export type Bounds=[number,number,number,number]
export type View={x:number;y:number;scale:number}
export type Layers={basin:Path2D;river:Path2D;streams:Path2D;areas:Map<string,Path2D>;bounds:Bounds}
export let cached:Layers|undefined

export async function loadNetwork(signal:AbortSignal):Promise<Layers> {
  const get=async (path:string)=>{
    const response=await fetch('/api/layers/'+path+'?detail=display',{signal})
    if(!response.ok)throw Error()
    return response.json()
  }
  const [areas,lines]:[FeatureCollection<Polygon|MultiPolygon>,FeatureCollection<LineString|MultiLineString>]=await Promise.all([get('basin'),get('river-network')])
  const basin=new Path2D(),river=new Path2D(),streams=new Path2D(),regions=new Map<string,Path2D>()
  let west=180,south=90,east=-180,top=-90
  function trace(path:Path2D,points:Position[]) {
    points.forEach(([lon,lat],index)=>{
      if(index)path.lineTo(lon,-north(lat))
      else path.moveTo(lon,-north(lat))
      west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);top=Math.max(top,lat)
    })
  }
  for(const {geometry:g,properties} of areas.features){
    const path=new Path2D()
    for(const ring of g.type==='Polygon'?g.coordinates:g.coordinates.flat()){trace(path,ring);path.closePath()}
    regions.set(String(properties?.HYBAS_ID),path)
    basin.addPath(path)
  }
  for(const {geometry:g,properties} of lines.features){
    const path=properties?.role==='main'?river:streams
    for(const coords of g.type==='LineString'?[g.coordinates]:g.coordinates)trace(path,coords)
  }
  return cached={basin,river,streams,areas:regions,bounds:[west,south,east,top]}
}

export function fit([w,s,e,n]:Bounds,width:number,height:number):View {
  const y=(north(n)+north(s))/2
  return {x:(w+e)/2,y,scale:Math.min(width/Math.max(1.8,e-w),height/Math.max(1.8,north(n)-north(s)))}
}
