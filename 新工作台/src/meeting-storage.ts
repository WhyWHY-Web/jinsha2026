import type {Context} from './recovery-data.ts'
import type {Filter} from '../server/recovery-types.ts'
import {filterQuery,selectCells,summarize} from '../server/recovery-common.ts'
import {initialClaims} from './claim-state.ts'
import {initialLedger} from './ledger-state.ts'
import type {MeetingState} from './meeting-state.ts'
export type {MeetingState} from './meeting-state.ts'
type RecordVersion={token:string;state:MeetingState}

export function scoped(cx:Context,filter:Filter):Context{
  const visible=selectCells(cx.rows,filter)
  return {...cx,view:{...cx.view,filter},visible,totals:summarize(visible),selection:cx.info.runId+'?'+filterQuery(filter)}
}
export function startMeeting(cx:Context):MeetingState{
  return {revision:1,ledger:initialLedger(cx),claims:initialClaims(cx),signer:'',recipient:'',issued:''}
}
const table='batches'
function open(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('jinsha-forest-meetings-v1',1)
    request.onupgradeneeded=()=>request.result.createObjectStore(table)
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}
export async function readBatch(key:string){
  const db=await open()
  try{
    return await new Promise<RecordVersion|undefined>((resolve,reject)=>{
      const read=db.transaction(table).objectStore(table).get(key)
      read.onsuccess=()=>resolve(read.result)
      read.onerror=()=>reject(read.error)
    })
  }finally{db.close()}
}
export function canReplace(prev:MeetingState,next:MeetingState){
  if(next.claims.promptVersion==='claims-1'&&next.issued&&next.issued!==prev.issued)return false
  return next.revision>prev.revision||(!prev.issued&&prev.revision===next.revision)
}
export async function archives(key:string){
  const db=await open()
  try{
    return await new Promise<MeetingState[]>((resolve,reject)=>{
      const read=db.transaction(table).objectStore(table).getAll(IDBKeyRange.bound(key+'/',key+'/\uffff'))
      read.onsuccess=()=>resolve(read.result.map((entry:RecordVersion)=>entry.state))
      read.onerror=()=>reject(read.error)
    })
  }finally{db.close()}
}
export async function storeBatch(key:string,expected:string|undefined,state:MeetingState,archive=false){
  const db=await open()
  try{
    return await new Promise<string>((resolve,reject)=>{
      const token=crypto.randomUUID()
      const tx=db.transaction(table,'readwrite')
      const store=tx.objectStore(table),read=store.get(key)
      tx.oncomplete=()=>resolve(token)
      tx.onabort=()=>reject(tx.error??Error('未写入，请下载交接包。'))
      read.onsuccess=()=>{
        const prev:RecordVersion|undefined=read.result
        if(prev?.token!==expected){
          const changed=prev?.state.ledger.tasks.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(state.ledger.tasks[i])).map(t=>t.cellId)??[]
          reject(Error('其他标签已更新'+(changed.length?' '+changed.join('、'):'审稿或签发记录')+'。本页未写入，请下载副本后刷新比对。'))
          tx.abort()
          return
        }
        if(prev&&!canReplace(prev.state,state)){
          reject(Error('不能覆盖已签发版本或回退版本号，请核对交接文件。'))
          tx.abort()
          return
        }
        if(prev&&(archive||prev.state.issued||state.revision>prev.state.revision))store.add(prev,key+'/'+prev.token)
        store.put({token,state},key)
      }
    })
  }finally{db.close()}
}
