import {strToU8,zipSync} from 'fflate'
import {selectCells,statusNames} from '../server/recovery-common.ts'
import {matchingControls} from '../server/recovery-review.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import type {Context} from './recovery-data.ts'

export type SceneCheck={
  step:number; start:string; end:string
  result:'待查'|'查无可用资料'|'有可用资料'
  scene:string; date:string; quality:string; coverage:string; reason:string
}
type Stage='草稿'|'待复核'|'退回'|'通过'
type Decision={reviewer:string; opinion:string; at:string; verdict:'退回'|'通过'; revision:number}
export type LedgerTask={
  key:string; number:string; cellId:string; job:'资料核查员'|'遥感判读员'
  owner:string; due:string; source:string; note:string; checks:SceneCheck[]
  stage:Stage; revision:number; updatedAt:string; decisions:Decision[]
}
export type LedgerState={batch:string; tasks:LedgerTask[]}

export function followUp(cx:Context,c:ResultCell){
  return cx.info.frames.flatMap((f,i)=>f.phase==='after'&&f.step!==null?[{
    step:f.step,start:f.start,end:f.end,delta:c.delta[i],valid:c.validity[i],
    ref:[cx.info.runId,c.id,f.step,'delta'].join('/'),
  }]:[])
}

export function initialLedger(cx:Context):LedgerState{
  const {runId,spec}=cx.info
  const batch=cx.selection
  const prefix=spec.area==='shigu'?'SG':spec.area.toUpperCase()
  const cells=selectCells(cx.rows,{status:'drop'}).sort((a,b)=>a.id.localeCompare(b.id))
  const tasks=cells.map((c,i):LedgerTask=>{
    const search=c.status==='unknown'
    // Later gaps never undo a documented first crossing. Only investigate gaps inside the decision window.
    const gaps=search?followUp(cx,c).filter(p=>p.step<=c.followed&&p.delta===null):[]
    return {
      key:[batch,runId,spec.eventId,c.id,search?'search':'read'].join('|'),
      number:prefix+'-'+String(i+1).padStart(2,'0'),cellId:c.id,job:search?'资料核查员':'遥感判读员',
      owner:'',due:'',source:'',note:'',stage:'草稿',revision:0,updatedAt:'',decisions:[],
      checks:gaps.map(({step,start,end})=>({step,start,end,result:'待查',scene:'',date:'',quality:'',coverage:'',reason:''})),
    }
  })
  return {batch,tasks}
}

export function taskLabel(s:LedgerState,cellId:string){
  const t=s.tasks.find(task=>task.cellId===cellId)
  return t?[t.owner.trim()||t.job,t.stage==='草稿'&&!t.owner.trim()?'待领取':t.stage,t.due].filter(Boolean).join(' · '):'未列入本次会审'
}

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
  let next:LedgerTask={...last,updatedAt,revision}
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
function validTask(t:LedgerTask,expected:LedgerTask){
  if(!t||t.key!==expected.key||t.number!==expected.number||t.cellId!==expected.cellId||t.job!==expected.job||
    !Number.isSafeInteger(t.revision)||t.revision<0||!['草稿','待复核','退回','通过'].includes(t.stage)||
    !textField(t.owner,40)||!textField(t.source,300)||!textField(t.due,10)||!textField(t.note,800)||
    !Array.isArray(t.checks)||t.checks.length!==expected.checks.length||!Array.isArray(t.decisions))return false
  if(!t.checks.every((c,i)=>{
    const p=expected.checks[i]
    return c&&p.step===c.step&&p.start===c.start&&p.end===c.end&&['待查','查无可用资料','有可用资料'].includes(c.result)&&
      textField(c.scene,200)&&textField(c.date,10)&&textField(c.quality,200)&&textField(c.coverage,12)&&textField(c.reason,500)
  }))return false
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
  return expected.tasks.length===s.tasks.length&&expected.tasks.every((task,i)=>validTask(s.tasks[i],task))
}

export function ledgerReady(s:LedgerState){
  return s.tasks.length>0&&s.tasks.every(t=>t.stage==='通过')
}

type Sheet={name:string; widths:number[]; rows:(string|number|null)[][]}
const xml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const letter=(i:number)=>String.fromCharCode(65+i)
const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// Fixed, single-letter columns. Put all user text in inline strings, never formulas.
function worksheet({widths,rows}:Sheet){
  const columns=widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')
  const body=rows.map((row,r)=>{
    const cells=row.map((v,i)=>{
      const ref=letter(i)+(r+1)
      if(v===null)return ''
      const start='<c r="'+ref+'" s="'+(r?1:2)+'"'
      return typeof v==='number'?start+'><v>'+v+'</v></c>':
        start+' t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>'
    }).join('')
    return '<row r="'+(r+1)+'"'+(r?'':' ht="25" customHeight="1"')+'>'+cells+'</row>'
  }).join('')
  return '<worksheet xmlns="'+sheetNS+'"><sheetViews><sheetView workbookViewId="0">'+
    '<pane ySplit="1" xSplit="2" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>'+
    '<cols>'+columns+'</cols><sheetData>'+body+'</sheetData><autoFilter ref="A1:'+letter(widths.length-1)+rows.length+'"/>'+
    '<pageSetup orientation="landscape"/></worksheet>'
}

function workbook(sheets:Sheet[]){
  const files:Record<string,Uint8Array>={}
  const put=(path:string,content:string)=>{files[path]=strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+content)}
  const parts=['workbook','styles',...sheets.map(()=>'worksheet')]
  const paths=['workbook.xml','styles.xml',...sheets.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml')]
  put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+parts.map((p,i)=>
      '<Override PartName="/xl/'+paths[i]+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+
        (p==='workbook'?'sheet.main':p)+'+xml"/>').join('')+'</Types>')
  const relationships=(from:number,to:number)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    parts.slice(from,to).map((_,i)=>{
      const k=from+i
      return '<Relationship Id="rId'+(k+1)+'" Type="'+relNS+'/'+(k?parts[k]:'officeDocument')+'" Target="'+(k?'':'xl/')+paths[k]+'"/>'
    }).join('')+'</Relationships>'
  put('_rels/.rels',relationships(0,1))
  put('xl/_rels/workbook.xml.rels',relationships(1,parts.length))
  put('xl/workbook.xml','<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheets>'+sheets.map((s,i)=>
    '<sheet name="'+s.name+'" sheetId="'+(i+1)+'" r:id="rId'+(i+3)+'"/>').join('')+'</sheets></workbook>')
  put('xl/styles.xml','<styleSheet xmlns="'+sheetNS+'">'+
    '<fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
    '<fill><patternFill patternType="solid"><fgColor rgb="FF105366"/></patternFill></fill></fills>'+
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="3"><xf xfId="0"/><xf xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>'+
    '<xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
  sheets.forEach((s,i)=>put('xl/'+paths[i+2],worksheet(s)))
  return new Uint8Array(zipSync(files,{level:5}))
}

export function ledgerXlsx(cx:Context,state:LedgerState){
  if(!validLedger(cx,state))throw Error('台账与当前试验不符，请重新核对。')
  const {info}=cx
  const tasks:Sheet={name:'会审台账',widths:[12,12,20,16,14,16,12,24,12,15,38,42,14,42,28,10,28,24,42,65],
    rows:[['任务号','林格','原始判据','岗位','领取人','期限','处置','补证状态','雨格','首达期','来源及索引','判读与局限','复核人','复核意见','审批时间 UTC','版本','更新时间 UTC','对照候选','运行号','任务唯一键']]}
  const checks:Sheet={name:'按期补查',widths:[12,12,12,16,16,20,38,32,16,38,16,42,14,14,42],
    rows:[['任务号','林格','随访期','起日','止日','查证结果','检索来源与范围','影像或档案 ID','有效日期','质量掩膜与判读范围','有效覆盖 %','判读依据或排除原因','检索人','复核人','运行号']]}
  const periods:Sheet={name:'逐期依据',widths:[12,12,12,16,16,18,16,19,23,60],
    rows:[['任务号','林格','随访期','起日','止日',info.spec.index+' 同季偏差','有效子格数','累计首次达线','地类或质量变化月','偏差索引']]}
  const reviews:Sheet={name:'复核记录',widths:[12,12,10,15,16,60,28],
    rows:[['任务号','林格','版本','处置','复核人','具体意见','审批时间 UTC']]}
  const meta:Sheet={name:'使用说明',widths:[23,90],
    rows:[['项目','内容'],['样区',info.name],['偏干事件',info.event.start+' 至 '+info.event.end],['批次',state.batch],['运行号',info.runId],
      ['资料版本',info.spec.version],['试验判据',JSON.stringify(info.spec)],['时间窗','按 MOD13Q1 随访期逐格登记，空白偏差代表缺测。'],
      ['独立补证','按实际林格边界核对 Sentinel-2 地表反射率，记录云、阴影、积雪、地类、有效范围、原分辨率和重采样方法。补证单独列示，不填补原缺测。'],
      ['限制','同雨格、林型、坡向和黏粒分组的未下降格仅供对照。查无资料仍可移交检索记录，原判据不变。'],
      ['复核','复核人应与领取人不同。台账只记录处置，不证明现场事实或替代签字。原生回填仍用 17 列 CSV。']]}
  for(const t of state.tasks){
    const c=cx.rows.find(row=>row.id===t.cellId)!
    const d=t.stage==='通过'||t.stage==='退回'?t.decisions.at(-1):undefined
    const control=matchingControls(c,cx.rows)[0]
    tasks.rows.push([t.number,c.id,statusNames[c.status],t.job,t.owner,t.due,t.stage,evidenceLabel(t),c.rainId,c.confirm,
      t.source,t.note,d?.reviewer??'',d?.opinion??'',d?.at??'',t.revision,t.updatedAt,control?.id??'暂无匹配',info.runId,t.key])
    for(const p of followUp(cx,c))periods.rows.push([t.number,c.id,p.step,p.start,p.end,p.delta,p.valid,c.confirm!==null&&p.step>=c.confirm?'已首达':'未确认',c.change,p.ref])
    for(const review of t.decisions)reviews.rows.push([t.number,c.id,review.revision,review.verdict,review.reviewer,review.opinion,review.at])
  }
  const windows=state.tasks.flatMap(t=>t.checks.map(c=>({t,c}))).sort((a,b)=>a.c.step-b.c.step)
  for(const {t,c} of windows)checks.rows.push([t.number,t.cellId,c.step,c.start,c.end,c.result,t.source,c.scene,c.date,c.quality,
    c.coverage?Number(c.coverage):null,c.reason,t.owner,t.stage==='通过'||t.stage==='退回'?t.decisions.at(-1)?.reviewer??'':'',info.runId])
  return workbook([tasks,checks,periods,reviews,meta])
}
