import type {Context} from './recovery-data.ts'
import type {Filter} from '../server/recovery-types.ts'
import {filterQuery,selectCells,summarize} from '../server/recovery-common.ts'
import {assessmentDigest} from '../server/assessment-integrity.ts'
import {initialClaims,validClaims,canIssue,type ClaimState} from './claim-review.ts'
import {initialLedger,validLedger,ledgerReady,type LedgerState} from './review-ledger.ts'

export type MeetingState={
  revision:number; ledger:LedgerState; claims:ClaimState; signer:string; recipient:string; issued:string
}
export function scoped(cx:Context,filter:Filter):Context{
  const visible=selectCells(cx.rows,filter)
  return {...cx,view:{...cx.view,filter},visible,totals:summarize(visible),selection:cx.info.runId+'?'+filterQuery(filter)}
}
export function startMeeting(cx:Context):MeetingState{
  return {revision:1,ledger:initialLedger(cx),claims:initialClaims(cx),signer:'',recipient:'',issued:''}
}
export function ready(cx:Context,state:MeetingState){
  return Boolean(state.signer.trim()&&state.recipient.trim()&&ledgerReady(state.ledger)&&canIssue(cx,state.claims))
}
export function validateState(cx:Context,s:MeetingState){
  if(!s||!Number.isSafeInteger(s.revision)||s.revision<1||
    ![s.signer,s.recipient,s.issued].every(x=>typeof x==='string'&&x.length<=80)||
    !validLedger(cx,s.ledger)||!validClaims(cx,s.claims)||
    (s.issued&&(!Number.isFinite(Date.parse(s.issued))||!ready(cx,s))))throw Error('台账、引用或签发记录与当前试验不一致。')
}
export function evidence(cx:Context){
  const {info,visible,selection}=cx
  return {runId:info.runId,selection,spec:info.spec,algorithm:info.algorithm,frames:info.frames,event:info.event,totals:info.totals,
    // The list endpoint omits these two geometries. They are kept in the full export.
    cells:visible.map(({polygon,soilPoint,...c})=>c)}
}
export async function handoff(cx:Context,state:MeetingState,sourceDigest:string){
  validateState(cx,state)
  const data={format:'jinsha-meeting-1',evidence:evidence(cx),state,sourceDigest}
  return {...data,sha256:await assessmentDigest(data)}
}
export async function verifyHandoff(cx:Context,source:string,sourceDigest:string):Promise<MeetingState>{
  const {sha256,...data}=JSON.parse(source)
  if(data.format!=='jinsha-meeting-1'||sha256!==await assessmentDigest(data))throw Error('交接文件格式错误或内容校验失败。请选取原包的 meeting.json。')
  if(data.evidence?.runId!==cx.info.runId)throw Error('运行号不符。请先选择交接文件中的事件和判据，核对运行号。')
  if(data.sourceDigest!==sourceDigest)throw Error('逐期原始子格或质量标记已变化。请复查来源。')
  if(await assessmentDigest(data.evidence,{})!==await assessmentDigest(evidence(cx),{}))throw Error('资料版本、筛选、格号、状态或逐期观测与当前数据不符，未导入。')
  validateState(cx,data.state)
  return data.state
}

// Compare and write in one transaction. Each accepted edit gets a new token,
// including edits made to the same draft revision in another browser tab.
type RecordVersion={token:string;state:MeetingState}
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
        if(prev&&archive)store.add(prev,key+'/'+prev.token)
        store.put({token,state},key)
      }
    })
  }finally{db.close()}
}
