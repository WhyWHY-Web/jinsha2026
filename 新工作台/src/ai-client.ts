import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import {answerVersion,desktopEvidenceEndpoint,desktopEvidenceOrigin,exact,extractVersion,reviewVersion,services,timeoutMs,validFinding,
  type AIRequest,type EvidenceText,type ExtractedClaims,type Finding} from '../server/ai-evidence.ts'
import {validExtractedClaims,type StructuredClaim} from '../server/claim-analysis.ts'
import type {AgentReply} from './ecology-types.ts'
import {forestAnswerFacts} from '../server/brief-facts.ts'
import {postProcessRewrite} from './ai-rewrite.ts'

const env=(import.meta as {env?:Record<string,string|boolean|undefined>}).env??{}
const hasDom=typeof location!=='undefined'&&typeof document!=='undefined'
const nativeService=!!env.PROD&&hasDom&&desktopEvidenceOrigin(location.origin)&&document.documentElement.dataset.jinshaMode!=='public'
const url=(typeof env.VITE_AI_PROXY_URL==='string'?env.VITE_AI_PROXY_URL.trim():'')||(nativeService?desktopEvidenceEndpoint:'')
const model=typeof env.VITE_AI_MODEL==='string'?env.VITE_AI_MODEL.trim():''
const activeUrl=()=>{
  if(url)return url
  const override=(globalThis as {__JINSHA_TEST_AI_URL__?:unknown}).__JINSHA_TEST_AI_URL__
  return typeof override==='string'?override:''
}
export const aiConfigured=!!url
export const reviewModel=model||services[1]
export const reviewTimeoutMs=9_500
export const unavailable='本地规则核查'

const cachePrefix='jinsha-claim-ai-v2:'
const retryBackoffMs=500

type ClaimCacheEntry={
  extracted?:StructuredClaim[]
  extractModel?:string
  extractTokens?:number|null
  finding?:Finding
  hasReview?:boolean
  tokens:number|null
  model:string
  cachedAt:string
}

const memoryCache=new Map<string,ClaimCacheEntry>()
const inflightWarmups=new Map<string,Promise<void>>()
const inflightExtracts=new Map<string,Promise<{claims:StructuredClaim[];model:string;tokens:number|null}|null>>()
const inflightReviews=new Map<string,Promise<{finding:Finding|undefined;tokens:number|null;ai:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}}>>()

function inferRunId(evidence:EvidenceText[],runId?:string){
  if(runId)return runId
  const ref=evidence.find(e=>/^[a-f0-9]{16,64}\//i.test(e.id))
  return ref?ref.id.split('/')[0]:'default'
}

export function claimCacheKey(runId:string,sentence:string){
  return `${cachePrefix}${reviewVersion}:${extractVersion}:${runId}:${sentence}`
}

function readCache(key:string):ClaimCacheEntry|null{
  const mem=memoryCache.get(key)
  if(mem)return mem
  try{
    if(typeof sessionStorage==='undefined')return null
    const raw=sessionStorage.getItem(key)
    if(!raw)return null
    const parsed=JSON.parse(raw) as ClaimCacheEntry
    if(!parsed||typeof parsed!=='object')return null
    memoryCache.set(key,parsed)
    return parsed
  }catch{
    return null
  }
}

function writeCache(key:string,patch:Partial<ClaimCacheEntry>){
  const prev=readCache(key)
  const next:ClaimCacheEntry={
    tokens:null,
    model:reviewModel,
    ...prev,
    ...patch,
    cachedAt:new Date().toISOString()
  }
  memoryCache.set(key,next)
  try{
    if(typeof sessionStorage!=='undefined')sessionStorage.setItem(key,JSON.stringify(next))
  }catch{}
}

function waitWithAbort(ms:number,signal:AbortSignal){
  if(signal.aborted)return Promise.reject(signal.reason)
  return new Promise<void>((resolve,reject)=>{
    const onAbort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',onAbort);resolve()},ms)
    signal.addEventListener('abort',onAbort,{once:true})
  })
}

async function generate(input:AIRequest,signal:AbortSignal){
  const endpointUrl=activeUrl()
  input={...input,includeUsage:true}
  if(!validRequest(input)||!endpointUrl||(typeof navigator!=='undefined'&&navigator.onLine===false))throw Error()
  if(!(env.DEV&&endpointUrl==='/__jinsha_ai')){
    const endpoint=new URL(endpointUrl)
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error()
  }
  const deadlineMs=input.task==='assistant-answer'?timeoutMs:reviewTimeoutMs
  const stop=AbortSignal.any([signal,AbortSignal.timeout(deadlineMs)])
  const post=()=>fetch(endpointUrl,{method:'POST',body:JSON.stringify(input),signal:stop,
    headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  let response=await post()
  if(response.status===502&&input.task!=='assistant-answer'){
    await response.body?.cancel().catch(()=>{})
    await waitWithAbort(retryBackoffMs,stop)
    response=await post()
  }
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

export async function extractClaims(sentence:string,signal:AbortSignal,runId='default'):Promise<{claims:StructuredClaim[];model:string;tokens:number|null}|null>{
  const key=claimCacheKey(runId,sentence)
  const cached=readCache(key)
  if(cached?.extracted){
    return {claims:cached.extracted,model:cached.extractModel||cached.model||reviewModel,tokens:cached.extractTokens??null}
  }
  const active=inflightExtracts.get(key)
  if(active)return active
  const task=(async()=>{
    try{
      const name=reviewModel
      const {result,used,tokens}=await generate({task:'extract-claims',model:name,sentence},signal)
      const claims=validExtractedClaims((result as ExtractedClaims)?.claims,sentence)
      if(!claims)return null
      writeCache(key,{extracted:claims,extractModel:used,extractTokens:tokens})
      return {claims,model:used,tokens}
    }catch{
      signal.throwIfAborted()
      return null
    }finally{
      inflightExtracts.delete(key)
    }
  })()
  inflightExtracts.set(key,task)
  return task
}

export async function reviewSentence(sentence:string,evidence:EvidenceText[],signal:AbortSignal,runId?:string){
  const resolvedRunId=inferRunId(evidence,runId)
  const key=claimCacheKey(resolvedRunId,sentence)
  const cached=readCache(key)
  if(cached?.hasReview){
    return {
      finding:cached.finding,
      tokens:cached.tokens,
      ai:{model:cached.model||reviewModel,promptVersion:reviewVersion,evidenceIds:cached.finding?.evidenceIds??[],accepted:false}
    }
  }
  const active=inflightReviews.get(key)
  if(active)return active
  const task=(async()=>{
    try{
      const name=reviewModel
      const {result,used,tokens}=await generate({task:'review-sentence',model:name,sentence,evidence},signal)
      let finding=validFinding(result,evidence)?result:undefined
      if(finding){
        const processed=postProcessRewrite(sentence,finding.rewrite)
        finding=processed===null?undefined:{...finding,rewrite:processed}
      }
      writeCache(key,{finding,hasReview:true,tokens,model:used})
      return {finding,tokens,ai:{model:used,promptVersion:reviewVersion,evidenceIds:finding?.evidenceIds??[],accepted:false}}
    }finally{
      inflightReviews.delete(key)
    }
  })()
  inflightReviews.set(key,task)
  return task
}

export function warmupBriefExample(sentence:string,evidence:EvidenceText[],runId?:string):Promise<void>{
  if(!activeUrl()||(typeof navigator!=='undefined'&&navigator.onLine===false)||!sentence.trim()||!evidence.length){
    return Promise.resolve()
  }
  const resolvedRunId=inferRunId(evidence,runId)
  const key=claimCacheKey(resolvedRunId,sentence)
  const cached=readCache(key)
  if(cached?.extracted&&cached?.hasReview)return Promise.resolve()
  const active=inflightWarmups.get(key)
  if(active)return active
  const controller=new AbortController()
  const job=Promise.allSettled([
    extractClaims(sentence,controller.signal,resolvedRunId),
    reviewSentence(sentence,evidence,controller.signal,resolvedRunId)
  ]).then(()=>undefined,()=>undefined).finally(()=>{inflightWarmups.delete(key)})
  inflightWarmups.set(key,job)
  return job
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
  const fallback=():AgentReply=>({...reply,aiNotice:undefined})
  if(!reply.evidence.length&&!reply.results?.length&&!reply.forest&&!reply.action)
    return {...reply,answer:'资料里没有',aiNotice:undefined,
      suggestions:reply.suggestions?.length?reply.suggestions:['这次干旱对森林影响大吗？','哪几个林格现在还让人担心？','攀枝花这十年植被变好了吗？']}
  if(!enabled)return fallback()
  if(reply.action&&['draftAmendment','openCorrection','refreshData','navigate','setMapView','sendToReview','switchScope'].includes(reply.action.type))
    return fallback()
  const selected=selectedEvidence(reply)
  if(!selected.length)return fallback()
  const evidence=selected.map((row,i)=>({id:'E'+(i+1),text:row.modelText??row.label+' · '+row.detail}))
  const name=model||services[1]
  try{
    const {result,used,tokens}=await generate({task:'assistant-answer',model:name,question,evidence},signal)
    if(!validAnswer(result,evidence))throw Error()
    const answer=result.parts.map(p=>p.text.trim()+'['+p.id+']').join('\n')||'资料里没有'
    return {...reply,answer,answerModel:used,answerTokens:tokens,aiNotice:undefined,
      evidence:selected.map(({label,detail,url},i)=>({label:'[E'+(i+1)+'] '+label,detail,url}))}
  }catch{
    signal.throwIfAborted()
    return fallback()
  }
}
