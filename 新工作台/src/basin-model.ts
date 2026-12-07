import type { FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson'

export type ModelPolygon = { rings: [number, number][][]; bounds: number[] }
export const MODEL_FLOOR = -2000
export const MODEL_DETAIL_ZOOM = 8

// React only needs the zoom thresholds that change a layer; camera movement stays in MapLibre.
export function terrainZoomLevel(zoom:number) {
  return zoom>=12?12:zoom>=MODEL_DETAIL_ZOOM?MODEL_DETAIL_ZOOM:zoom>=7?7:0
}

export function mercator(lon:number, lat:number):[number,number] {
  return [(lon+180)/360, (1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2]
}

export function modelBoundary(collection:FeatureCollection<Polygon|MultiPolygon>) {
  const bounds = [Infinity,Infinity,-Infinity,-Infinity]
  const polygons:ModelPolygon[] = []
  for (const feature of collection.features) {
    const parts = feature.geometry.type==='Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
    for (const part of parts) {
      const extent = [Infinity,Infinity,-Infinity,-Infinity]
      const rings = part.map(ring=>ring.map(([lon,lat]:Position)=>{
        if(!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon)>180 || Math.abs(lat)>85)throw new Error('流域边界坐标无效')
        bounds[0]=Math.min(bounds[0],lon);bounds[1]=Math.min(bounds[1],lat)
        bounds[2]=Math.max(bounds[2],lon);bounds[3]=Math.max(bounds[3],lat)
        const [x,y]=mercator(lon,lat)
        extent[0]=Math.min(extent[0],x);extent[1]=Math.min(extent[1],y)
        extent[2]=Math.max(extent[2],x);extent[3]=Math.max(extent[3],y)
        return [x,y] as [number,number]
      }))
      if(!rings.length || rings.some(ring=>ring.length<4))throw new Error('流域边界缺少闭合多边形')
      polygons.push({rings,bounds:extent})
    }
  }
  if(!polygons.length)throw new Error('未取得真实流域边界')
  return {polygons,bounds:bounds as [number,number,number,number]}
}

export function tilePolygons(polygons:ModelPolygon[],z:number,x:number,y:number) {
  const scale=2**z
  return polygons.filter(({bounds:b})=>b[0]<=(x+1)/scale && b[2]>=x/scale && b[1]<=(y+1)/scale && b[3]>=y/scale)
}

// Camera fitting needs only the outer convex hull; clipping keeps every original vertex.
export function modelFitPoints(polygons:ModelPolygon[]) {
  const points=polygons.flatMap(polygon=>polygon.rings[0]).sort((a,b)=>a[0]-b[0] || a[1]-b[1])
  const cross=(a:number[],b:number[],c:number[])=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
  const half=(ordered:typeof points)=>{
    const hull:typeof points=[]
    for(const point of ordered) {
      while(hull.length>1 && cross(hull[hull.length-2],hull[hull.length-1],point)<=0)hull.pop()
      hull.push(point)
    }
    return hull.slice(0,-1)
  }
  return [...half(points),...half(points.slice().reverse())].map(([x,y])=>
    [x*360-180,Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI] as [number,number])
}

// Keep every in-basin Terrarium sample intact; the flat display floor is outside the basin only.
export function cutElevation(pixels:Uint8ClampedArray, mask:Uint8ClampedArray) {
  const encoded=(32768+MODEL_FLOOR)*256
  for(let i=0;i<pixels.length;i+=4)if(mask[i+3]<128) {
    pixels[i]=encoded>>16;pixels[i+1]=(encoded>>8)&255;pixels[i+2]=encoded&255;pixels[i+3]=255
  }
}
