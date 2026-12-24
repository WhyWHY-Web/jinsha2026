import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import {answerVersion,desktopEvidenceEndpoint,desktopEvidenceOrigin,exact,extractVersion,reviewVersion,services,timeoutMs,validFinding,
  type AIRequest,type EvidenceText,type ExtractedClaims} from '../server/ai-evidence.ts'
import {validExtractedClaims,type StructuredClaim} from '../server/claim-analysis.ts'
import type {AgentReply} from './ecology-types.ts'
import {forestAnswerFacts} from '../server/brief-facts.ts'

const nativeService=import.meta.env.PROD&&desktopEvidenceOrigin(location.origin)&&document.documentElement.dataset.jinshaMode!=='public'
const url=import.meta.env.VITE_AI_PROXY_URL?.trim()||(nativeService?desktopEvidenceEndpoint:'')
const model=import.meta.env.VITE_AI_MODEL?.trim()
export const aiConfigured=!!url
export const reviewModel=model||services[1]
export const unavailable='AI 辅助不可用，已回退规则核查'

async function generate(input:AIRequest,signal:AbortSignal){
  input={...input,includeUsage:true}
  if(!validRequest(input)||!url||navigator.onLine===false)throw Error()
  if(!(import.meta.env.DEV&&url==='/__jinsha_ai')){
    const endpoint=new URL(url)
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error()
  }
  const stop=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)])
  const response=await fetch(url,{method:'POST',body:JSON.stringify(input),signal:stop,
    headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  if(!response.ok)throw Error('HTTP '+response.status)
  const data:unknown=await response.json()
  stop.throwIfAborted()
  const version=input.task==='review-sentence'?reviewVersion:input.task==='extract-claims'?extractVersion:answerVersion
  if((!exact(data,['model','promptVersion','result'])&&!exact(data,['model','promptVersion','result','usage']))||data.promptVersion!==version||!validOutput(input,data.result))throw Error()
  const usage=data.usage
  if(usage!==undefined&&(!exact(usage,['tokens'])||usage.tokens!==null&&(!Number.isSafeInteger(usage.tokens)||Number(usage.tokens)<0)))throw Error()
  if(data.model!==input.model&&!(input.task==='assistant-answer'&&input.model===services[0]&&data.model===services[1]))throw Error()
  return {result:data.result,used:String(data.model),tokens:usage===undefined?null:(usage as {tokens:number|null}).tokens}
}

export async function extractClaims(sentence:string,signal:AbortSignal):Promise<{claims:StructuredClaim[];model:string;tokens:number|null}|null>{
  try{
    const name=reviewModel
    const {result,used,tokens}=await generate({task:'extract-claims',model:name,sentence},signal)
    const claims=validExtractedClaims((result as ExtractedClaims)?.claims,sentence)
    return claims?{claims,model:used,tokens}:null
  }catch{
    signal.throwIfAborted()
    return null
  }
}

export async function reviewSentence(sentence:string,evidence:EvidenceText[],signal:AbortSignal){
  const name=reviewModel
  const {result,tokens}=await generate({task:'review-sentence',model:name,sentence,evidence},signal)
  const finding=validFinding(result,evidence)?result:undefined
  return {finding,tokens,ai:{model:name,promptVersion:reviewVersion,evidenceIds:finding?.evidenceIds??[],accepted:false}}
}

// Only send the current query's public-facing observations, never links, actions or history.
type SelectedEvidence={label:string;detail:string;url?:string;modelText?:string}
export function selectedEvidence(reply:AgentReply):SelectedEvidence[]{
  const observations:SelectedEvidence[]=(reply.results??[]).map(r=>({label:r.station+' · '+r.label,
    detail:(r.fromYear===null?'':r.fromYear+' 年 '+(r.earlier??'缺测')+' → ')+(r.toYear??'台账')+' 年 '+
      (r.current??'缺测')+' '+r.unit+(r.delta===null?'':' · 差值 '+r.delta)}))
  const f=reply.forest
  if(f){
    const facts=forestAnswerFacts(f).join('')
    if(facts)observations.unshift({label:'锁定林格的已核事实',detail:facts,modelText:facts})
    observations.push({label:f.site+' · '+f.title,detail:f.detail+' '+f.limit})
  }
  return [...observations,...reply.evidence].slice(0,32)
}

export async function answerFromEvidence(question:string,reply:AgentReply,enabled:boolean,signal:AbortSignal):Promise<AgentReply>{
  const fallback=(reason:string)=>({...reply,aiNotice:reason+'，已使用离线模板'})
  if(!reply.evidence.length&&!reply.results?.length&&!reply.forest&&!reply.action)
    return {...reply,answer:'资料里没有',aiNotice:enabled?'当前查询未找到证据':'未找到证据 · 离线模板',
      suggestions:reply.suggestions?.length?reply.suggestions:['这次干旱对森林影响大吗？','哪几个林格现在还让人担心？','攀枝花这十年植被变好了吗？']}
  if(!enabled)return fallback(aiConfigured?'AI 辅助已关闭':'未配置模型')
  if(reply.action&&['draftAmendment','openCorrection','refreshData','navigate','setMapView','sendToReview'].includes(reply.action.type))
    return fallback('操作指令仅在本地处理')
  const selected=selectedEvidence(reply)
  if(!selected.length)return fallback('操作指令仅在本地处理')
  const evidence=selected.map((row,i)=>({id:'E'+(i+1),text:row.modelText??row.label+' · '+row.detail}))
  const name=model||services[1]
  try{
    const {result,used,tokens}=await generate({task:'assistant-answer',model:name,question,evidence},signal)
    if(!validAnswer(result,evidence))throw Error()
    const answer=result.parts.map(p=>p.text.trim()+'['+p.id+']').join('\n')||'资料里没有'
    return {...reply,answer,answerModel:used,answerTokens:tokens,
      evidence:selected.map(({label,detail,url},i)=>({label:'[E'+(i+1)+'] '+label,detail,url}))}
  }catch{
    signal.throwIfAborted()
    return fallback('AI 辅助不可用')
  }
}
