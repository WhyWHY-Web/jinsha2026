import { createBasinRenderer } from './basin-tile-renderer'
import type { BasinTileMessage, BasinTileReply } from './basin-tile-client'

let renderTile:ReturnType<typeof createBasinRenderer>
const tasks=new Map<number,AbortController>()

self.onmessage=(event:MessageEvent<BasinTileMessage>)=>{
  const message=event.data
  if(message.type==='init') {
    if(typeof OffscreenCanvas==='undefined' || !new OffscreenCanvas(1,1).getContext('2d'))throw new Error('后台画布不可用')
    renderTile=createBasinRenderer(message.polygons,message.lines)
    return
  }
  if(message.type==='cancel') {
    tasks.get(message.id)?.abort()
    return
  }
  const controller=new AbortController()
  const {id,tile}=message
  tasks.set(id,controller)
  void renderTile(tile,controller.signal).then(result=>{
    if(!controller.signal.aborted)self.postMessage({id,tile:result} satisfies BasinTileReply)
  },error=>{
    if(!controller.signal.aborted)self.postMessage({id,error:error instanceof Error?error.message:String(error)} satisfies BasinTileReply)
  }).finally(()=>tasks.delete(id))
}
