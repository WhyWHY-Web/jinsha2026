import {initialLedger,followUp,type LedgerState,type LedgerTask,type SceneCheck,type Decision} from './ledger-state.ts'
export {initialLedger,followUp,taskLabel} from './ledger-state.ts'
export type {LedgerState,LedgerTask,SceneCheck} from './ledger-state.ts'
import type {Context} from './recovery-data.ts'
import {candidateFor,validCandidate} from './patrol/study.ts'

export function evidenceLabel(t:LedgerTask){
  if(!t.checks.length)return '逐期判读'
  if(t.checks.some(c=>c.result==='待查'))return '待补查'
  if(t.checks.every(c=>c.result==='查无可用资料'))return '证据不足'
  return '另附资料，原判未定'
}

function dateValid(date:string){
  return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date
}
function stamp(ts:string){
  return typeof ts==='string'&&Number.isFinite(Date.parse(ts))&&new Date(ts).toISOString()===ts
}
function nameKey(name:string){
  return name.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
}

export function checkIssue(c:SceneCheck,complete=true){
  const label='第 '+c.step+' 期'
  if(c.date&&(!dateValid(c.date)||c.date<c.start||c.date>c.end))return label+'的日期超出时间窗。'
  if(c.coverage&&(!/^\d{1,3}(\.\d+)?$/.test(c.coverage)||+c.coverage>100))return label+'的有效覆盖应在 0–100% 之间。'
  if(!complete)return ''
  if(c.result==='待查'||!c.reason.trim())return label+'需记录检索结果和依据或排除原因。'
  if(c.result==='有可用资料'&&(!c.scene.trim()||!c.date||!c.quality.trim()||!(+c.coverage>0)))
    return label+'请补全编号、有效日期、质量依据和有效覆盖。'
  return ''
}

function issue(t:LedgerTask,complete:boolean){
  if(t.due&&!dateValid(t.due))return '请核对期限。'
  if(complete&&(!t.owner.trim()||!t.due||!t.source.trim()))return '提交前请填写领取人、期限和来源或证据索引。'
  if(complete&&!t.checks.length&&!t.note.trim())return '请记录本格判据、后续变化和结论限制。'
  for(const c of t.checks){
    const problem=checkIssue(c,complete)
    if(problem)return problem
  }
  return ''
}

function reviewIssue(t:LedgerTask,reviewer:string,opinion:string){
  if(!reviewer.trim()||!opinion.trim())return '独立复核需填写复核人和具体意见。'
  if(nameKey(t.owner)===nameKey(reviewer))return '领取人不能复核本格，请交另一人复核。'
  return ''
}

type Action='保存'|'提交'|'重新编辑'|'通过'|'退回'
export function reviseTask(s:LedgerState,draft:LedgerTask,action:Action,reviewer='',opinion=''):LedgerState{
  const last=s.tasks.find(t=>t.key===draft.key)
  if(!last||draft.revision!==last.revision)
    throw Error(draft.cellId+' 版本冲突。草稿 v'+draft.revision+'，当前 '+(last?'v'+last.revision+' · '+last.updatedAt:'无此任务')+'。请先核对最新记录。')
  const updatedAt=new Date().toISOString(),revision=last.revision+1
  if((last.history?.length??0)>=50)throw Error('本格修订记录已达 50 版，请先导出并另起会审修订；旧版会归档。')
  const {history,...before}=last
  let next:LedgerTask={...last,updatedAt,revision,history:[...(history??[]),structuredClone(before)]}
  if(action==='通过'||action==='退回'){
    if(last.stage!=='待复核')throw Error('请先提交判读或检索记录。')
    const error=reviewIssue(last,reviewer,opinion)
    if(error)throw Error(error)
    const record:Decision={reviewer:reviewer.trim(),opinion:opinion.trim(),at:updatedAt,verdict:action,revision}
    next={...next,stage:action,decisions:[...last.decisions,record]}
  }else if(action==='重新编辑'){
    next.stage='草稿'
  }else{
    if(last.stage==='通过'||last.stage==='待复核')throw Error('重新编辑后需再次提交复核。')
    const {owner,due,source,note,checks}=draft
    next={...next,owner:owner.trim(),due,source:source.trim(),note:note.trim(),checks,stage:action==='提交'?'待复核':'草稿'}
    const error=issue(next,action==='提交')
    if(error)throw Error(error)
  }
  return {...s,tasks:s.tasks.map(t=>t===last?next:t)}
}

function textField(v:unknown,max:number){
  return typeof v==='string'&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)
}
function validTask(t:LedgerTask,expected:LedgerTask,snapshot=false):boolean{
  if(!t||t.key!==expected.key||t.number!==expected.number||t.cellId!==expected.cellId||t.job!==expected.job||
    !Number.isSafeInteger(t.revision)||t.revision<0||!['草稿','待复核','退回','通过'].includes(t.stage)||
    !textField(t.owner,40)||!textField(t.source,300)||!textField(t.due,10)||!textField(t.note,800)||
    !Array.isArray(t.checks)||t.checks.length!==expected.checks.length||!Array.isArray(t.decisions))return false
  if(!t.checks.every((c,i)=>{
    const p=expected.checks[i]
    return c&&p.step===c.step&&p.start===c.start&&p.end===c.end&&['待查','查无可用资料','有可用资料'].includes(c.result)&&
      textField(c.scene,200)&&textField(c.date,10)&&textField(c.quality,200)&&textField(c.coverage,12)&&textField(c.reason,500)
  }))return false
  if(t.history!==undefined){
    if(snapshot||!Array.isArray(t.history)||t.history.length>50||!t.history.every((h,i)=>
      h&&h.revision<t.revision&&(i===0||h.revision===t.history![i-1].revision+1)&&validTask(h,expected,true))||
      t.history.length&&t.history.at(-1)!.revision!==t.revision-1)return false
  }
  // A new report may copy prior evidence, never its approvals.
  if(!t.revision)return t.stage==='草稿'&&t.updatedAt===''&&!t.decisions.length&&!issue(t,false)
  if(!stamp(t.updatedAt)||issue(t,t.stage!=='草稿'))return false
  if(!t.decisions.every((d,i)=>d&&textField(d.reviewer,40)&&d.reviewer.trim()&&textField(d.opinion,600)&&d.opinion.trim()&&
    stamp(d.at)&&['通过','退回'].includes(d.verdict)&&Number.isSafeInteger(d.revision)&&
    d.revision>=(t.decisions[i-1]?.revision??0)+2&&d.revision<=t.revision))return false
  const last=t.decisions.at(-1)
  if(t.stage==='通过'||t.stage==='退回')
    return !!last&&last.verdict===t.stage&&last.at===t.updatedAt&&last.revision===t.revision&&!reviewIssue(t,last.reviewer,last.opinion)
  return !last||last.revision<t.revision
}

export function validLedger(cx:Context,value:unknown):value is LedgerState{
  const s=value as LedgerState
  if(!s||s.batch!==cx.selection||!Array.isArray(s.tasks))return false
  const expected=initialLedger(cx)
  return expected.tasks.length===s.tasks.length&&expected.tasks.every((task,i)=>validTask(s.tasks[i],task)&&
    [s.tasks[i],...(s.tasks[i].history??[])].every(version=>version.checks.every(c=>c.candidate===undefined||validCandidate(cx.info,c.candidate,task.cellId,c.step))))
}

export function bringCandidate(cx:Context,s:LedgerState,id:string,step:number):LedgerState{
  if(!validLedger(cx,s))throw Error('当前台账不能通过版本校验。')
  const candidate=candidateFor(cx.info,id,step,new Date().toISOString())
  const task=s.tasks.find(t=>t.cellId===id),check=task?.checks.find(c=>c.step===step)
  if(!task||!check)throw Error('该林格期次不属于本次首达补查任务。')
  if(check.candidate)return s
  if(!['草稿','退回'].includes(task.stage)||check.result!=='待查'||[check.scene,check.date,check.coverage,check.quality,check.reason].some(Boolean))
    throw Error('已有人工记录或已提交复核，候选不能覆盖。请在台账核对后登记。')
  return reviseTask(s,{...task,source:task.source||'Earth Search sentinel-2-l2a；候选待判；版本 '+cx.info.spec.version,
    checks:task.checks.map(c=>c===check?{...c,candidate,scene:candidate.scene,date:candidate.date,
      coverage:candidate.coverage,quality:candidate.mask+'；'+candidate.resolution}:c)},'保存')
}

export function ledgerReady(s:LedgerState){
  return s.tasks.length>0&&s.tasks.every(t=>t.stage==='通过')
}
