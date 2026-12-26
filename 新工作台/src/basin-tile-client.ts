import type { ModelPolygon } from './basin-model'
import { createBasinRenderer, type ModelLine, type TileRequest } from './basin-tile-renderer'

export type BasinTileMessage =
  | { type:'init'; polygons:ModelPolygon[]; lines:ModelLine[] }
  | { type:'render'; id:number; tile:TileRequest }
  | { type:'cancel'; id:number }
export type BasinTileReply = { id:number; tile:Blob } | { id:number; error:string }

export function basinTileRenderer(polygons:ModelPolygon[],lines:ModelLine[]) {
  const renderLocally=createBasinRenderer(polygons,lines)
  let sequence=0,nextWorker=0,disposed=false
  const workers:Worker[]=[]
  const poolSize=Math.min(3,Math.max(1,(globalThis.navigator?.hardwareConcurrency ?? 2)-1))
  const waiting=new Map<number,{resolve:(tile:Blob)=>void;reject:(error:Error)=>void;useLocal:()=>void;worker:Worker}>()

  function retireWorker(target:Worker) {
    const index=workers.indexOf(target)
    if(index>=0)workers.splice(index,1)
    target.terminate()
    for(const [id,task] of [...waiting.entries()])if(task.worker===target) {
      waiting.delete(id)
      task.useLocal()
    }
  }

  function stopPool() {
    for(const worker of workers.splice(0))worker.terminate()
    const tasks=[...waiting.values()]
    waiting.clear()
    for(const task of tasks)task.useLocal()
  }

  try {
    for(let i=0;i<poolSize;i++) {
      const worker=new Worker(new URL('./basin-tile.worker.ts',import.meta.url),{type:'module'})
      worker.onerror=()=>retireWorker(worker)
      worker.onmessageerror=()=>retireWorker(worker)
      worker.onmessage=(event:MessageEvent<BasinTileReply>)=>{
        const task=waiting.get(event.data.id)
        if(!task)return
        waiting.delete(event.data.id)
        if('tile' in event.data)task.resolve(event.data.tile)
        else task.reject(new Error(event.data.error))
      }
      worker.postMessage({type:'init',polygons,lines} satisfies BasinTileMessage)
      workers.push(worker)
    }
  } catch {
    stopPool()
  }

  return {
    async render(tile:TileRequest,signal:AbortSignal) {
      signal.throwIfAborted()
      if(!workers.length)return renderLocally(tile,signal)
      const id=++sequence
      const activeWorker=workers[nextWorker++ % workers.length]
      const abort=()=>{
        const task=waiting.get(id)
        if(!task)return
        waiting.delete(id)
        if(workers.includes(activeWorker))activeWorker.postMessage({type:'cancel',id} satisfies BasinTileMessage)
        task.reject(signal.reason)
      }
      try {
        return await new Promise<Blob>((resolve,reject)=>{
          waiting.set(id,{resolve,reject,worker:activeWorker,useLocal:()=>{void renderLocally(tile,signal).then(resolve,reject)}})
          signal.addEventListener('abort',abort,{once:true})
          activeWorker.postMessage({type:'render',id,tile} satisfies BasinTileMessage)
        })
      } finally {
        signal.removeEventListener('abort',abort)
        waiting.delete(id)
        if(disposed && !waiting.size)stopPool()
      }
    },
    dispose() {
      disposed=true
      if(!waiting.size)stopPool()
    },
  }
}
