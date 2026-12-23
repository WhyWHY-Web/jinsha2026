export {scoped,startMeeting,readBatch,storeBatch,archives,canReplace} from './meeting-storage.ts'
import type {Context} from './recovery-data.ts'
import type {Filter} from '../server/recovery-types.ts'
import {filterQuery,parseFilter} from '../server/recovery-common.ts'
import {assessmentDigest} from '../server/assessment-integrity.ts'
import {validClaims,canIssue,type ClaimState} from './claim-review.ts'
import {validLedger,ledgerReady,type LedgerState} from './review-ledger.ts'

export type MeetingState={
  revision:number; ledger:LedgerState; claims:ClaimState; signer:string; recipient:string; issued:string
}
export function ready(cx:Context,state:MeetingState,historical=false){
  return Boolean(state.signer.trim()&&state.recipient.trim()&&ledgerReady(state.ledger)&&canIssue(cx,state.claims,historical))
}
export function validateState(cx:Context,s:MeetingState,historical=false){
  if(!s||!Number.isSafeInteger(s.revision)||s.revision<1||
    ![s.signer,s.recipient,s.issued].every(x=>typeof x==='string'&&x.length<=80)||
    !validLedger(cx,s.ledger)||!validClaims(cx,s.claims)||
    (s.issued&&(!Number.isFinite(Date.parse(s.issued))||!ready(cx,s,historical))))throw Error('台账、引用或签发记录与当前试验不一致。')
}
export function evidence(cx:Context){
  const {info,visible,selection}=cx
  return {runId:info.runId,selection,spec:info.spec,algorithm:info.algorithm,frames:info.frames,event:info.event,totals:info.totals,
    // The list endpoint omits these two geometries. They are kept in the full export.
    cells:visible.map(({polygon,soilPoint,...c})=>c)}
}
export async function handoff(cx:Context,state:MeetingState,sourceDigest:string,historical=false,viewingFilter?:Filter){
  validateState(cx,state,historical)
  const data={format:'jinsha-meeting-1',evidence:evidence(cx),state,sourceDigest,...(viewingFilter?{viewingFilter}:{})}
  return {...data,sha256:await assessmentDigest(data)}
}
export async function verifyHandoff(cx:Context,source:string,sourceDigest:string):Promise<MeetingState>{
  const {sha256,...data}=JSON.parse(source)
  if(data.format!=='jinsha-meeting-1'||sha256!==await assessmentDigest(data))throw Error('交接文件格式错误或内容校验失败。请选取原包的 meeting.json。')
  if(data.evidence?.runId!==cx.info.runId)throw Error('运行号不符。请先选择交接文件中的事件和判据，核对运行号。')
  if(data.sourceDigest!==sourceDigest)throw Error('逐期原始子格或质量标记已变化。请复查来源。')
  if(data.viewingFilter&&await assessmentDigest(parseFilter(new URLSearchParams(filterQuery(data.viewingFilter))),{})!==await assessmentDigest(data.viewingFilter,{}))throw Error('查看筛选字段无效。')
  if(await assessmentDigest(data.evidence,{})!==await assessmentDigest(evidence(cx),{}))throw Error('资料版本、筛选、格号、状态或逐期观测与当前数据不符，未导入。')
  validateState(cx,data.state,true)
  return data.state
}
