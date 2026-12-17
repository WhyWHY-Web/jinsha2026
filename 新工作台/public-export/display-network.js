// For the station map only. Preserve all vertices and rings, with coordinates
// stored as microdegree differences. Scientific joins use the original geometry.
const scale=1e6
function transform(coords,encode) {
  if(Array.isArray(coords[0]?.[0]))return coords.map(ring=>transform(ring,encode))
  let x=0,y=0
  return coords.map(([lon,lat])=>{
    if(!encode) {
      x+=lon
      y+=lat
      return [x/scale,y/scale]
    }
    const nextX=Math.round(lon*scale),nextY=Math.round(lat*scale)
    const delta=[nextX-x,nextY-y]
    x=nextX
    y=nextY
    return delta
  })
}

export function packNetwork({features}){
  return features.map(({properties,geometry})=>{
    const {HYBAS_ID,role}=properties
    return [{HYBAS_ID,role},geometry.type,transform(geometry.coordinates,true)]
  })
}

export function unpackNetwork(rows){
  return {type:'FeatureCollection',features:rows.map(([properties,type,coordinates])=>({
    type:'Feature',properties,geometry:{type,coordinates:transform(coordinates,false)}
  }))}
}
