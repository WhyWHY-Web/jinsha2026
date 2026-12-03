import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir,readFile,readdir,rename,rm,stat,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createTileCache } from '../src/basin-tile-cache.ts'

const signature=Buffer.from([137,80,78,71,13,10,26,10])
const valid=(bytes:Buffer)=>bytes.length<=2_000_000 && bytes.subarray(0,8).equals(signature)

export function createTerrainReader(cacheRoot:string,fetchSource:typeof fetch=fetch) {
  const directory=join(cacheRoot,'mapzen-terrarium-v1')
  const cached=createTileCache(32*1024*1024)
  let pruning=Promise.resolve()
  async function prune() {
    const files=await readdir(directory)
    const records=await Promise.all(files.filter(name=>/^\d+-\d+-\d+\.png$/.test(name)).map(async name=>({name,...await stat(join(directory,name))})))
    let bytes=records.reduce((sum,row)=>sum+row.size,0),count=records.length
    for(const file of records.sort((a,b)=>a.mtimeMs-b.mtimeMs)) {
      if(bytes<=128*1024*1024 && count<=512)break
      await rm(join(directory,file.name),{force:true});bytes-=file.size;count--
    }
  }
  return async (tile:{z:number;x:number;y:number},signal:AbortSignal)=>{
    const {z,x,y}=tile,key=`${z}-${x}-${y}`
    return cached(key,signal,async sharedSignal=>{
      const path=join(directory,key+'.png')
      try {
        const saved=await readFile(path)
        sharedSignal.throwIfAborted()
        if(valid(saved))return new Blob([saved])
      } catch {sharedSignal.throwIfAborted()}
      const source=await fetchSource(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,{signal:AbortSignal.any([sharedSignal,AbortSignal.timeout(12_000)])})
      if(!source.ok)throw new Error('高程来源不可用')
      if(Number(source.headers.get('content-length'))>2_000_000)throw new Error('高程过大')
      const bytes=Buffer.from(await source.arrayBuffer())
      if(!valid(bytes))throw new Error('高程格式无效')
      sharedSignal.throwIfAborted()
      await mkdir(directory,{recursive:true})
      const temporary=path+'.'+randomUUID()+'.tmp'
      try {
        await writeFile(temporary,bytes)
        sharedSignal.throwIfAborted()
        await rename(temporary,path)
      } finally {await rm(temporary,{force:true})}
      pruning=pruning.then(prune,prune).catch(()=>{})
      return new Blob([bytes])
    })
  }
}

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

export async function serveModelTerrain(request:IncomingMessage,response:ServerResponse,path:string,readTerrain:ReturnType<typeof createTerrainReader>) {
  const tile=modelTile(path)
  if(!tile){response.writeHead(404);response.end();return}
  if(request.method!=='GET' && request.method!=='HEAD'){response.writeHead(405,{Allow:'GET, HEAD'});response.end();return}
  const controller=new AbortController()
  const disconnect=()=>controller.abort()
  response.once('close',disconnect)
  request.once('aborted',disconnect)
  try {
    const bytes=Buffer.from(await (await readTerrain(tile,controller.signal)).arrayBuffer())
    if(controller.signal.aborted)return
    response.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'Cache-Control':'public, max-age=86400','X-Terrain-Source':'Mapzen Terrarium; SRTM and other open elevation data'})
    response.end(request.method==='HEAD'?undefined:bytes)
  } catch {if(!controller.signal.aborted){response.writeHead(502,{'Cache-Control':'no-store'});response.end('真实高程来源暂不可用')}}
  finally {response.off('close',disconnect);request.off('aborted',disconnect)}
}
