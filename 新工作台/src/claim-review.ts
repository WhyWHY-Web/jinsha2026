import {initialClaims,rulesOnly} from './claim-state.ts'
export {demoDraft,initialClaims,rulesOnly} from './claim-state.ts'
import {claimModel,claimPromptVersion,parseHints,splitDraft,type ClaimAnalysis,type ClaimKind} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {exact,reviewVersion,services,validFinding,type EvidenceText,type Finding} from '../server/ai-evidence.ts'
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
  ai?:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  finding?:Finding
  external?:EvidenceText[]
}
export type ClaimState={
  version:number;draft:string;reviewer:string;rows:ClaimRow[];meta:ClaimAnalysis;promptVersion:string
  runId:string;selection:string;eventId:string;sourceVersion:string;cells:string[];checkedAt:string
  attempts?:ReviewAttempt[]
}
export type ReviewAttempt={sentence:number;start:number;end:number;at:string;elapsedMs:number;model:string;promptVersion:string;
  status:'未完成'|'收到'|'回退'|'取消';error:string;tokens:number|null;costCny:number|null;draftVersion?:number;quote?:string}
const emptyRuling:Ruling={decision:'待审',reason:'',replacement:'',reviewer:'',decidedAt:''}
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

function checkPart(cx:Context,part:ReturnType<typeof splitDraft>[number],outside:boolean,hint?:ClaimKind):ClaimRow{
  const old=legacyCheckPart(cx,part,outside,hint)
  if([...part.text.matchAll(/([零一二两三四五六七八九十百]+)\s*(?=个?林?格|处|期)/g)].some(m=>!Number.isFinite(chineseNumber(m[1]))))
    return {...old,verdict:'范围不明',gaps:['中文数量或期次写法不明确，请核对原文。'],suggestion:''}
  const {info,visible}=cx,{spec,frames}=info
  const codes=[...new Set(part.text.toUpperCase().match(/R\d+C\d+/g))]
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  if(outside||codes.length!==0&&codes.length!==source.length||
    cx.catalog.areas.some(a=>a.area!==spec.area&&part.text.includes(a.name.replace(/([东西南北]侧|样区)$/, '')))||
    part.text.includes(spec.index==='NDVI'?'EVI':'NDVI'))return old
  const original=normalizeCounts(part.text)
  let text=original
  if(text.startsWith(info.name))text=text.slice(info.name.length).replace(/^共有|^有/,'')
  const result=(kind:ClaimKind,ok:boolean,issue:string,suggestion=part.text,cells=source,frame?:number):ClaimRow=>({
    ...old,kind,verdict:ok?'支持':'矛盾',gaps:ok?[]:[issue],suggestion,
    refs:frame===undefined?evidence(cx,cells.length?cells:source,kind):source.map(c=>({
      id:[info.runId,c.id,frames[frame].start,c.delta[frame]===null?'validity':'delta'].join('/'),
      cell:c.id,frame,value:c.delta[frame]??c.validity[frame],valid:c.validity[frame],
    })),
  })
  const scoped=text.match(/^本次复核的?(\d+)格中(?:有)?/)
    ??text.match(/^(\d+)个?可判林格(?:里|中)有/)
  if(scoped){
    const expected=text.startsWith('本次')?visible.length:info.totals.judged
    if(+scoped[1]!==expected)return result('scope',false,'分母与锁定范围不符。',expected+' 格'+(text.startsWith('本次')?'持续降绿':'可判'))
    text=text.slice(scoped[0].length)
  }
  if(original===normalizeCounts(info.name+' '+info.event.start+' 至 '+info.event.end+' 偏干事件中'))
    return result('scope',true,'')
  const prior=priorEvidence(info)
  if(prior.length&&/亮带/.test(text)){
    const supported=text==='R16C10北部在本次偏干前已有亮带迹象'
    if(supported||/新出现|新造成/.test(text))return {...result('causal',supported,
      '2021-03-28 影像已有线索，早于 2021-11 偏干；两种共同掩膜不能混用，原因仍未定。',
      'R16C10 北部在本次偏干前已有亮带迹象。现有影像不足以认定原因或损失。',source),external:prior}
  }
  if(/^(?:(\d+)格)?首次达线(?:不代表|不等于|不能证明)(?:完全|持续|生态)恢复$/.test(text)){
    const n=text.match(/^(\d+)格/)
    return result('rebound',!n||+n[1]===source.filter(c=>c.confirm!==null).length,'首达数量与锁定范围不符。')
  }
  if(/^(?:缺测|随访缺测|缺数据)(?:不能|无法|不代表|不等于)(?:判为|证明|认定)?(?:持续)?(?:退化|恶化|越来越糟)$/.test(text)||
    /^(?:历史观测仅显示同期变化|当前试验未提供独立因果对照和现场灾损认定|现有影像不足以认定原因或损失|建议补查同期影像|并核对首次回升后的变化)$/.test(text))
    return result('other',true,'')
  text=text.replace(/^(?:R\d+C\d+)(?:、R\d+C\d+)*(?:中有|有|的)?/i,'')
  if(codes.length&&text==='首次达线后再次跌破阈值')return result('rebound',source.every(c=>frames.some((_,i)=>reversal(cx,c,i))),
    '该林格没有首达后再次低于回升线的有效记录。',part.text,source)
  const stepMatch=text.match(/^第(\d+)期/)
  const step=stepMatch?+stepMatch[1]:null
  const index=step===null?-1:frames.findIndex(f=>f.phase==='after'&&f.step===step)
  if(step!==null&&index<0)return {...old,verdict:'范围不明',gaps:['该期次不在当前随访窗口内。'],suggestion:'',refs:[]}
  if(stepMatch)text=text.slice(stepMatch[0].length)
  const below=text.match(/^(再次)?低于(?:预设)?(?:绿度)?回升线$/)
  if(below&&step!==null&&codes.length){
    const ok=source.every(c=>c.delta[index]!==null&&c.delta[index]!< -spec.tolerance&&(!below[1]||c.confirm!==null&&c.confirm<step))
    return result('rebound',ok,'该期没有符合所述首达后回落的记录。',part.text,source,index)
  }
  const value=text.match(/^(?:同季)?偏差(?:为)?([−-]?\d+\.\d+)$/)
  if(value&&step!==null&&codes.length){
    return result('rebound',source.every(c=>c.delta[index]===Number(value[1].replace('−','-'))),'本期偏差不符。',part.text,source,index)
  }
  const cumulative=text.startsWith('累计')
  const body=text.replace(/^(?:累计|新增)/,'').replace(/^(?:其中|本次|有|另有|共计|共|已)/,'')
  const match=body.match(/^(?:(\d+)(?:个)?(?:林)?格)?(首次达线|首次达到预设绿度回升线|首次回升|首达|持续降绿|持续下降|(?:因)?(?:随访)?缺测(?:暂无法判定|未定)|地类或质量变化|完整随访未达|再次偏干|观测窗截尾|缺测)$/)
  if(!match)return old
  const predicate=match[2],quantity=match[1]===undefined?null:chineseNumber(match[1])
  let kind:ClaimKind='scope',cells=source
  if(/首|回升/.test(predicate)){
    kind='rebound';cells=source.filter(c=>c.confirm!==null&&(step===null||(cumulative?c.confirm<=step:c.confirm===step)))
  }else if(/缺测/.test(predicate)){
    kind='gap';cells=source.filter(c=>step===null?c.status==='unknown':predicate==='缺测'&&c.delta[index]===null)
    if(step!==null&&predicate!=='缺测')return old
  }else if(/持续/.test(predicate)){
    kind='decline';cells=source.filter(c=>c.decline!==null)
    if(step!==null)return old
  }else{
    const status=({'地类或质量变化':'cover','完整随访未达':'censored','再次偏干':'recurrent','观测窗截尾':'truncated'} as const)[predicate as '地类或质量变化']
    cells=source.filter(c=>c.status===status)
    if(step!==null)return old
  }
  if(quantity===null&&!codes.length)return old
  const expected=cells.length,ok=quantity===null?expected===codes.length:quantity===expected
  const label=step===null?'':'第 '+step+' 期'+(cumulative?'累计':'新增')+' '
  const suggested=label+expected+' 格'+predicate
  const answer=result(kind,ok,'对象、数量或新增/累计口径不符；对应 '+suggested+'。',ok?part.text:suggested,cells,step===null?undefined:index)
  return {...answer,quantity,unit:quantity===null?'':'格'}
}

export function checkClaims(cx:Context,draft:string,meta:ClaimAnalysis=rulesOnly,version=claimPromptVersion):ClaimRow[]{
  if(claimInputError(draft))return []
  const parts=splitDraft(draft)
  const hints=parseHints(meta.hints,parts.map(p=>p.text))
  const foreign=cx.catalog.areas.some(a=>a.area!==cx.info.spec.area&&draft.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  return parts.map((part,i)=>(version==='claims-1'?legacyCheckPart:checkPart)(cx,part,foreign,hints?.[i]?.kind))
}

// Keep the rule engine's clauses intact. One sentence can have several independently reviewed clauses.
export function sentenceEvidence(cx:Context,parts:ClaimRow[],legacy=false):EvidenceText[]{
  const {info,visible}=cx,{event,spec,totals,frames}=info
  const refs=parts.flatMap(p=>p.refs)
  if(!refs.length)return []
  const site=info.name+' '+event.start+' 至 '+event.end
  const items:EvidenceText[]=[
    {id:'summary',text:site+' 偏干事件，'+totals.judged+' 格可判。锁定 '+visible.length+' 格持续降绿，其中 '+
      (legacy?visible.filter(c=>c.status==='confirmed').length+' 格首次达线，'+visible.filter(c=>c.status==='unknown').length+' 格随访缺测未定':outcomeText(visible))+'。'+
      (legacy?'':outcomeText(visible).replaceAll('，','。')+'。'+visible.filter(c=>c.status==='unknown').length+' 格随访缺测未定。')},
    {id:'criteria',text:spec.index+' 同季偏差连续两期 ≤ -'+spec.drop+' 为持续降绿，连续两期 ≥ -'+spec.tolerance+
      (legacy?' 为首次回升。':' 为首次达线。')+'首次达线不代表完全恢复，缺测不能判为退化。'+
      (legacy?'':'缺测不能判为退化。')},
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

function validAdvice(cx:Context,row:ClaimRow,expected:ClaimRow[],legacy=false){
  const {ai,finding}=row
  if(ai===undefined)return finding===undefined
  if(!exact(ai,['model','promptVersion','evidenceIds','accepted'])||!services.some(m=>m===ai.model)||
    ai.promptVersion!==(legacy?'sentence-1':reviewVersion)||!Array.isArray(ai.evidenceIds)||typeof ai.accepted!=='boolean')return false
  if(finding===undefined)return !ai.evidenceIds.length&&!ai.accepted
  const evidence=sentenceEvidence(cx,expected.filter(r=>r.sentence===row.sentence),legacy)
  return validFinding(finding,evidence,legacy)&&JSON.stringify(finding.evidenceIds)===JSON.stringify(ai.evidenceIds)&&
    (!ai.accepted||row.decision==='接受建议'||row.decision==='修改'&&row.replacement===finding.rewrite)
}

export function reviewedText(state:ClaimState){
  const sentences=state.rows.flatMap(row=>row.decision==='保留原句'?[row.text]:row.decision==='接受建议'?[row.ai?.accepted?row.finding!.rewrite:row.suggestion]:row.decision==='修改'?[row.replacement.trim()]:[])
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
  if(!['claims-1',claimPromptVersion].includes(state.promptVersion))return false
  if(state.attempts!==undefined&&(!Array.isArray(state.attempts)||state.attempts.length>200||state.attempts.some(a=>
    !a||!Number.isSafeInteger(a.sentence)||a.sentence<1||!Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start<0||a.end>a.start+600||a.end<=a.start||
    (a.draftVersion===undefined?a.end>draft.length:!Number.isSafeInteger(a.draftVersion)||a.draftVersion<1||a.draftVersion>version||!sized(a.quote!,600)||a.quote!.length!==a.end-a.start||a.draftVersion===version&&a.quote!==draft.slice(a.start,a.end))||
    !Number.isFinite(Date.parse(a.at))||!Number.isFinite(a.elapsedMs)||a.elapsedMs<0||!services.includes(a.model as typeof services[number])||
    a.promptVersion!==(state.promptVersion==='claims-1'?'sentence-1':reviewVersion)||!['未完成','收到','回退','取消'].includes(a.status)||!sized(a.error,100)||a.tokens!==null&&(!Number.isSafeInteger(a.tokens)||a.tokens<0)||a.costCny!==null)))return false
  for(const key of ['runId','selection','sourceVersion','eventId','cells'] as const){
    if(JSON.stringify(scope[key])!==JSON.stringify(state[key]))return false
  }
  if(!rows.length)return checkedAt===''&&!meta.hints.length
  if(!Number.isFinite(Date.parse(checkedAt))||meta.hints.length&&(!meta.calls||!meta.model||!parseHints(meta.hints,splitDraft(draft).map(p=>p.text))))return false
  const legacy=state.promptVersion==='claims-1'
  const expected=checkClaims(cx,draft,meta,state.promptVersion)
  return rows.length===expected.length&&rows.every((row,i)=>{
    if(!row||!decisions.includes(row.decision)||!sized(row.reason,300)||!sized(row.replacement,300)||!sized(row.reviewer,60)||!sized(row.decidedAt,40))return false
    if(Object.keys(row).some(key=>!Object.hasOwn(expected[i],key)&&key!=='ai'&&key!=='finding'))return false
    return validAdvice(cx,row,expected,legacy)&&(Object.keys(expected[i]) as (keyof ClaimRow)[]).every(key=>Object.hasOwn(emptyRuling,key)||JSON.stringify(row[key])===JSON.stringify(expected[i][key]))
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
