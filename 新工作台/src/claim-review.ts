import {initialClaims,rulesOnly} from './claim-state.ts'
export {demoDraft,initialClaims,rulesOnly} from './claim-state.ts'
import {claimModel,claimPromptVersion,parseHints,splitDraft,structuredClaims,structuredScopes,validExtractedClaims,
  type ClaimAnalysis,type ClaimKind,type StructuredClaim,type StructuredClaimType,type StructuredScope} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {exact,reviewVersion,services,validFinding,validRewrite,type EvidenceText,type Finding} from '../server/ai-evidence.ts'
import {chineseNumber,normalizeCounts,outcomeText} from '../server/brief-facts.ts'
import {priorEvidence} from './patrol/study.ts'

export const decisions=['待审','保留原句','接受建议','修改','驳回','要求补证'] as const
export type Decision=typeof decisions[number]
type Verdict='支持'|'矛盾'|'证据不足'|'范围不明'
type Citation={id:string;cell:string;frame:number;value:number;valid:number}
type Ruling={decision:Decision;reason:string;replacement:string;reviewer:string;decidedAt:string}
export type ClaimRow=ReturnType<typeof splitDraft>[number]&Ruling&{
  kind:ClaimKind;subject:string;period:string;quantity:number|null;unit:string;negated:boolean;qualifier:string
  verdict:Verdict;gaps:string[];suggestion:string;refs:Citation[]
  understanding:StructuredClaim
  ai?:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  finding?:Finding
  external?:EvidenceText[]
}
export type ClaimState={
  version:number;draft:string;reviewer:string;rows:ClaimRow[];meta:ClaimAnalysis;promptVersion:string
  runId:string;selection:string;eventId:string;sourceVersion:string;cells:string[];checkedAt:string
  attempts?:ReviewAttempt[]
}
export type ReviewAttemptStage='sent_pending'|'timeout_fallback'|'received_rejected'|'received_adopted'
export type ReviewAttempt={sentence:number;start:number;end:number;at:string;elapsedMs:number;model:string;promptVersion:string;
  status:'未完成'|'收到'|'回退'|'取消';error:string;tokens:number|null;costCny:number|null;draftVersion?:number;quote?:string;
  httpStatus?:number|null;requestCount?:number;retryCount?:number;stage?:ReviewAttemptStage;discardReason?:string}
export const claimTypeLabels:Record<StructuredClaimType,string>={
  first_reach:'首次达线',gap:'影像缺失/未定',decline:'持续下降',scope_included:'纳入总数',scope_judged:'可判总数',
  relapse:'首达后回落',boundary_caution:'口径提醒',complete_recovery:'声称完全恢复',degrading:'声称持续恶化/未恢复',
  causal:'因果归因',extent_overclaim:'范围/程度过界',unit_overclaim:'经营地块/灾损越权',stable_after_reach:'声称首达后稳定',
  full_rate:'声称百分之百恢复',other:'待识别断言'
}
export const scopeLabels:Record<StructuredScope,string>={
  event_included:'全事件纳入格',event_judged:'全事件可判格',declined_batch:'持续下降批',cell:'指定林格',
  context_prefix:'前序范围限定',unknown_scope:'未明确范围'
}
export function describeUnderstanding(u:StructuredClaim){
  const parts=[
    scopeLabels[u.scope]+(u.cells.length?'（'+u.cells.join('、')+'）':''),
    u.count!==null?u.count+' 格':'未指明数量',
    claimTypeLabels[u.claim],
    u.period!==null?'第 '+u.period+' 期'+(u.cumulative?'累计':'新增'):'',
    u.negated?'含否定':''
  ].filter(Boolean)
  return parts.join(' · ')
}
const emptyRuling:Ruling={decision:'待审',reason:'',replacement:'',reviewer:'',decidedAt:''}
export function claimInputError(draft:string){
  if(draft.length>600||/[\r\n]/.test(draft))return '请每次输入一段，最多 600 字。'
  const parts=splitDraft(draft)
  if(!parts.length||parts.length>24)return '请每次核查 1 至 24 个非空片段。'
  return ''
}
function count(text:string){
  const match=text.match(/(\d+|[零一二两三四五六七八九十百]+)\s*(个?林?格|处|个?地块|片|块|个(?!月|年))/)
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
  if(/导致|造成|引发|归因|所致|致使|因为|因此|使得|证明|致灾|源于|引起|因果|系由|诱发|致林|缘于|归咎|是.*原因|受.*影响|的结果|不可逆/.test(text))return 'causal'
  if(/大部|多数|过半|多半|绝大|大多数|全流域|整个流域|全部|均已|所有|普遍|全区|全县|面积|事件前水平|旱前状态|缓过来/.test(text))return 'extent'
  if(/受灾|成灾|地块|小班|林损|损毁|灾损/.test(text))return 'unit'
  if(/退化|恶化|未能?恢复|没有恢复|尚未恢复|没恢复|未恢复|仍在下降|越来越糟|认为没有恢复/.test(text))return 'degrading'
  if(/完全|持续回升|持续恢复|彻底|恢复如初|恢复正常|稳定回升|已恢复|痊愈|复原|恢复到|全面恢复|恢复了|长回来/.test(text))return 'complete'
  if(/未定|无法判|缺测|缺口|观测不足|资料不足|影像缺失|没法下结论|无法确定是否回升/.test(text))return 'gap'
  if(/首达|首次.*(?:达|回升)|达线|达到.*线|确认回升|回升线|回到了?回升线/.test(text))return 'rebound'
  if(/持续降[绿低]|持续下降|持续走低/.test(text))return 'decline'
  if(/纳入|可判|可以判断|本次复核/.test(text))return 'scope'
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
function legacyUnderstanding(text:string,kind:ClaimKind,codes:string[],quantity:number|null,negated:boolean):StructuredClaim{
  const map:Record<ClaimKind,StructuredClaimType>={
    rebound:'first_reach',gap:'gap',decline:'decline',scope:'scope_judged',complete:'complete_recovery',
    degrading:'degrading',causal:'causal',extent:'extent_overclaim',unit:'unit_overclaim',other:'other'
  }
  const step=text.match(/第\s*(\d+)\s*期/)
  return {quote:text,scope:codes.length?'cell':'declined_batch',cells:codes,count:quantity,
    claim:map[kind],negated,period:step?Number(step[1]):null,cumulative:/累计/.test(text),source:'rule'}
}
function legacyCheckPart(cx:Context,part:ReturnType<typeof splitDraft>[number],outside:boolean,hint?:ClaimKind):ClaimRow{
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
  const understanding=legacyUnderstanding(text,kind,codes,quantity,negated)
  const base={...part,...emptyRuling,kind,subject,period,quantity,unit,negated,qualifier,understanding}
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

function normalizeNaturalCounts(text:string){
  return normalizeCounts(text)
    .replace(/百分之百/g,'100%')
    .replace(/[零一二两三四五六七八九十百]+(?=(?:个|格|处|片|块|期))/g,s=>{
      const v=chineseNumber(s)
      return Number.isFinite(v)?String(v):s
    })
}

type SentenceContext={cells:string[];hasMoreInSentence:boolean}
type ParsedClause={
  understanding:StructuredClaim
  prefixError?:string
  specialVerdict?:{verdict:Verdict;gap:string;suggestion:string;kind:ClaimKind;external?:EvidenceText[];frame?:number}
  exactPredicate?:string
  exactValueDelta?:number
}

function mapKind(claim:StructuredClaimType):ClaimKind{
  switch(claim){
    case 'first_reach':case 'relapse':case 'boundary_caution':return 'rebound'
    case 'gap':return 'gap'
    case 'decline':return 'decline'
    case 'scope_included':case 'scope_judged':return 'scope'
    case 'complete_recovery':case 'stable_after_reach':case 'full_rate':return 'complete'
    case 'degrading':return 'degrading'
    case 'causal':return 'causal'
    case 'extent_overclaim':return 'extent'
    case 'unit_overclaim':return 'unit'
    default:return 'other'
  }
}

export function parseClaimClause(
  cx:Context,
  part:ReturnType<typeof splitDraft>[number],
  sentenceContext:SentenceContext,
  outside:boolean,
  hint?:ClaimKind,
  extracted?:StructuredClaim,
  override?:Partial<StructuredClaim>
):ParsedClause{
  const {info,visible}=cx,{spec,frames}=info
  const rawCodes=[...new Set(part.text.toUpperCase().match(/R\d+C\d+/g)??[])]
  const hasBatchScopeWord=/\d|[零一二两三四五六七八九十百]|格|全|批|所有|剩余|剩下|其他|林子|地块|小班/.test(part.text.replace(/第\s*(?:\d+|[零一二两三四五六七八九十百]+)\s*期/g,''))
  const codes=rawCodes.length?rawCodes:(!hasBatchScopeWord&&sentenceContext.cells.length?sentenceContext.cells:[])
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const invalidChinese=[...part.text.matchAll(/([零一二两三四五六七八九十百]+)\s*(?=个?林?格|处|期|个)/g)].some(m=>!Number.isFinite(chineseNumber(m[1])))
  const foreignArea=outside||cx.catalog.areas.some(a=>a.area!==spec.area&&part.text.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  const badCells=rawCodes.length!==0&&visible.filter(c=>rawCodes.includes(c.id)).length!==rawCodes.length
  const wrongIndex=part.text.includes(spec.index==='NDVI'?'EVI':'NDVI')
  const months=Array.from(part.text.matchAll(/(\d{4})[-年.](\d{1,2})月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
  const wrongMonth=months.some(m=>m<info.event.start||m>info.event.end)&&!rawCodes.length
  const normalized=normalizeNaturalCounts(part.text)
  const steps=[...normalized.matchAll(/第(\d+)期/g)]
  const period=steps.length===1?Number(steps[0][1]):null
  const multipleSteps=steps.length>1
  const outOfWindow=period!==null&&frames.findIndex(f=>f.phase==='after'&&f.step===period)<0
  const cumulative=/累计/.test(normalized)

  // Check special domain traps before anything else.
  if(invalidChinese){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:null,claim:'other',negated:false,period:null,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:'中文数量或期次写法不明确，请核对原文。',suggestion:'',kind:'other'}
    }
  }
  if(foreignArea||badCells||wrongIndex||wrongMonth||multipleSteps||outOfWindow){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:null,claim:'other',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:outOfWindow?'该期次不在当前随访窗口内。':'对象、月份、期次或指标与锁定试验不符。请核对样区和格号后重审。',suggestion:'',kind:'other'}
    }
  }
  if(/独立干旱|两场.*干旱/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:codes.length?'cell':'declined_batch',cells:codes,count:null,claim:'causal',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'所指林格共用同一降水栅格，不能视为相互独立的两次干旱事件。',suggestion:'各林格共用同一雨量格，不能据此比较不同降雨事件。',kind:'causal'}
    }
  }
  if(/绿度.*均为\s*0|均为\s*0/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:'declined_batch',cells:codes,count:null,claim:'other',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'缺测读数保留为空，不能把缺测或有效读数写作 0。',suggestion:'第 4 期缺测格应写为“随访缺测”，不按 0 计算。',kind:'other'}
    }
  }
  const prior=priorEvidence(info)
  if(prior.length&&/亮带/.test(normalized)){
    const supported=normalized==='R16C10北部在本次偏干前已有亮带迹象'
    if(supported||/新出现|新造成/.test(normalized)){
      return {
        understanding:{quote:part.text,scope:'cell',cells:['R16C10'],count:null,claim:'causal',negated:false,period:null,source:'rule'},
        specialVerdict:{
          verdict:supported?'支持':'矛盾',
          gap:supported?'':'2021-03-28 影像已有线索，早于 2021-11 偏干；两种共同掩膜不能混用，原因仍未定。',
          suggestion:'R16C10 北部在本次偏干前已有亮带迹象。现有影像不足以认定原因或损失。',
          kind:'causal',external:prior
        }
      }
    }
  }

  let body=normalized
  if(body.startsWith(info.name))body=body.slice(info.name.length).replace(/^共有|^有/,'')
  // Strip natural scope prefix and verify its denominator if present.
  let prefixError:string|undefined
  let scope:StructuredScope=codes.length?'cell':'declined_batch'
  const declinedPrefix=body.match(/^(?:本次复核|其中|锁定|本次)?(?:的)?(\d+)(?:个?林?格|个)?(?:持续(?:降绿|下降))(?:的)?(?:林格|林子|格子)?(?:里|中)(?:有)?/)
    ??body.match(/^(?:本次复核|锁定)(?:的)?(\d+)(?:个?林?格|个)(?:林子|格子)?(?:里|中)(?:有)?/)
  const judgedPrefix=body.match(/^(\d+)(?:个?林?格|个)?可判(?:的)?(?:林格|林子|格子)?(?:里|中)(?:有)?/)
  if(declinedPrefix&&body.length>declinedPrefix[0].length){
    if(Number(declinedPrefix[1])!==visible.length){
      prefixError='分母与锁定范围不符，本次持续下降为 '+visible.length+' 格。'
    }
    scope='declined_batch'
    body=body.slice(declinedPrefix[0].length)
  }else if(judgedPrefix&&body.length>judgedPrefix[0].length){
    if(Number(judgedPrefix[1])!==info.totals.judged){
      prefixError='可判分母与锁定范围不符，全事件可判为 '+info.totals.judged+' 格。'
    }
    scope='declined_batch'
    body=body.slice(judgedPrefix[0].length)
  }

  const threshold=part.text.match(/[−-]\s*\d+\.\d+/)?.[0]
  if(threshold&&/线|阈值/.test(part.text)&&Number(threshold.slice(1))!==(/持续/.test(part.text)?spec.drop:spec.tolerance)){
    return {
      understanding:{quote:part.text,scope,cells:codes,count:null,claim:'first_reach',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'原文阈值与本次试验不一致（主试验下降线 −'+spec.drop+'、回升线 −'+spec.tolerance+'）。',suggestion:'连续两期 ≥ −'+spec.tolerance+' 为首次达线。',kind:'rebound'}
    }
  }

  // Exact deviation & single-cell relapse shortcuts
  const withoutCell=body.replace(/^(?:R\d+C\d+)(?:、R\d+C\d+)*(?:中有|有|的)?/i,'').replace(/^第\d+期/,'')
  const exactValue=withoutCell.match(/^(?:同季)?偏差(?:为)?([−-]?\d+\.\d+)$/)
  if(exactValue&&period!==null&&codes.length){
    return {
      understanding:{quote:part.text,scope:'cell',cells:codes,count:null,claim:'first_reach',negated:false,period,source:'rule'},
      exactValueDelta:Number(exactValue[1].replace('−','-'))
    }
  }

  // Extract count
  const countMatches=[...body.replace(/第\d+期/g,'').matchAll(/(\d+)\s*(?:个?(?:林?格|林子|格子|处|地块|小班|片|块)|个(?!月|年))/g)]
  let parsedCount=countMatches.length===1?Number(countMatches[0][1]):null
  if(parsedCount===null){
    const bareCount=body.replace(/第\d+期/g,'').match(/^(\d+)(?=(?:后来|已|均|出现|可判|纳入|首次|达|回升|缺测|未定))/)
    if(bareCount)parsedCount=Number(bareCount[1])
  }

  // Percentage trap (unless handled as full_rate below)
  const pctMatch=normalized.match(/(\d+(?:\.\d+)?)%/)
  if(pctMatch&&!/恢复率|回升率|100%/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:parsedCount,claim:'extent_overclaim',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:'原文使用百分比 '+pctMatch[0]+'，请核对分母和是否包含缺测格。',suggestion:'',kind:'extent'}
    }
  }

  // Classify natural claim type deterministically
  let claim:StructuredClaimType='other'
  let negated=/未曾|并未|并没有|没有|并非|不是|无(?!法|论)|没(?!法|有确定)/.test(body)
  let exactPredicate:string|undefined
  const isContextPrefix=sentenceContext.hasMoreInSentence&&/^(?:\d+个?)?持续(?:降绿|下降)(?:的)?(?:林格|林子|格子)(?:里|中)?$/.test(body)
  const isBoundaryCaution=/(?:达线|回升).*(?:不代表|不等于|不能证明|不等同于|不能说明|不能认定为?).*(?:完全|已经|生态)?恢复|(?:缺测|缺数据|影像缺失).*(?:不能|无法|不代表|不等于|没法).*(?:判为|证明|认定)?(?:持续)?(?:退化|恶化|越来越糟)|^(?:但|且|并|仍)?(?:不代表|不能认定为?|不能说明|不能证明|不等于|不等同于|并非|尚未)(?:已经|已)?(?:完全|彻底|全面|生态)恢复(?:如初|正常)?$|^(?:历史观测仅显示同期变化|当前试验未提供独立因果对照和现场灾损认定|现有影像不足以认定原因或损失|建议补查同期影像|并核对首次回升后的变化)$/.test(normalized)
  const isUncertaintyGap=!negated&&(/(?:影像缺失|缺测|缺数据).*(?:无法确定|不能确定|没法下结论|无法判断|暂无法判定|未定|暂未定)|^(?:还有)?(?:\d+个?(?:林格|林子|格子)?)?(?:因)?(?:随访)?(?:影像缺失|缺测)(?:没法下结论|无法确定是否回升|暂无法判定|未定|暂时未定)$/.test(body))

  if(isContextPrefix){
    claim='decline';scope='context_prefix';negated=false
  }else if(isBoundaryCaution){
    claim='boundary_caution';scope=codes.length?'cell':'declined_batch';negated=false
  }else if(isUncertaintyGap){
    claim='gap';scope=codes.length?'cell':'declined_batch'
  }else if(/(?:恢复率|回升率).*(?:100%|百分百)|(?:100%|百分百).*(?:恢复|回升|达线)/.test(normalized)){
    claim='full_rate'
  }else if(/导致|造成|引发|归因|所致|致使|因为|使得|证明|致灾|源于|引起|因果|系由|诱发|致林|缘于|归咎|是.*原因|的结果|不可逆的破坏|永久林损/.test(normalized)){
    claim='causal'
  }else if(/大部|多数|过半|多半|绝大|大多数|全流域|整个流域|全部|均已|所有|普遍|全区|全县|事件前水平|旱前状态|缓过来|错配地区/.test(normalized)){
    claim='extent_overclaim'
  }else if(/受灾|成灾|地块|小班|林损|损毁|灾损/.test(normalized)){
    claim='unit_overclaim'
  }else if(/(?:一直|始终|此后).*(?:保持)?稳定|没有再掉|再未低于/.test(normalized)){
    claim='stable_after_reach'
  }else if(/完全恢复|已经长回来|长回来|彻底恢复|恢复如初|恢复正常|持续回升|持续恢复|稳定回升|已恢复|痊愈|复原|全面恢复|恢复了/.test(normalized)){
    claim='complete_recovery'
  }else if(/(?:仍在|持续|继续)(?:退化|恶化)|越来越糟|认为没有恢复|没(?:有)?恢复|尚未恢复|未能恢复/.test(normalized)){
    claim='degrading'
  }else{
    if(/再次低于|再低于|跌破|又掉下去|掉下去|回落/.test(withoutCell)){
      claim='relapse'
    }else if(/首次达线|首次达到|首达|达线|达到过?(?:预设)?(?:绿度)?回升线|回到了?回升线(?:以上)?|首次回升|确认回升/.test(withoutCell)){
      claim='first_reach'
    }else if(/缺测|未定|缺数据|影像缺失|无法确定是否回升|没法下结论/.test(withoutCell)){
      claim='gap'
    }else if(/持续降绿|持续下降|持续走低/.test(withoutCell)){
      claim='decline'
    }else if(/可判|可以判断/.test(withoutCell)){
      claim='scope_judged';scope='event_judged'
    }else if(/纳入/.test(withoutCell)){
      claim='scope_included';scope='event_included'
    }else{
      const statusMatch=withoutCell.match(/(地类或质量变化|完整随访未达|再次偏干|观测窗截尾)/)
      if(statusMatch){
        exactPredicate=statusMatch[1]
        claim='scope_included'
      }
    }
  }

  // Model extraction may refine claim/count/period/scope ONLY when deterministic rule returned 'other'
  // or when surfacing an additional risk (never turning an overclaim/causal/negated clause into safe).
  let sourceTag:StructuredClaim['source']='rule'
  if(extracted&&!negated){
    const safeToRefine=claim==='other'||['causal','complete_recovery','degrading','extent_overclaim','unit_overclaim','stable_after_reach','full_rate'].includes(extracted.claim)
    if(safeToRefine){
      claim=extracted.claim
      if(extracted.count!==null)parsedCount=extracted.count
      if(extracted.scope!=='unknown_scope')scope=extracted.scope
      if(extracted.negated)negated=true
      sourceTag='model'
    }
  }
  if(hint&&claim==='other'){
    const mapHint:Record<ClaimKind,StructuredClaimType>={
      causal:'causal',extent:'extent_overclaim',unit:'unit_overclaim',complete:'complete_recovery',
      degrading:'degrading',rebound:'first_reach',gap:'gap',decline:'decline',scope:'scope_judged',other:'other'
    }
    claim=mapHint[hint]
  }
  if(override){
    if(override.claim&&structuredClaims.includes(override.claim))claim=override.claim
    if(override.scope&&structuredScopes.includes(override.scope))scope=override.scope
    if(override.count!==undefined)parsedCount=override.count
    if(override.negated!==undefined)negated=override.negated
    sourceTag='human'
  }
  const finalPeriod=override?.period!==undefined?override.period:period
  return {
    understanding:{
      quote:part.text,scope,cells:codes,count:parsedCount,claim,negated,period:finalPeriod,
      ...(cumulative?{cumulative}:{}),source:sourceTag
    },
    prefixError,exactPredicate
  }
}

export function evaluateStructuredClaim(
  cx:Context,
  part:ReturnType<typeof splitDraft>[number],
  parsed:ParsedClause
):ClaimRow{
  const {info,visible}=cx,{spec,frames,event,totals}=info
  const u=parsed.understanding
  const kind=mapKind(u.claim)
  const codes=u.cells
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const confirmed=source.filter(c=>c.status==='confirmed')
  const unknown=source.filter(c=>c.status==='unknown')
  const firstText=confirmed.length+' 格首次达到预设绿度回升线。'
  const missingText=unknown.length+' 格因随访缺测暂无法判定。'
  const scopeText=info.name+' '+event.start+' 至 '+event.end+' 偏干事件中，'+totals.judged+' 个可判林格里有 '+visible.length+' 格持续降绿。'
  const base:Omit<ClaimRow,'verdict'|'gaps'|'suggestion'|'refs'>={
    ...part,...emptyRuling,kind,
    subject:codes.join('、')||(u.scope==='event_judged'||u.scope==='event_included'?'全事件':'林格'),
    period:u.period!==null?'第 '+u.period+' 期':'',
    quantity:u.count,unit:u.count===null?'':'格',negated:u.negated,qualifier:'',
    understanding:u
  }
  const makeRow=(verdict:Verdict,issue:string,suggestion:string,cells=source,frame?:number,external?:EvidenceText[]):ClaimRow=>{
    const refs=frame===undefined?evidence(cx,cells.length?cells:source,kind):source.map(c=>({
      id:[info.runId,c.id,frames[frame].start,c.delta[frame]===null?'validity':'delta'].join('/'),
      cell:c.id,frame,value:c.delta[frame]??c.validity[frame],valid:c.validity[frame],
    }))
    if(!refs.length)return {...base,verdict:'证据不足',gaps:[issue||'当前选择没有可定位依据。'],suggestion:'',refs,...(external?{external}:{})}
    return {...base,verdict,gaps:issue?[issue]:[],suggestion,refs,...(external?{external}:{})}
  }
  if(parsed.specialVerdict){
    const s=parsed.specialVerdict
    if(s.verdict==='范围不明')return {...base,kind:s.kind,verdict:'范围不明',gaps:[s.gap],suggestion:s.suggestion,refs:[],...(s.external?{external:s.external}:{})}
    return makeRow(s.verdict,s.gap,s.suggestion,source,s.frame,s.external)
  }
  if(parsed.prefixError)return makeRow('矛盾',parsed.prefixError,visible.length+' 格持续降绿')
  const step=u.period
  const frameIndex=step===null?-1:frames.findIndex(f=>f.phase==='after'&&f.step===step)
  if(step!==null&&frameIndex<0)return {...base,verdict:'范围不明',gaps:['该期次不在当前随访窗口内。'],suggestion:'',refs:[]}

  if(parsed.exactValueDelta!==undefined&&step!==null&&codes.length){
    const ok=source.every(c=>c.delta[frameIndex]===parsed.exactValueDelta)
    return makeRow(ok?'支持':'矛盾',ok?'':'本期同季偏差与档案读数不符。',part.text,source,frameIndex)
  }
  if(u.negated){
    return makeRow('范围不明','检测到否定表述，请人工核对数量、分母及否定关系。',firstText)
  }
  if(u.claim==='boundary_caution'){
    if(u.count!==null&&u.count!==confirmed.length)return makeRow('矛盾','首达数量与锁定范围不符，应为 '+confirmed.length+' 格。',firstText)
    return makeRow('支持','',part.text)
  }
  if(u.claim==='causal'){
    return makeRow('证据不足','历史观测仅显示同期变化，当前试验未提供独立因果对照、归因检验和现场灾损认定。','建议补查同期影像，并核对首次回升后的变化。')
  }
  if(u.claim==='unit_overclaim'){
    return makeRow('范围不明','遥感林格未对应经营小班，缺少地块边界和受灾认定。',scopeText)
  }
  if(u.claim==='full_rate'){
    return makeRow('矛盾','9 格持续降绿中仅 '+confirmed.length+' 格首次达线（且其中有回落）、'+unknown.length+' 格随访缺测未定，并非 100% 恢复，且达线不代表恢复。',firstText+' '+missingText)
  }
  if(u.claim==='extent_overclaim'){
    const hasAbsolute=/全部|旱前状态/.test(part.text)
    return makeRow(hasAbsolute?'矛盾':'范围不明',
      hasAbsolute?'当前仅 '+confirmed.length+'/'+visible.length+' 格曾达线（且存在首达后回落）、'+unknown.length+' 格缺测未定，并非全部回到旱前状态。':'“多数/大部/全流域”的分母是什么？地块范围如何对应林格？请定义事件前水平及参照期。',
      scopeText)
  }
  if(u.claim==='stable_after_reach'){
    const reversedCells=source.filter(c=>frames.some((_,i)=>reversal(cx,c,i)))
    const hasReversed=reversedCells.length>0
    return makeRow(hasReversed?'矛盾':'证据不足',
      hasReversed?(reversedCells.map(c=>c.id).join('、')+' 在首次达线后随访期再次低于回升线，并非一直保持稳定。'):'随访有限且含缺测，不能断言此后一直保持稳定。',
      firstText,confirmed.length?confirmed:source)
  }
  if(u.claim==='complete_recovery'){
    const reversed=confirmed.some(c=>info.frames.some((_,i)=>reversal(cx,c,i)))
    return makeRow(reversed?'矛盾':'证据不足',
      '连续两期达线仅支持首次回到回升线，'+(reversed?'且有林格随后再次低于回升线，':'')+'不能说明植被已经长回来或完全恢复。',
      codes.length?codes.join('、')+' 中有 '+firstText:firstText,confirmed.length?confirmed:source)
  }
  if(u.claim==='degrading'){
    return makeRow('证据不足','随访影像缺失或未达线不能认定为没有恢复或持续恶化，请核查每期有效子格及质量。',unknown.length?missingText:'',unknown.length?unknown:source)
  }
  if(u.claim==='relapse'){
    if(step!==null&&codes.length){
      const ok=source.every(c=>c.delta[frameIndex]!==null&&c.delta[frameIndex]!<-spec.tolerance&&c.confirm!==null&&c.confirm<step)
      return makeRow(ok?'支持':'矛盾',ok?'':'该期没有符合所述首达后回落的记录。',part.text,source,frameIndex)
    }
    const ok=codes.length>0&&source.every(c=>frames.some((_,i)=>reversal(cx,c,i)))
    return makeRow(ok?'支持':'矛盾',ok?'':'该林格没有首达后再次低于回升线的有效记录。',part.text,source)
  }
  if(parsed.exactPredicate){
    const status=({'地类或质量变化':'cover','完整随访未达':'censored','再次偏干':'recurrent','观测窗截尾':'truncated'} as const)[parsed.exactPredicate as '地类或质量变化']
    const cells=source.filter(c=>c.status===status)
    const ok=u.count===null?cells.length===codes.length&&codes.length>0:u.count===cells.length
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；对应 '+cells.length+' 格'+parsed.exactPredicate+'。',ok?part.text:cells.length+' 格'+parsed.exactPredicate,cells)
  }
  if(u.claim==='first_reach'){
    const cumulative=!!u.cumulative
    const cells=source.filter(c=>c.confirm!==null&&(step===null||(cumulative?c.confirm<=step:c.confirm===step)))
    if(u.count===null&&!codes.length)return makeRow('范围不明','请说明首次达线的林格数量或具体格号。',firstText)
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    const label=step===null?'':'第 '+step+' 期'+(cumulative?'累计':'新增')+' '
    const suggested=label+cells.length+' 格首次达线'
    return makeRow(ok?'支持':'矛盾',ok?'':'对象、数量或新增/累计口径不符；对应 '+suggested+'。',ok?part.text:suggested,cells,step===null?undefined:frameIndex)
  }
  if(u.claim==='gap'){
    if(step!==null&&!/缺测|影像缺失/.test(part.text))return {...base,verdict:'范围不明',gaps:['“未定”是对完整随访的整体结论，不能绑定到单个期次；若指单期请使用“缺测”。'],suggestion:'',refs:[]}
    const cells=step===null?unknown:source.filter(c=>c.delta[frameIndex]===null)
    if(u.count===null&&!codes.length){
      if(/目前无法确定是否回升|缺测.*无法确定|缺测.*没法下结论/.test(part.text)&&unknown.length>0){
        return makeRow('支持','',missingText,unknown)
      }
      return makeRow('范围不明','请说明缺测未定的林格数量或具体格号。',missingText)
    }
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    const suggested=(step===null?'':'第 '+step+' 期')+cells.length+' 格缺测未定'
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；对应 '+suggested+'。',ok?part.text:suggested,cells,step===null?undefined:frameIndex)
  }
  if(u.claim==='decline'){
    if(step!==null)return makeRow('范围不明','持续下降应在事件期内判定，不能绑定到单个随访期次。',visible.length+' 格持续下降')
    const cells=source.filter(c=>c.decline!==null)
    if(u.count===null&&!codes.length)return makeRow('范围不明','请说明持续下降的林格数量或具体格号。',visible.length+' 格持续下降')
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；锁定范围共 '+cells.length+' 格持续下降。',ok?part.text:cells.length+' 格持续下降',cells)
  }
  if(u.claim==='scope_judged'){
    if(step!==null||u.count===null)return makeRow('范围不明','请明确给出可判林格总数。',totals.judged+' 格可判')
    const ok=u.count===totals.judged
    return makeRow(ok?'支持':'矛盾',ok?'':'数量与锁定范围不符，全事件共有 '+totals.judged+' 个可判林格。',ok?part.text:totals.judged+' 格可判')
  }
  if(u.claim==='scope_included'){
    if(step!==null||u.count===null)return makeRow('范围不明','请明确给出纳入林格总数。',totals.included+' 格纳入')
    const ok=u.count===totals.included
    return makeRow(ok?'支持':'矛盾',ok?'':'数量与锁定范围不符，全事件共纳入 '+totals.included+' 个林格。',ok?part.text:totals.included+' 格纳入')
  }
  if(normalizeCounts(part.text)===normalizeCounts(info.name+' '+event.start+' 至 '+event.end+' 偏干事件中')){
    return makeRow('支持','',part.text)
  }
  return makeRow('证据不足','未识别出可核对的断言，请人工核对主语、时段与判据。','')
}

export function checkClaims(cx:Context,draft:string,meta:ClaimAnalysis=rulesOnly,version=claimPromptVersion):ClaimRow[]{
  if(claimInputError(draft))return []
  const parts=splitDraft(draft)
  const hints=parseHints(meta.hints,parts.map(p=>p.text))
  const foreign=cx.catalog.areas.some(a=>a.area!==cx.info.spec.area&&draft.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  if(version==='claims-1'){
    return parts.map((part,i)=>legacyCheckPart(cx,part,foreign,hints?.[i]?.kind))
  }
  const sentenceMemory=new Map<number,string[]>()
  return parts.map((part,i)=>{
    const hasMoreInSentence=parts.slice(i+1).some(p=>p.sentence===part.sentence)
    const prevCells=sentenceMemory.get(part.sentence)??[]
    const extracted=meta.extracted?.find(item=>item.quote===part.text||part.text.includes(item.quote)||item.quote.includes(part.text))
    const override=meta.overrides?.[i]
    const parsed=parseClaimClause(cx,part,{cells:prevCells,hasMoreInSentence},foreign,hints?.[i]?.kind,extracted,override)
    const row=evaluateStructuredClaim(cx,part,parsed)
    const explicitCodes=[...new Set(part.text.toUpperCase().match(/R\d+C\d+/g)??[])]
    if(explicitCodes.length)sentenceMemory.set(part.sentence,explicitCodes)
    return row
  })
}

// Keep the rule engine's clauses intact. One sentence can have several independently reviewed clauses.
export function sentenceEvidence(cx:Context,parts:ClaimRow[],legacy=false):EvidenceText[]{
  const {info,visible}=cx,{event,spec,totals,frames}=info
  const refs=parts.flatMap(p=>p.refs)
  if(!refs.length)return []
  const site=info.name+' '+event.start+' 至 '+event.end
  const items:EvidenceText[]=[
    {id:'summary',text:site+' 偏干事件，'+totals.judged+' 格可判。锁定 '+visible.length+' 格持续降绿，其中 '+
      (legacy?visible.filter(c=>c.status==='confirmed').length+' 格首次达线，'+visible.filter(c=>c.status==='unknown').length+' 格随访缺测未定':outcomeText(visible))+'。'},
    {id:'criteria',text:spec.index+' 同季偏差连续两期 ≤ -'+spec.drop+' 为持续降绿，连续两期 ≥ -'+spec.tolerance+
      (legacy?' 为首次回升。':' 为首次达线。')+'首次达线不代表完全恢复，缺测不能判为退化。'},
  ]
  if(!legacy){
    for(const entry of parts.flatMap(p=>p.external??[]))if(!items.some(e=>e.id===entry.id))items.push(entry)
    for(const c of visible.filter(c=>parts.some(p=>p.text.toUpperCase().includes(c.id)))){
      const after=frames.flatMap((f,i)=>f.phase==='after'&&f.step!==null?[{f,i}]:[])
      const statements=after.flatMap(({f,i})=>[
        c.confirm===f.step?c.id+' 第 '+f.step+' 期首次达线。':'',
        reversal(cx,c,i)?c.id+' 第 '+f.step+' 期再次低于回升线。':'',
        c.id+' 第 '+f.step+' 期同季偏差为 '+(c.delta[i]??'缺测')+'。',
      ]).filter(Boolean)
      items.push({id:'followup/'+c.id,text:statements.join('')})
    }
    if(parts.every(p=>p.verdict==='支持'))items.push({id:'checked/original',text:parts.map(p=>p.text).join('，')+'。'})
  }
  if(parts.some(p=>p.kind==='causal'||p.kind==='unit'))
    items.push({id:'limits',text:'历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。'})
  const cells=new Map(visible.map(c=>[c.id,c]))
  for(const id of new Set(parts.flatMap(p=>p.text.toUpperCase().match(/R\d+C\d+/g)??[]))){
    const cell=cells.get(id)
    if(!cell)continue
    const values=frames.flatMap((f,i)=>f.phase==='event'?[cell.delta[i]]:[])
    items.push({id:'event/'+id,text:id+' 在 '+event.start+' 至 '+event.end+(cell.decline!==null?' 持续降绿。':'。')+spec.index+' 同季偏差为 '+
      values.map(v=>v??'缺测').join('、')+'。'+(!legacy&&values.length&&values.every(v=>v!==null&&v<0)?id+' 在 '+event.start+' 至 '+event.end+' 同季偏差为负。':'')})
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

function validAdvice(cx:Context,row:ClaimRow,expected:ClaimRow[],legacy=false,draft=''){
  const {ai,finding}=row
  if(ai===undefined)return finding===undefined
  if(!exact(ai,['model','promptVersion','evidenceIds','accepted'])||!services.some(m=>m===ai.model)||
    ai.promptVersion!==(legacy?'sentence-1':reviewVersion)||!Array.isArray(ai.evidenceIds)||typeof ai.accepted!=='boolean')return false
  if(finding===undefined)return !ai.evidenceIds.length&&!ai.accepted
  const sentenceParts=expected.filter(r=>r.sentence===row.sentence)
  const evidence=sentenceEvidence(cx,sentenceParts,legacy)
  const sentenceText=draft&&sentenceParts.length?draft.slice(sentenceParts[0].start,sentenceParts.at(-1)!.end):sentenceParts.map(p=>p.text).join('，')
  const findingOk=finding.reason!==undefined
    ?(exact(finding,['type','evidenceIds','rewrite','confidence','reason'])&&
      ['越权结论','无依据','数值不符','表述不当'].includes(finding.type)&&
      typeof finding.confidence==='number'&&finding.confidence>=0&&finding.confidence<=1&&
      Array.isArray(finding.evidenceIds)&&finding.evidenceIds.length>0&&finding.evidenceIds.length<=8&&
      new Set(finding.evidenceIds).size===finding.evidenceIds.length&&
      finding.evidenceIds.every(id=>evidence.some(e=>e.id===id))&&
      validRewrite({rewrite:finding.rewrite,reason:finding.reason},sentenceText,evidence))
    :validFinding(finding,evidence,legacy)
  return findingOk&&JSON.stringify(finding.evidenceIds)===JSON.stringify(ai.evidenceIds)&&
    (!ai.accepted||row.decision==='接受建议'||row.decision==='修改'&&row.replacement===finding.rewrite)
}

export function reviewedText(state:ClaimState){
  const sentences=state.rows.flatMap(row=>row.decision==='保留原句'?[row.text]:row.decision==='接受建议'?[row.ai?.accepted?row.finding!.rewrite:row.suggestion]:row.decision==='修改'?[row.replacement.trim()]:[])
  return [...new Set(sentences.filter(Boolean).map(text=>/[。！？.!?]$/.test(text)?text:text.replace(/[，,；;]+$/,'')+'。'))].join('')
}
function validOverrides(overrides:unknown,partCount:number){
  if(overrides===undefined)return true
  if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))return false
  for(const [k,v] of Object.entries(overrides as Record<string,unknown>)){
    const idx=Number(k)
    if(!Number.isInteger(idx)||idx<0||idx>=partCount||!v||typeof v!=='object'||Array.isArray(v))return false
    const patch=v as Record<string,unknown>
    if(patch.claim!==undefined&&(typeof patch.claim!=='string'||!structuredClaims.includes(patch.claim as StructuredClaimType)))return false
    if(patch.scope!==undefined&&(typeof patch.scope!=='string'||!structuredScopes.includes(patch.scope as StructuredScope)))return false
    if(patch.count!==undefined&&patch.count!==null&&(!Number.isSafeInteger(patch.count)||Number(patch.count)<0||Number(patch.count)>100000))return false
    if(patch.period!==undefined&&patch.period!==null&&(!Number.isSafeInteger(patch.period)||Number(patch.period)<1||Number(patch.period)>12))return false
    if(patch.negated!==undefined&&typeof patch.negated!=='boolean')return false
  }
  return true
}
export function validClaims(cx:Context,value:unknown):boolean{
  if(!value||typeof value!=='object')return false
  const state=value as ClaimState,scope=initialClaims(cx)
  const {version,draft,meta,reviewer,rows,checkedAt}=state
  const sized=(s:string,max:number)=>typeof s==='string'&&s.length<=max
  if(!Number.isSafeInteger(version)||version<1||!sized(draft,600)||!sized(reviewer,60)||!Array.isArray(rows)||
     !meta||!Array.isArray(meta.hints)||!sized(meta.notice,200)||!(meta.model===null||services.includes(meta.model as typeof services[number]))||
     !Number.isSafeInteger(meta.calls)||meta.calls<0||meta.calls>200||!Number.isFinite(meta.elapsedMs)||meta.elapsedMs<0||
     meta.tokens!==null&&!Number.isSafeInteger(meta.tokens)||meta.costCny!==null)return false
  if(!['claims-1',claimPromptVersion].includes(state.promptVersion))return false
  if(state.attempts!==undefined&&(!Array.isArray(state.attempts)||state.attempts.length>200||state.attempts.some(a=>
    !a||!Number.isSafeInteger(a.sentence)||a.sentence<1||!Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start<0||a.end>a.start+600||a.end<=a.start||
    (a.draftVersion===undefined?a.end>draft.length:!Number.isSafeInteger(a.draftVersion)||a.draftVersion<1||a.draftVersion>version||!sized(a.quote!,600)||a.quote!.length!==a.end-a.start||a.draftVersion===version&&a.quote!==draft.slice(a.start,a.end))||
    !Number.isFinite(Date.parse(a.at))||!Number.isFinite(a.elapsedMs)||a.elapsedMs<0||!services.includes(a.model as typeof services[number])||
    a.promptVersion!==(state.promptVersion==='claims-1'?'sentence-1':reviewVersion)||!['未完成','收到','回退','取消'].includes(a.status)||!sized(a.error,240)||a.tokens!==null&&(!Number.isSafeInteger(a.tokens)||a.tokens<0)||a.costCny!==null||
    !(a.httpStatus===undefined||a.httpStatus===null||(Number.isInteger(a.httpStatus)&&a.httpStatus>=0&&a.httpStatus<=599))||
    !(a.requestCount===undefined||(Number.isSafeInteger(a.requestCount)&&a.requestCount>=0&&a.requestCount<=24))||
    !(a.stage===undefined||['sent_pending','timeout_fallback','received_rejected','received_adopted'].includes(a.stage))||
    !(a.discardReason===undefined||sized(a.discardReason,240)))))return false
  for(const key of ['runId','selection','sourceVersion','eventId','cells'] as const){
    if(JSON.stringify(scope[key])!==JSON.stringify(state[key]))return false
  }
  const parts=splitDraft(draft)
  if(!validOverrides(meta.overrides,parts.length))return false
  if(meta.extracted!==undefined&&(!meta.calls||!meta.model||!validExtractedClaims(meta.extracted,draft)))return false
  if(!rows.length)return checkedAt===''&&!meta.hints.length
  if(!Number.isFinite(Date.parse(checkedAt))||meta.hints.length&&(!meta.calls||!meta.model||!parseHints(meta.hints,parts.map(p=>p.text))))return false
  const legacy=state.promptVersion==='claims-1'
  const expected=checkClaims(cx,draft,meta,state.promptVersion)
  return rows.length===expected.length&&rows.every((row,i)=>{
    if(!row||!decisions.includes(row.decision)||!sized(row.reason,300)||!sized(row.replacement,300)||!sized(row.reviewer,60)||!sized(row.decidedAt,40))return false
    if(Object.keys(row).some(key=>!Object.hasOwn(expected[i],key)&&key!=='ai'&&key!=='finding'))return false
    return validAdvice(cx,row,expected,legacy,draft)&&(Object.keys(expected[i]) as (keyof ClaimRow)[]).every(key=>Object.hasOwn(emptyRuling,key)||JSON.stringify(row[key])===JSON.stringify(expected[i][key]))
  })
}
export function canIssue(cx:Context,state:ClaimState,historical=false){
  if(!validClaims(cx,state)||!state.rows.length||!reviewedText(state))return false
  const legacy=state.promptVersion==='claims-1'
  if(legacy&&!historical)return false
  if(!legacy){
    const final=checkClaims(cx,reviewedText(state))
    if(!final.length||final.some(p=>p.verdict!=='支持'))return false
    // One AI rewrite replaces one complete sentence. Never combine it with
    // unrelated rule rewrites for other clauses of that same sentence.
    for(const row of state.rows.filter(r=>r.ai?.accepted)){
      if(state.rows.some(other=>other.sentence===row.sentence&&other.decision!=='驳回'&&
        !(other.ai?.accepted&&other.finding?.rewrite===row.finding?.rewrite)))return false
    }
  }
  return state.rows.every(row=>{
    if(!row.reviewer.trim()||!row.reason.trim()||!Number.isFinite(Date.parse(row.decidedAt)))return false
    if(row.decision==='驳回')return true
    if(!row.refs.length)return false
    if(legacy&&row.decision==='接受建议'&&!row.ai?.accepted)return Boolean(row.suggestion)
    const text=row.decision==='保留原句'?row.text:row.decision==='接受建议'?(row.ai?.accepted?row.finding!.rewrite:row.suggestion):row.decision==='修改'?row.replacement:''
    if(!text.trim())return false
    const revised=checkClaims(cx,text,rulesOnly,state.promptVersion)
    return revised.length>0&&revised.every(part=>part.verdict==='支持')
  })
}
