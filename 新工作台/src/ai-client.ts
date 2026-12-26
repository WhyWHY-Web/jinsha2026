import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import {answerVersion,desktopEvidenceEndpoint,desktopEvidenceOrigin,exact,extractVersion,reviewVersion,services,timeoutMs,validFinding,validRewrite,
  type AIRequest,type EvidenceText,type ExtractedClaims,type Finding} from '../server/ai-evidence.ts'
import {validExtractedClaims,type StructuredClaim} from '../server/claim-analysis.ts'
import type {AgentReply} from './ecology-types.ts'
import {forestAnswerFacts} from '../server/brief-facts.ts'
import {validateAndProcessRewrite} from './ai-rewrite.ts'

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
export const isAiConfigured=()=>!!activeUrl()
export const reviewModel=model||services[1]
export const reviewTimeoutMs=8_000
export const unavailable='本地规则核查'

const cachePrefix='jinsha-claim-ai-v3:'
const retryBackoffMs=500

export type HttpRequestRecord={
  task:AIRequest['task']
  httpStatus:number|null
  ok:boolean
  elapsedMs:number
  isRetry?:boolean
  error?:string
}
export type ReviewAttemptStage='sent_pending'|'timeout_fallback'|'received_rejected'|'received_adopted'
export class AICallError extends Error{
  httpStatus:number|null
  httpRequests:HttpRequestRecord[]
  constructor(message:string,httpStatus:number|null,httpRequests:HttpRequestRecord[]){
    super(message)
    this.httpStatus=httpStatus
    this.httpRequests=httpRequests
  }
}

type ClaimCacheEntry={
  extracted?:StructuredClaim[]
  extractModel?:string
  extractTokens?:number|null
  finding?:Finding
  hasReview?:boolean
  httpStatus?:number|null
  discardReason?:string
  stage?:ReviewAttemptStage
  issueNull?:boolean
  tokens:number|null
  model:string
  cachedAt:string
}

export type ReviewSentenceResult={
  finding:Finding|undefined
  extracted?:StructuredClaim[]
  tokens:number|null
  ai:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  httpStatus:number|null
  discardReason:string
  stage:ReviewAttemptStage
  issueNull?:boolean
  httpRequests:HttpRequestRecord[]
  retryCount:number
  elapsedMs:number
  fromCache:boolean
}

const memoryCache=new Map<string,ClaimCacheEntry>()
const inflightWarmups=new Map<string,Promise<void>>()
const inflightExtracts=new Map<string,Promise<{claims:StructuredClaim[];model:string;tokens:number|null;httpRequests:HttpRequestRecord[];fromCache:boolean}|null>>()
const inflightReviews=new Map<string,Promise<ReviewSentenceResult>>()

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

async function generate(input:AIRequest,signal:AbortSignal,onRequest?:(rec:HttpRequestRecord)=>void){
  const endpointUrl=activeUrl()
  input={...input,includeUsage:true}
  if(!validRequest(input)||!endpointUrl||(typeof navigator!=='undefined'&&navigator.onLine===false)){
    throw new AICallError('离线或未配置模型代理',null,[])
  }
  if(!(env.DEV&&endpointUrl==='/__jinsha_ai')){
    const endpoint=new URL(endpointUrl)
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash){
      throw new AICallError('代理地址无效',null,[])
    }
  }
  const deadlineMs=input.task==='assistant-answer'?timeoutMs:reviewTimeoutMs
  const stop=AbortSignal.any([signal,AbortSignal.timeout(deadlineMs)])
  const httpRequests:HttpRequestRecord[]=[]
  const sendOnce=async(isRetry=false):Promise<Response>=>{
    const start=performance.now()
    try{
      const resp=await fetch(endpointUrl,{method:'POST',body:JSON.stringify(input),signal:stop,
        headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
      const rec:HttpRequestRecord={task:input.task,httpStatus:resp.status,ok:resp.ok,elapsedMs:Math.round(performance.now()-start),
        ...(isRetry?{isRetry:true}:{}),...(resp.ok?{}:{error:'HTTP '+resp.status})}
      httpRequests.push(rec)
      onRequest?.(rec)
      return resp
    }catch(error){
      const msg=error instanceof Error?(/Timeout|Abort/.test(error.name)?'请求超时或已取消':error.message||error.name):'网络请求失败'
      const rec:HttpRequestRecord={task:input.task,httpStatus:null,ok:false,elapsedMs:Math.round(performance.now()-start),
        ...(isRetry?{isRetry:true}:{}),error:msg}
      httpRequests.push(rec)
      onRequest?.(rec)
      throw new AICallError(msg,null,httpRequests)
    }
  }
  let response=await sendOnce(false)
  if(response.status===502&&input.task!=='assistant-answer'){
    await response.body?.cancel().catch(()=>{})
    await waitWithAbort(retryBackoffMs,stop)
    response=await sendOnce(true)
  }
  if(!response.ok)throw new AICallError('HTTP '+response.status,response.status,httpRequests)
  let data:unknown
  try{
    data=await response.json()
  }catch{
    throw new AICallError('模型返回 JSON 解析失败',response.status,httpRequests)
  }
  stop.throwIfAborted()
  const version=input.task==='review-sentence'?reviewVersion:input.task==='extract-claims'?extractVersion:answerVersion
  if((!exact(data,['model','promptVersion','result'])&&!exact(data,['model','promptVersion','result','usage']))||data.promptVersion!==version||!validOutput(input,data.result)){
    throw new AICallError('模型返回未通过代理格式校验',response.status,httpRequests)
  }
  const usage=data.usage
  if(usage!==undefined&&(!exact(usage,['tokens'])||usage.tokens!==null&&(!Number.isSafeInteger(usage.tokens)||Number(usage.tokens)<0))){
    throw new AICallError('模型用量字段异常',response.status,httpRequests)
  }
  if(data.model!==input.model&&!(input.task==='assistant-answer'&&input.model===services[0]&&data.model===services[1])){
    throw new AICallError('模型标识不匹配',response.status,httpRequests)
  }
  return {result:data.result,used:String(data.model),tokens:usage===undefined?null:(usage as {tokens:number|null}).tokens,httpStatus:response.status,httpRequests}
}

function matchEvidenceIds(rewrite:string,evidence:EvidenceText[]):string[]{
  const ids:string[]=[]
  const add=(id:string)=>{if(!ids.includes(id)&&evidence.some(e=>e.id===id))ids.push(id)}
  const cells=[...new Set(rewrite.toUpperCase().match(/R\d+C\d+/g)??[])]
  for(const cell of cells){
    add('followup/'+cell)
    add('event/'+cell)
  }
  if(/因果|同期|对照|灾损|独立/.test(rewrite))add('limits')
  if(/亮带|掩膜|2019|2021-03/.test(rewrite)){
    for(const e of evidence)if(e.id.startsWith('prior/'))add(e.id)
  }
  if(/首次达线|缺测|未定|持续降绿|可判|达线/.test(rewrite))add('summary')
  if(/不代表完全恢复|连续两期|回升线/.test(rewrite))add('criteria')
  if(!ids.length&&evidence.length)ids.push(evidence[0].id)
  return ids.slice(0,8)
}

export async function extractClaims(
  sentence:string,
  signal:AbortSignal,
  runId='default',
  tracker?:HttpRequestRecord[],
  onRequest?:(rec:HttpRequestRecord)=>void
):Promise<{claims:StructuredClaim[];model:string;tokens:number|null;httpRequests:HttpRequestRecord[];fromCache:boolean}|null>{
  const key=claimCacheKey(runId,sentence)
  const cached=readCache(key)
  if(cached?.extracted){
    return {claims:cached.extracted,model:cached.extractModel||cached.model||reviewModel,tokens:cached.extractTokens??null,httpRequests:[],fromCache:true}
  }
  const active=inflightExtracts.get(key)
  if(active)return active
  const task=(async()=>{
    try{
      const name=reviewModel
      const {result,used,tokens,httpRequests}=await generate({task:'extract-claims',model:name,sentence},signal,onRequest)
      tracker?.push(...httpRequests)
      const claims=validExtractedClaims((result as ExtractedClaims)?.claims,sentence)
      if(!claims)return null
      writeCache(key,{extracted:claims,extractModel:used,extractTokens:tokens})
      return {claims,model:used,tokens,httpRequests,fromCache:false}
    }catch(error){
      if(error instanceof AICallError)tracker?.push(...error.httpRequests)
      signal.throwIfAborted()
      return null
    }finally{
      inflightExtracts.delete(key)
    }
  })()
  inflightExtracts.set(key,task)
  return task
}

export async function reviewSentence(
  sentence:string,
  evidence:EvidenceText[],
  signal:AbortSignal,
  runId?:string,
  tracker?:HttpRequestRecord[],
  onRequest?:(rec:HttpRequestRecord)=>void
):Promise<ReviewSentenceResult>{
  const resolvedRunId=inferRunId(evidence,runId)
  const key=claimCacheKey(resolvedRunId,sentence)
  const cached=readCache(key)
  if(cached?.hasReview){
    return {
      finding:cached.finding,
      extracted:cached.extracted,
      tokens:cached.tokens,
      ai:{model:cached.model||reviewModel,promptVersion:reviewVersion,evidenceIds:cached.finding?.evidenceIds??[],accepted:false},
      httpStatus:cached.httpStatus??200,
      discardReason:cached.discardReason??'',
      stage:cached.stage??(cached.finding||cached.issueNull?'received_adopted':'received_rejected'),
      issueNull:cached.issueNull,
      httpRequests:[],
      retryCount:0,
      elapsedMs:0,
      fromCache:true
    }
  }
  const active=inflightReviews.get(key)
  if(active)return active
  const task=(async()=>{
    const callStart=performance.now()
    try{
      const name=reviewModel
      const {result,used,tokens,httpStatus,httpRequests}=await generate({task:'review-sentence',model:name,sentence,evidence},signal,onRequest)
      tracker?.push(...httpRequests)
      let finding:Finding|undefined
      let discardReason=''
      let stage:ReviewAttemptStage='received_adopted'
      let issueNull=false
      const rawClaims=(result&&typeof result==='object'&&!Array.isArray(result)&&Object.hasOwn(result,'claims'))
        ?validExtractedClaims((result as {claims:unknown}).claims,sentence)
        :null
      const extracted=rawClaims??undefined
      if((exact(result,['issue'])||exact(result,['issue','claims'])&&!!rawClaims)&&result.issue===null){
        issueNull=true
        stage='received_adopted'
      }else if(validRewrite(result,sentence,evidence)){
        const checked=validateAndProcessRewrite(sentence,result.rewrite,evidence)
        if(checked.accepted&&checked.rewrite){
          finding={type:'表述不当',evidenceIds:matchEvidenceIds(checked.rewrite,evidence),rewrite:checked.rewrite,confidence:0.9,reason:result.reason.trim()}
          stage='received_adopted'
        }else{
          discardReason=checked.rejectionReason??'未通过前端校验，已保留规则'
          stage='received_rejected'
        }
      }else if(validFinding(result,evidence)){
        const checked=validateAndProcessRewrite(sentence,result.rewrite,evidence)
        if(checked.accepted&&checked.rewrite){
          finding={...result,rewrite:checked.rewrite}
          stage='received_adopted'
        }else{
          discardReason=checked.rejectionReason??'未通过前端校验，已保留规则'
          stage='received_rejected'
        }
      }else{
        discardReason='模型返回结构不符合契约，已保留规则'
        stage='received_rejected'
      }
      writeCache(key,{finding,hasReview:true,tokens,model:used,httpStatus,discardReason,stage,issueNull,
        ...(extracted?{extracted,extractModel:used,extractTokens:tokens}:{})})
      return {
        finding,
        extracted,
        tokens,
        ai:{model:used,promptVersion:reviewVersion,evidenceIds:finding?.evidenceIds??[],accepted:false},
        httpStatus,
        discardReason,
        stage,
        issueNull,
        httpRequests,
        retryCount:httpRequests.filter(r=>r.isRetry).length,
        elapsedMs:Math.round(performance.now()-callStart),
        fromCache:false
      }
    }catch(error){
      if(error instanceof AICallError)tracker?.push(...error.httpRequests)
      throw error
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
  if(cached?.hasReview)return Promise.resolve()
  const active=inflightWarmups.get(key)
  if(active)return active
  const controller=new AbortController()
  const job=reviewSentence(sentence,evidence,controller.signal,resolvedRunId).then(()=>undefined,()=>undefined).finally(()=>{inflightWarmups.delete(key)})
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
