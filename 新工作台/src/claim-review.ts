import {claimModel,claimPromptVersion,parseHints,splitDraft,type ClaimAnalysis,type ClaimKind} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {exact,reviewVersion,services,validFinding,type EvidenceText,type Finding} from '../server/ai-evidence.ts'

export const demoDraft='石鼓南侧的九处受灾林地中，五处已经完全恢复，四处仍在退化，说明本次干旱造成了持续性林损。'
export const decisions=['待审','接受建议','修改','驳回','要求补证'] as const
export type Decision=typeof decisions[number]
type Verdict='支持'|'矛盾'|'证据不足'|'范围不明'
type Citation={id:string;cell:string;frame:number;value:number;valid:number}
type Ruling={decision:Decision;reason:string;replacement:string;reviewer:string;decidedAt:string}
export type ClaimRow=ReturnType<typeof splitDraft>[number]&Ruling&{
  kind:ClaimKind;subject:string;period:string;quantity:number|null;unit:string;negated:boolean;qualifier:string
  verdict:Verdict;gaps:string[];suggestion:string;refs:Citation[]
  ai?:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  finding?:Finding
}
export type ClaimState={
  version:number;draft:string;reviewer:string;rows:ClaimRow[];meta:ClaimAnalysis;promptVersion:string
  runId:string;selection:string;eventId:string;sourceVersion:string;cells:string[];checkedAt:string
}
const emptyRuling:Ruling={decision:'待审',reason:'',replacement:'',reviewer:'',decidedAt:''}
export const rulesOnly:ClaimAnalysis={hints:[],model:null,calls:0,tokens:null,costCny:null,elapsedMs:0,notice:''}
export function initialClaims(cx:Context):ClaimState{
  const {info,selection,visible}=cx
  return {
    runId:info.runId,selection,eventId:info.spec.eventId,sourceVersion:info.spec.version,
    cells:visible.map(c=>c.id).sort(),promptVersion:claimPromptVersion,
    version:1,reviewer:'',rows:[],meta:rulesOnly,checkedAt:'',
    draft:info.runId==='14bd85748b407ac0b91c13b462f01f43'?demoDraft:'',
  }
}
export function claimInputError(draft:string){
  if(draft.length>600||/[\r\n]/.test(draft))return '请每次输入一段，最多 600 字。'
  const parts=splitDraft(draft)
  if(!parts.length||parts.length>24)return '请每次核查 1 至 24 个非空片段。'
  return ''
}
function count(text:string){
  const match=text.match(/(\d+|[零一二两三四五六七八九十百]+)\s*(个?林?格|处|个?地块|片|块)/)
  if(!match)return {quantity:null,unit:''}
  const [_,n,unit]=match
  if(/^\d+$/.test(n))return {quantity:Number(n),unit}
  let quantity=0,digit=0
  for(const c of n.replaceAll('两','二')){
    if(c==='十'||c==='百'){
      quantity+=(digit||1)*(c==='十'?10:100)
      digit=0
    }else digit='零一二三四五六七八九'.indexOf(c)
  }
  return {quantity:quantity+digit,unit}
}
function classify(text:string):ClaimKind{
  if(/导致|造成|引发|归因|所致|致使|因为|因此|使得|证明|致灾|源于|引起|因果|系由|诱发|致林|缘于|归咎|是.*原因|受.*影响/.test(text))return 'causal'
  if(/大部|多数|过半|多半|绝大|大多数|全流域|整个流域|全部|均已|所有|普遍|全区|全县|面积|事件前水平/.test(text))return 'extent'
  if(/受灾|成灾|地块|小班|林损|损毁|灾损|林地/.test(text))return 'unit'
  if(/退化|恶化|未能?恢复|没有恢复|尚未恢复|没恢复|未恢复|仍在下降/.test(text))return 'degrading'
  if(/完全|持续回升|持续恢复|彻底|恢复如初|恢复正常|稳定回升|已恢复|痊愈|复原|恢复到|全面恢复|恢复了/.test(text))return 'complete'
  if(/未定|无法判|缺测|缺口|观测不足|资料不足/.test(text))return 'gap'
  if(/首达|首次.*(?:达|回升)|达线|达到.*线|确认回升|回升线/.test(text))return 'rebound'
  if(/持续降[绿低]|持续下降|持续走低/.test(text))return 'decline'
  if(/纳入|可判|本次复核/.test(text))return 'scope'
  return 'other'
}
function reversal(cx:Context,cell:ResultCell,i:number){
  const frame=cx.info.frames[i]
  return frame.phase==='after'&&cell.confirm!==null&&frame.step!==null&&frame.step>cell.confirm&&
    cell.delta[i]!==null&&cell.delta[i]!< -cx.info.spec.tolerance
}
function evidence(cx:Context,cells:ResultCell[],kind:ClaimKind){
  const refs:Citation[]=[]
  for(const cell of cells){
    const frames=cx.info.frames
    const after=frames.flatMap((f,i)=>f.phase==='after'?[i]:[])
    const periods=kind==='decline'?frames.flatMap((f,i)=>f.phase==='event'?[i]:[])
      :kind==='gap'||kind==='degrading'?after.filter(i=>cell.delta[i]===null)
      :kind==='rebound'||kind==='complete'?after.filter((i,index)=>i===after.at(-1)||reversal(cx,cell,i)||cell.confirm!==null&&index>=cell.confirm-2&&index<=cell.confirm)
      :[frames.findIndex(f=>f.phase==='event')]
    for(const frame of periods){
      if(frame<0||cell.delta[frame]===undefined||cell.validity[frame]===undefined)continue
      const field=kind==='unit'||kind==='causal'||kind==='scope'?'rainId':cell.delta[frame]===null?'validity':'delta'
      refs.push({id:[cx.info.runId,cell.id,frames[frame].start,field].join('/'),cell:cell.id,frame,
        value:field==='rainId'?cell.rainId:field==='validity'?cell.validity[frame]:cell.delta[frame]!,valid:cell.validity[frame]})
    }
  }
  return refs
}
function checkPart(cx:Context,part:ReturnType<typeof splitDraft>[number],outside:boolean,hint?:ClaimKind):ClaimRow{
  const {text}=part,{info,visible}=cx
  const {spec,event,totals}=info
  const local=classify(text)
  // Semantic hints can surface new risks but can never turn an unsupported claim into a supported one.
  const kind=hint&&(local==='other'||['rebound','gap','scope','decline'].includes(local)&&['causal','extent','complete','degrading','unit'].includes(hint))?hint:local
  const codes=[...new Set(text.toUpperCase().match(/R\d+C\d+/g))]
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const names=cx.catalog.areas.filter(a=>text.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  const months=Array.from(text.matchAll(/(\d{4})[-年.](\d{1,2})月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
  const period=months.join(' 至 ')
  const negated=/不|未|无法|没有|并非|否认|非|无|没|从未|尚欠|欠缺|毫无/.test(text)
  const qualifier=text.match(/可能|多数|完全|持续|全部|仍在|疑似|暂时|首次|仅|约/)?.[0]??''
  const subject=codes.join('、')||names.map(a=>a.name).join('、')||text.match(/地块|林地|小班|林格/)?.[0]||''
  const {quantity,unit}=count(text)
  const base={...part,...emptyRuling,kind,subject,period,quantity,unit,negated,qualifier}
  const answer=(verdict:Verdict,issue:string,suggestion:string,cells=source):ClaimRow=>{
    const refs=evidence(cx,cells,kind)
    if(!refs.length)return {...base,verdict:'证据不足',gaps:[issue||'当前选择没有可定位依据。'],suggestion:'',refs}
    return {...base,verdict,gaps:issue?[issue]:[],suggestion,refs}
  }
  if(outside||codes.length&&source.length!==codes.length||names.some(a=>a.area!==spec.area)||
      months.some(m=>m<event.start||m>event.end)&&!codes.length||text.includes(spec.index==='NDVI'?'EVI':'NDVI')){
    return {...base,verdict:'范围不明',gaps:['对象、月份或指标与锁定试验不符。请核对样区和格号后重审。'],refs:[],suggestion:''}
  }
  const steps=[...text.matchAll(/第\s*(\d+)\s*期/g)]
  const step=steps.length===1?Number(steps[0][1]):null
  // Only the first confirmation has a verified step. Overall event outcomes
  // and gaps are not observations tied to a particular follow-up period.
  if(/第.*期/.test(text)&&(kind!=='rebound'||step===null||step<1||!info.frames.some(f=>f.phase==='after'&&f.step===step))){
    return {...base,verdict:'范围不明',gaps:['该期次不在随访窗口内，或不能用于这类断言。请核对期次和判据。'],refs:[],suggestion:''}
  }
  const confirmed=source.filter(c=>c.status==='confirmed')
  const unknown=source.filter(c=>c.status==='unknown')
  const first=confirmed.length+' 格首次达到预设绿度回升线。'
  const missing=unknown.length+' 格因随访缺测暂无法判定。'
  const scope=info.name+' '+event.start+' 至 '+event.end+' 偏干事件中，'+totals.judged+' 个可判林格里有 '+visible.length+' 格持续降绿。'
  const prefix=codes.length?codes.join('、')+' 中有 ':''
  switch(kind){
    case 'causal':return answer('证据不足','历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。','建议补查同期影像，并核对首次回升后的变化。')
    case 'extent':return answer('范围不明','“多数”的分母是什么？地块范围如何对应林格？请定义事件前水平及参照期。',scope)
    case 'unit':return answer('范围不明','遥感林格未对应经营小班，缺少地块边界和受灾认定。',scope)
    case 'complete':{
      const reversed=confirmed.some(c=>info.frames.some((_,i)=>reversal(cx,c,i)))
      return answer(reversed?'矛盾':'证据不足','连续两期达线仅支持首次回升。'+(reversed?'有林格随后再次低于回升线。':'无法确认持续或完全恢复。'),prefix+first,confirmed.length?confirmed:source)
    }
    case 'degrading':return answer('证据不足','随访缺口无法证明未恢复或持续退化。请核查每期有效子格及质量。',unknown.length?prefix+missing:'',unknown.length?unknown:source)
    case 'other':return answer('证据不足','未识别出可核对的断言，请人工核对主语、时段与判据。','')
  }
  const expected=kind==='rebound'?confirmed.length:kind==='gap'?unknown.length:kind==='scope'&&/可判/.test(text)?totals.judged:kind==='scope'&&/纳入/.test(text)?totals.included:source.length
  const cells=kind==='rebound'?confirmed:kind==='gap'?unknown:source
  const suggestion=kind==='rebound'?prefix+first:kind==='gap'?prefix+missing:scope
  const issue=(message:string)=>answer('矛盾',message,suggestion,cells.length?cells:source)
  if(quantity!==null&&quantity!==expected)return issue('原文写 '+quantity+' '+unit+'，锁定范围对应 '+expected+' 格。')
  if(codes.length&&expected!==codes.length)return issue('所指林格的状态与该断言不符。')
  if(step!==null&&confirmed.some(c=>c.confirm!==step))return issue('所指林格的首次达线期次不符。')
  const threshold=text.match(/[−-]\s*\d+\.\d+/)?.[0]
  if(threshold&&/线|阈值/.test(text)&&Number(threshold.slice(1))!==(kind==='decline'?spec.drop:spec.tolerance))return issue('原文阈值与本次试验不一致。')
  // Only assert support for amounts, subjects and predicates we checked.
  // Free-form qualifiers, further figures and unknown places stay with a human.
  const residual=text.replaceAll(info.name,'').replaceAll(spec.index,'').replace(/\s|R\d+C\d+|第\d+期/gi,'')
    .replace(/^(?:其中|本次复核|本次|共|共计|另有|有|纳入|全事件纳入)?(?:\d+|[零一二两三四五六七八九十百]+)(?:个?林?格)?/,'')
    .replace(/^(?:已|于|在|随访|的|为|可判林格中有)/,'')
  const supported={
    rebound:/^(?:首次|已确认|确认)?(?:达到(?:预设)?(?:绿度)?回升线|达线|回升)$|^首达$/,
    gap:/^(?:因)?(?:随访)?缺测(?:暂无法判定|未定|暂时未定)$|^未定$/,
    decline:/^持续(?:降绿|下降)$/,
    scope:/^(?:可判|个可判林格|可判林格|纳入|林格)?$/,
  }
  if(negated&&kind!=='gap'||local==='other'||!codes.length&&quantity===null||!supported[kind].test(residual)){
    return answer('范围不明','请人工核对数量、分母、限定语及否定关系。',suggestion)
  }
  return answer('支持','',suggestion,cells)
}

export function checkClaims(cx:Context,draft:string,meta:ClaimAnalysis=rulesOnly):ClaimRow[]{
  if(claimInputError(draft))return []
  const parts=splitDraft(draft)
  const hints=parseHints(meta.hints,parts.map(p=>p.text))
  const foreign=cx.catalog.areas.some(a=>a.area!==cx.info.spec.area&&draft.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  return parts.map((part,i)=>checkPart(cx,part,foreign,hints?.[i]?.kind))
}

// Keep the rule engine's clauses intact. One sentence can have several independently reviewed clauses.
export function sentenceEvidence(cx:Context,parts:ClaimRow[]):EvidenceText[]{
  const {info,visible}=cx,{event,spec,totals,frames}=info
  const refs=parts.flatMap(p=>p.refs)
  if(!refs.length)return []
  const site=info.name+' '+event.start+' 至 '+event.end
  const items:EvidenceText[]=[
    {id:'summary',text:site+' 偏干事件，'+totals.judged+' 格可判。锁定 '+visible.length+' 格持续降绿，其中 '+
      visible.filter(c=>c.status==='confirmed').length+' 格首次达线，'+visible.filter(c=>c.status==='unknown').length+' 格随访缺测未定。'},
    {id:'criteria',text:spec.index+' 同季偏差连续两期 ≤ -'+spec.drop+' 为持续降绿，连续两期 ≥ -'+spec.tolerance+
      ' 为首次回升。首次达线不代表完全恢复，缺测不能判为退化。'},
  ]
  if(parts.some(p=>p.kind==='causal'||p.kind==='unit'))
    items.push({id:'limits',text:'历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。'})
  const cells=new Map(visible.map(c=>[c.id,c]))
  for(const id of new Set(parts.flatMap(p=>p.text.toUpperCase().match(/R\d+C\d+/g)??[]))){
    const cell=cells.get(id)
    if(!cell)continue
    items.push({id:'event/'+id,text:id+' 在 '+event.start+' 至 '+event.end+(cell.decline!==null?' 持续降绿。':'。')+spec.index+' 同季偏差为 '+
      frames.flatMap((f,i)=>f.phase==='event'?[cell.delta[i]??'缺测']:[]).join('、')+'。'})
  }
  for(const ref of refs){
    if(items.length>=48)break
    if(items.some(e=>e.id===ref.id))continue
    const cell=cells.get(ref.cell)!,frame=frames[ref.frame]
    items.push({id:ref.id,text:ref.cell+' '+frame.start+' 至 '+frame.end+' 雨格 '+cell.rainId+
      '，'+spec.index+' 同季偏差 '+(cell.delta[ref.frame]??'缺测')+'，有效子格 '+ref.valid+'/4。'})
  }
  return items
}

function validAdvice(cx:Context,row:ClaimRow,expected:ClaimRow[]){
  const {ai,finding}=row
  if(ai===undefined)return finding===undefined
  if(!exact(ai,['model','promptVersion','evidenceIds','accepted'])||!services.some(m=>m===ai.model)||
    ai.promptVersion!==reviewVersion||!Array.isArray(ai.evidenceIds)||typeof ai.accepted!=='boolean')return false
  if(finding===undefined)return !ai.evidenceIds.length&&!ai.accepted
  const evidence=sentenceEvidence(cx,expected.filter(r=>r.sentence===row.sentence))
  return validFinding(finding,evidence)&&JSON.stringify(finding.evidenceIds)===JSON.stringify(ai.evidenceIds)&&
    (!ai.accepted||row.decision==='接受建议'||row.decision==='修改'&&row.replacement===finding.rewrite)
}

export function reviewedText(state:ClaimState){
  const sentences=state.rows.flatMap(row=>row.decision==='接受建议'?[row.ai?.accepted?row.finding!.rewrite:row.suggestion]:row.decision==='修改'?[row.replacement.trim()]:[])
  return [...new Set(sentences.filter(Boolean).map(text=>/[。！？.!?]$/.test(text)?text:text.replace(/[，,；;]+$/,'')+'。'))].join('')
}
export function validClaims(cx:Context,value:unknown):boolean{
  if(!value||typeof value!=='object')return false
  const state=value as ClaimState,scope=initialClaims(cx)
  const {version,draft,meta,reviewer,rows,checkedAt}=state
  const sized=(s:string,max:number)=>typeof s==='string'&&s.length<=max
  if(!Number.isSafeInteger(version)||version<1||!sized(draft,600)||!sized(reviewer,60)||!Array.isArray(rows)||
     !meta||!Array.isArray(meta.hints)||!sized(meta.notice,200)||![null,claimModel].includes(meta.model)||
     ![0,1].includes(meta.calls)||!Number.isFinite(meta.elapsedMs)||meta.elapsedMs<0||
     meta.tokens!==null&&!Number.isSafeInteger(meta.tokens)||meta.costCny!==null)return false
  for(const key of ['runId','selection','sourceVersion','eventId','cells','promptVersion'] as const){
    if(JSON.stringify(scope[key])!==JSON.stringify(state[key]))return false
  }
  if(!rows.length)return checkedAt===''&&!meta.hints.length
  if(!Number.isFinite(Date.parse(checkedAt))||meta.hints.length&&(!meta.calls||!meta.model||!parseHints(meta.hints,splitDraft(draft).map(p=>p.text))))return false
  const expected=checkClaims(cx,draft,meta)
  return rows.length===expected.length&&rows.every((row,i)=>{
    if(!row||!decisions.includes(row.decision)||!sized(row.reason,300)||!sized(row.replacement,300)||!sized(row.reviewer,60)||!sized(row.decidedAt,40))return false
    return validAdvice(cx,row,expected)&&(Object.keys(expected[i]) as (keyof ClaimRow)[]).every(key=>Object.hasOwn(emptyRuling,key)||JSON.stringify(row[key])===JSON.stringify(expected[i][key]))
  })
}
export function canIssue(cx:Context,state:ClaimState){
  if(!validClaims(cx,state)||!state.rows.length||!reviewedText(state))return false
  return state.rows.every(row=>{
    if(!row.reviewer.trim()||!row.reason.trim()||!Number.isFinite(Date.parse(row.decidedAt)))return false
    if(row.decision==='驳回')return true
    if(!row.refs.length)return false
    if(row.decision==='接受建议'&&!row.ai?.accepted)return Boolean(row.suggestion)
    const text=row.decision==='接受建议'?row.finding!.rewrite:row.decision==='修改'?row.replacement:''
    if(!text.trim())return false
    const revised=checkClaims(cx,text)
    return revised.length>0&&revised.every(part=>part.verdict==='支持')
  })
}
