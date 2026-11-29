import type { IncomingMessage, ServerResponse } from 'node:http'

export function modelTile(path:string) {
  const match=/^\/api\/model-terrain\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})\.png$/.exec(path)
  if(!match)return null
  const [z,x,y]=match.slice(1).map(Number),scale=2**z
  if(z<5 || z>14 || x>=scale || y>=scale)return null
  const west=x/scale*360-180,east=(x+1)/scale*360-180
  const latitude=(row:number)=>Math.atan(Math.sinh(Math.PI*(1-2*row/scale)))*180/Math.PI
  if(east<90.54 || west>104.95 || latitude(y)<24.47 || latitude(y+1)>35.77)return null
  return {z,x,y}
}

export async function serveModelTerrain(request:IncomingMessage,response:ServerResponse,path:string) {
  const tile=modelTile(path)
  if(!tile){response.writeHead(404);response.end();return}
  if(request.method!=='GET' && request.method!=='HEAD'){response.writeHead(405,{Allow:'GET, HEAD'});response.end();return}
  try {
    const {z,x,y}=tile
    const source=await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,{signal:AbortSignal.timeout(20000)})
    if(!source.ok)throw new Error('高程来源不可用')
    const bytes=Buffer.from(await source.arrayBuffer())
    if(bytes.length>2_000_000 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('高程格式无效')
    response.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Cache-Control':'public, max-age=86400','X-Terrain-Source':'Mapzen Terrarium; SRTM and other open elevation data'})
    response.end(request.method==='HEAD'?undefined:bytes)
  } catch {response.writeHead(502,{'Cache-Control':'no-store'});response.end('真实高程来源暂不可用')}
}
