import type { ModelPolygon } from './basin-model'
import { createBasinRenderer, type ModelLine, type TileRequest } from './basin-tile-renderer'

export type BasinTileMessage =
  | { type:'init'; polygons:ModelPolygon[]; lines:ModelLine[] }
  | { type:'render'; id:number; tile:TileRequest }
  | { type:'cancel'; id:number }
export type BasinTileReply = { id:number; tile:Blob } | { id:number; error:string }

export function basinTileRenderer(polygons:ModelPolygon[],lines:ModelLine[]) {
  const renderLocally=createBasinRenderer(polygons,lines)
  let sequence=0,worker:Worker|undefined,disposed=false
  const waiting=new Map<number,{resolve:(tile:Blob)=>void;reject:(error:Error)=>void;useLocal:()=>void}>()

  function stopWorker() {
    worker?.terminate()
    worker=undefined
    const tasks=[...waiting.values()]
    waiting.clear()
    for(const task of tasks)task.useLocal()
  }

  try {
    worker=new Worker(new URL('./basin-tile.worker.ts',import.meta.url),{type:'module'})
    worker.onerror=stopWorker
    worker.onmessageerror=stopWorker
    worker.onmessage=(event:MessageEvent<BasinTileReply>)=>{
      const task=waiting.get(event.data.id)
      if(!task)return
      waiting.delete(event.data.id)
      if('tile' in event.data)task.resolve(event.data.tile)
      else task.reject(new Error(event.data.error))
    }
    worker.postMessage({type:'init',polygons,lines} satisfies BasinTileMessage)
  } catch {
    stopWorker()
  }

  return {
    async render(tile:TileRequest,signal:AbortSignal) {
      signal.throwIfAborted()
      if(!worker)return renderLocally(tile,signal)
      const id=++sequence
      const activeWorker=worker
      const abort=()=>{
        const task=waiting.get(id)
        if(!task)return
        waiting.delete(id)
        if(worker===activeWorker)activeWorker.postMessage({type:'cancel',id} satisfies BasinTileMessage)
        task.reject(signal.reason)
      }
      try {
        return await new Promise<Blob>((resolve,reject)=>{
          waiting.set(id,{resolve,reject,useLocal:()=>{void renderLocally(tile,signal).then(resolve,reject)}})
          signal.addEventListener('abort',abort,{once:true})
          activeWorker.postMessage({type:'render',id,tile} satisfies BasinTileMessage)
        })
      } finally {
        signal.removeEventListener('abort',abort)
        waiting.delete(id)
        if(disposed && !waiting.size)stopWorker()
      }
    },
    dispose() {
      disposed=true
      if(!waiting.size)stopWorker()
    },
  }
}
