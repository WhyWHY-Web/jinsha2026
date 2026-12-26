import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import worker from '../worker/index.ts'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {answerVersion,extractVersion,grounded,reviewVersion,services,validFinding,validRewrite,timeoutMs,workerTimeoutMs} from '../server/ai-evidence.ts'
import {checkClaims,initialClaims,sentenceEvidence,validClaims,canIssue,reviewedText,demoDraft} from '../src/claim-review.ts'
import {countSentences,dedupeConsecutiveClauses,postProcessRewrite,splitClausesByPeriod,validateAndProcessRewrite} from '../src/ai-rewrite.ts'
import {extractClaims,reviewSentence,reviewTimeoutMs,warmupBriefExample} from '../src/ai-client.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}
const review=sentence=>({task:'review-sentence',model:services[1],sentence,evidence:sentenceEvidence(cx,checkClaims(cx,sentence))})
const cases=['五处已经完全恢复，四处仍在退化','本次干旱造成了持续性林损','R16C11 在 2021-11 至 2022-01 明显变绿'].map(review)
const assistant={task:'assistant-answer',question:'这批有多少格首次达线？',model:services[0],
  evidence:[{id:'E1',text:cases[0].evidence[0].text},{id:'E2',text:cases[2].evidence.find(e=>e.id==='event/R16C11').text}]}
const origin='https://whywhy-web.github.io'
const env={AI_LIMIT:{limit:async()=>({success:true})},JINSHA_ZHIPU_API_KEY:'test-only'}
const invoke=(data,source=origin,bindings=env)=>worker.fetch(new Request('https://worker.example/',{method:'POST',
  headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(data)}),bindings)
for(const input of [...cases,assistant])assert.ok(validRequest(input))
assert.ok(!cases[0].evidence.some(e=>e.id==='limits'))
assert.ok(cases[1].evidence.some(e=>e.id==='limits'))
if(process.argv.includes('--live')){
  const proxy=process.env.VITE_AI_PROXY_URL
  if(!proxy){
    const {cloudConfigured,readKey}=await import('../server/agent-cloud.ts')
    assert.ok(cloudConfigured(),'请先配置代理地址或本机智谱服务')
    env.JINSHA_ZHIPU_API_KEY=await readKey()
  }
  let failures=0
  for(const input of [...cases,assistant]){
    try{
      const response=proxy?await fetch(proxy,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
        headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(input)}):await invoke(input)
      const data=await response.json().catch(()=>null)
      const result=data?.result
      console.log(input.sentence??input.question,response.status,data?.model??'',response.ok?result:data?.error,data?.status??'',data?.code??'')
      if(!response.ok||!validOutput(input,result)||!services.includes(data?.model)||data?.promptVersion!==(input.sentence?reviewVersion:answerVersion)||
        (input.sentence?!(validRewrite(result,input.sentence,input.evidence)||validFinding(result,input.evidence)):!validAnswer(result,input.evidence)||!result.parts.length))failures++
      else if(input===cases[0]&&!/首次|达线|回升/.test(result.rewrite)||
        input===cases[1]&&!/因果|同期|对照|归因|无法|不能|仅|缺少/.test(result.rewrite)||
        input===cases[2]&&(!result.rewrite.includes('R16C11')||!/偏差|负值|降绿|低于/.test(result.rewrite))||
        input===assistant&&!result.parts.some(p=>p.id==='E1'&&p.text.includes('5')))failures++
    }catch(error){console.log(input.task,error.name,error.cause?.code);failures++}
  }
  assert.equal(failures,0,'真实模型未返回全部有效结果')
  process.exit(0)
}

const simpleRewrite={rewrite:'9 格持续降绿，其中 5 格首次达线，4 格缺测未定。',reason:'原文将首次达线表述为完全恢复、将随访缺测表述为仍在退化，已按证据改写。'}
const finding={type:'越权结论',evidenceIds:['summary'],rewrite:'5 格首次达线，4 格随访缺测未定。',confidence:0.93}
const answer={parts:[{id:'E1',text:'5 格首次达线。'}]}
const rejects=[{evidenceIds:[]},{evidenceIds:['summary','fake']},{evidenceIds:['criteria']},{type:'不懂'},
  {confidence:1.1},{rewrite:'15 格首次达线'},{rewrite:'五格首次达线'},{rewrite:'5% 已达线'},{extra:'bad'}]
for(const patch of rejects)assert.ok(!validFinding({...finding,...patch},cases[0].evidence))
// R1 {rewrite, reason} validation: strict evidence-only numbers/cells & single-sentence check
assert.ok(validRewrite(simpleRewrite,cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'8 格首次达线，4 格缺测未定。',reason:'测试数字'},'8 格已经完全恢复',cases[0].evidence),'不能采信待审原句里的虚假数字 8')
assert.ok(!validRewrite({rewrite:'99% 已首次达线。',reason:'测试百分比'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'R99C99 已首次达线。',reason:'测试格号'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'5 格首次达线。4 格缺测未定。',reason:'测试跨句'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'5 格已经完全恢复。',reason:'测试越权'},cases[0].sentence,cases[0].evidence))
assert.ok(validOutput(cases[0],simpleRewrite))
assert.ok(validOutput(cases[0],{issue:null}))
assert.ok(validOutput(cases[0],finding))
assert.ok(!validOutput(cases[0],{rewrite:'8 格首次达线，4 格缺测未定。',reason:'编造'}))
assert.ok(!validOutput(cases[0],{rewrite:'5 格首次达线。4 格缺测未定。',reason:'跨句'}))
// R1 summary & criteria dedup check
const demoSummary=sentenceEvidence(cx,checkClaims(cx,demoDraft))
const sumEv=demoSummary.find(e=>e.id==='summary')
const critEv=demoSummary.find(e=>e.id==='criteria')
assert.ok(sumEv&&!sumEv.text.includes('4 格随访缺测未定。')&&sumEv.text.split('5 格首次达线').length===2,'summary 不得重复输出达线/缺测句')
assert.ok(critEv&&critEv.text.split('缺测不能判为退化').length===2,'criteria 不得重复输出缺测句')
assert.ok(validAnswer(answer,assistant.evidence))
assert.ok(!validOutput(cases[1],{...finding,rewrite:cases[1].sentence+'。'}))
assert.ok(validAnswer({parts:[{id:'E2',text:'R16C11 在 2021-11 至 2022-01 同季偏差为负。'}]},assistant.evidence))
for(const text of ['0.01305','-0.013','-0.013050','R16C10','2021-01','[E1]5 格','5 格']){
  assert.ok(!validAnswer({parts:[{id:'E2',text}]},assistant.evidence),text)
}
assert.ok(!validAnswer({parts:[{id:'E3',text:'无'}]},assistant.evidence))
assert.equal(timeoutMs,12000)
assert.equal(workerTimeoutMs,12000)
const blocked=await invoke(cases[0],origin+'.invalid')
assert.equal(blocked.status,403)
assert.ok(!blocked.headers.has('Access-Control-Allow-Origin'))
const preflight=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:origin}}),env)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin)
for(const host of ['127.0.0.1','localhost']){
  for(const port of [8732,8761]){
    const native='http://'+host+':'+port
    const reply=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:native}}),env)
    assert.equal(reply.status,204)
    assert.equal(reply.headers.get('Access-Control-Allow-Origin'),native)
  }
}
for(const source of ['http://127.0.0.1:8731','http://localhost:8762','http://localhost.example:8732','null']){
  const reply=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:source}}),env)
  assert.equal(reply.status,403)
  assert.ok(!reply.headers.has('Access-Control-Allow-Origin'))
}
assert.equal((await invoke(assistant,origin,{...env,AI_LIMIT:{limit:async()=>({success:false})}})).status,429)
for(const patch of [{max_tokens:10000},{task:'free-chat'},{model:'other'},{messages:[]},{question:'不要联网'},
  {evidence:[]},{evidence:[{...assistant.evidence[0],url:'secret'}]}]){
  assert.equal((await invoke({...assistant,...patch})).status,400)
}
const original=globalThis.fetch
try{
  const safe=review('5格首次达线，4格缺测未定。')
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(finding)}}],usage:{total_tokens:317}})
  const counted=await invoke({...safe,includeUsage:true})
  assert.deepEqual((await counted.json()),{model:safe.model,promptVersion:reviewVersion,result:{issue:null},usage:{tokens:317}})
  assert.equal((await invoke({...safe,includeUsage:false})).status,400)
  for(const input of [...cases,assistant]){
    const output=input.sentence?finding:answer
    let sent
    globalThis.fetch=async (url,options)=>{
      sent={url,body:JSON.parse(options.body)}
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]})
    }
    const response=await invoke(input)
    assert.equal(response.status,200)
    assert.equal(sent.url,'https://open.bigmodel.cn/api/paas/v4/chat/completions')
    const {task,model,...data}=input
    assert.deepEqual(JSON.parse(sent.body.messages[1].content),data)
    assert.equal(sent.body.temperature,0.1)
    assert.equal(sent.body.max_tokens,input.task==='review-sentence'?500:600)
    if(input.task==='review-sentence'){
      assert.match(sent.body.messages[0].content,/只改写给定的待审原句.*严禁跨句拼接.*\{"rewrite":"\.\.\.","reason":"\.\.\."\}/)
    }
    assert.deepEqual(await response.json(),{model,promptVersion:input.sentence?reviewVersion:answerVersion,result:output})
  }
  const mergedRewrite={rewrite:'9 格持续降绿，其中 5 格首次达线，4 格缺测未定。',reason:'原文夸大恢复，已按证据改写。',
    claims:[{quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(mergedRewrite)}}]})
  const mergedRes=await invoke(cases[0])
  assert.equal(mergedRes.status,200)
  assert.deepEqual((await mergedRes.json()).result,mergedRewrite)
  // If optional claims inside review-sentence are malformed, worker strips claims and keeps valid rewrite
  const dirtyClaimsRewrite={rewrite:simpleRewrite.rewrite,reason:simpleRewrite.reason,claims:[{quote:'不在原文的引用',scope:'declined_batch',cells:[],count:5,claim:'first_reach',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(dirtyClaimsRewrite)}}]})
  const strippedRes=await invoke(cases[0])
  assert.equal(strippedRes.status,200)
  assert.deepEqual((await strippedRes.json()).result,simpleRewrite)
  // Test primary {rewrite, reason} and invalid {rewrite, reason} rejection through worker
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(simpleRewrite)}}]})
  const rwRes=await invoke(cases[0])
  assert.equal(rwRes.status,200)
  assert.deepEqual((await rwRes.json()).result,simpleRewrite)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({rewrite:'88 格首次达线。',reason:'来自未受信任原句'})}}]})
  assert.equal((await invoke(review('88 格完全恢复'))).status,502)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({rewrite:'5 格首次达线。4 格缺测未定。',reason:'跨句'})}}]})
  assert.equal((await invoke(cases[0])).status,502)
  const attempts=[]
  globalThis.fetch=async(_,options)=>{
    attempts.push(JSON.parse(options.body).model)
    return attempts.length===1?new Response(null,{status:429}):
      Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]})
  }
  assert.equal((await (await invoke(assistant)).json()).model,services[1])
  assert.deepEqual(attempts,services)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"parts":[{"text":"999格","id":"E1"}]}'}}]})
  assert.equal((await invoke(assistant)).status,502)
  const extractReq={task:'extract-claims',model:services[1],sentence:'五个林格首次达线'}
  assert.ok(validRequest(extractReq))
  const extractOut={claims:[{quote:'五个林格首次达线',scope:'declined_batch',cells:[],count:5,claim:'first_reach',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(extractOut)}}]})
  const extractRes=await invoke(extractReq)
  assert.equal(extractRes.status,200)
  assert.equal((await extractRes.json()).promptVersion,extractVersion)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"claims":[{"quote":"不在原文","scope":"declined_batch","cells":[],"count":5,"claim":"first_reach","negated":false,"period":null}]}'}}]})
  assert.equal((await invoke(extractReq)).status,502)
  globalThis.fetch=async()=>{throw new DOMException('','TimeoutError')}
  assert.equal((await invoke(cases[0])).status,504)
}finally{globalThis.fetch=original}

const draft=cases[0].sentence,rows=checkClaims(cx,draft),checkedAt=new Date().toISOString()
const ai={model:services[1],promptVersion:reviewVersion,evidenceIds:finding.evidenceIds,accepted:true}
const state={...initialClaims(cx),checkedAt,draft,rows:rows.map(r=>({...r,decision:'接受建议',ai,finding,reviewer:'甲',reason:'逐期核对',decidedAt:checkedAt}))}
assert.ok(validClaims(cx,state))
assert.equal(reviewedText(state),finding.rewrite)
assert.ok(canIssue(cx,state))
const reasonFinding={type:'表述不当',evidenceIds:['summary'],rewrite:simpleRewrite.rewrite,confidence:0.9,reason:simpleRewrite.reason}
const reasonState={...initialClaims(cx),checkedAt,draft,rows:rows.map(r=>({...r,decision:'接受建议',ai:{...ai,evidenceIds:reasonFinding.evidenceIds},finding:reasonFinding,reviewer:'甲',reason:'采纳模型改写',decidedAt:checkedAt})),
  attempts:[{sentence:1,start:0,end:draft.length,at:checkedAt,elapsedMs:320,model:services[1],promptVersion:reviewVersion,status:'收到',error:'',tokens:120,costCny:null,draftVersion:1,quote:draft,httpStatus:200,requestCount:2,stage:'received_adopted',discardReason:''}]}
assert.ok(validClaims(cx,reasonState))
assert.ok(canIssue(cx,reasonState))
// Gate 2 regression: boundary caution clause inside multi-clause cell rewrite must pass canIssue
const r16Draft='R16C11 首次达线后已经完全恢复。'
const r16Rewrite='R16C11 第 2 期首次达线，第 3 期再次低于回升线，不代表完全恢复。'
const r16Rows=checkClaims(cx,r16Draft)
const r16Ev=sentenceEvidence(cx,r16Rows)
assert.ok(checkClaims(cx,r16Rewrite).every(r=>r.verdict==='支持'),'R16C11 带不代表完全恢复警示子句应全部判定支持')
assert.ok(validRewrite({rewrite:r16Rewrite,reason:'R16C11 首达后再次低于回升线，不能认定为完全恢复。'},r16Draft,r16Ev))
assert.equal(validateAndProcessRewrite(r16Draft,r16Rewrite,r16Ev).accepted,true)
const r16Finding={type:'表述不当',evidenceIds:['followup/R16C11'],rewrite:r16Rewrite,confidence:0.9,reason:'首达后第 3 期再次低于回升线'}
const r16State={...initialClaims(cx),checkedAt,draft:r16Draft,rows:r16Rows.map(r=>({...r,decision:'接受建议',ai:{...ai,evidenceIds:r16Finding.evidenceIds},finding:r16Finding,reviewer:'甲',reason:'采纳改写',decidedAt:checkedAt}))}
assert.ok(validClaims(cx,r16State))
assert.ok(canIssue(cx,r16State),'R16C11 第 2 期首次达线，第 3 期再次低于回升线，不代表完全恢复。应通过 canIssue')
// Gate 2 regression: control chars (\u001b ESC, \u007f DEL, \u200e LRM) must be rejected everywhere
for(const ch of ['\u001b','\u007f','\u200e']){
  assert.ok(!validRewrite({rewrite:'5 格首次达线'+ch+'。',reason:'含控制符'},cases[0].sentence,cases[0].evidence))
  assert.ok(!validRewrite({rewrite:'5 格首次达线。',reason:'原因含控制符'+ch},cases[0].sentence,cases[0].evidence))
  assert.ok(!validFinding({...finding,rewrite:'5 格首次达线'+ch+'。'},cases[0].evidence))
  assert.ok(!grounded('5 格首次达线'+ch+'。',cases[0].evidence))
  assert.equal(validateAndProcessRewrite(cases[0].sentence,'5 格首次达线'+ch+'。',cases[0].evidence).accepted,false)
}
// Gate 2 regression: meta.calls up to 200 remains valid
assert.ok(validClaims(cx,{...reasonState,meta:{...reasonState.meta,model:services[1],calls:30}}))
state.rows[0].finding={...finding,rewrite:'已经完全恢复。'}
assert.ok(!canIssue(cx,state))
state.rows[0].ai={...ai,evidenceIds:['fake']}
assert.ok(!validClaims(cx,state))
// M2: rewrite post-processing, grounding reconciliation, 9.5s deadline, 502 retry and joint sessionStorage cache
assert.deepEqual(splitClausesByPeriod('5 格首次达线。5 格首次达线。'),['5 格首次达线','5 格首次达线'])
assert.equal(dedupeConsecutiveClauses('5 格首次达线。5 格首次达线。'),'5 格首次达线。')
assert.equal(countSentences('5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。'),1)
assert.equal(countSentences('5 格首次达线。4 格随访缺测未定。'),2)
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线，4 格随访缺测未定。'),'5 格首次达线，4 格随访缺测未定。')
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线。5 格首次达线。'),'5 格首次达线。')
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线。4 格随访缺测未定。'),null)
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线，4 格随访缺测未定，当前试验未提供独立因果对照。'),null)

const demoRows=checkClaims(cx,demoDraft)
const demoEv=sentenceEvidence(cx,demoRows)
assert.ok(grounded('9 格持续降绿，5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。',demoEv))
assert.ok(postProcessRewrite(demoDraft,'9 格持续降绿，5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。')!==null)
assert.equal(validateAndProcessRewrite(demoDraft,'9 格持续降绿，其中 5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。',demoEv).accepted,true)
assert.equal(validateAndProcessRewrite('8 格完全恢复','8 格首次达线。',demoEv).accepted,false)
assert.equal(validateAndProcessRewrite(demoDraft,'5 格首次达线。4 格缺测未定。',demoEv).accepted,false)
assert.equal(validateAndProcessRewrite('R16C11 首次达线后完全恢复', '5 格首次达线。', cases[2].evidence).accepted,false)
assert.equal(validateAndProcessRewrite('4 格缺测未定', '4 格已经完全恢复。', demoEv).accepted,false)
assert.equal(reviewTimeoutMs,8000)

const storeMap=new Map()
globalThis.sessionStorage={
  getItem:k=>storeMap.get(k)??null,
  setItem:(k,v)=>storeMap.set(k,String(v)),
  removeItem:k=>storeMap.delete(k),
  clear:()=>storeMap.clear(),
  key:i=>[...storeMap.keys()][i]??null,
  get length(){return storeMap.size}
}
globalThis.__JINSHA_TEST_AI_URL__='https://worker.example/'
const origFetch=globalThis.fetch
try{
  let networkCalls=0
  let failOnce=true
  globalThis.fetch=async(_,options)=>{
    networkCalls++
    const req=JSON.parse(options.body)
    if(req.task==='extract-claims'){
      return Response.json({model:req.model,promptVersion:extractVersion,result:{claims:[
        {quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}
      ]},usage:{tokens:111}})
    }
    if(req.task==='review-sentence'){
      if(failOnce&&req.sentence===demoDraft){
        failOnce=false
        return new Response(null,{status:502})
      }
      const res=req.sentence===demoDraft
        ?{rewrite:'5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。',reason:'已按证据改写为首次达线、缺测未定与同期变化边界。',
          claims:[{quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}]}
        :{type:'越权结论',evidenceIds:['summary'],rewrite:'5 格首次达线。4 格随访缺测未定。',confidence:0.9}
      return Response.json({model:req.model,promptVersion:reviewVersion,result:res,usage:{tokens:222}})
    }
    throw new Error('unexpected task '+req.task)
  }
  await warmupBriefExample(demoDraft,demoEv,info.runId)
  assert.equal(networkCalls,2,'预热应仅发起 1 次合并 review + 1 次 502 后单次重试（不再单独发起 extract）')
  // Repeat checks of same text must trigger 0 network requests
  const extCached=await extractClaims(demoDraft,new AbortController().signal,info.runId)
  const revCached=await reviewSentence(demoDraft,demoEv,new AbortController().signal,info.runId)
  assert.equal(networkCalls,2,'同文重复核查必须 0 次网络请求')
  assert.equal(revCached.httpRequests.length,0)
  assert.equal(revCached.httpStatus,200)
  assert.equal(revCached.stage,'received_adopted')
  assert.ok(extCached&&extCached.claims.length===1)
  assert.equal(revCached.finding?.rewrite,'5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。')
  assert.equal(revCached.finding?.reason,'已按证据改写为首次达线、缺测未定与同期变化边界。')
  // Rewrite with sentence count mismatch is discarded cleanly without breaking validClaims
  const badLenSentence='五处已经完全恢复，四处仍在退化'
  const badRev=await reviewSentence(badLenSentence,cases[0].evidence,new AbortController().signal,info.runId)
  assert.equal(badRev.finding,undefined)
  assert.deepEqual(badRev.ai.evidenceIds,[])
  assert.equal(badRev.stage,'received_rejected')
  assert.match(badRev.discardReason,/跨句|断句/)
  assert.equal(badRev.httpRequests.length,1)
  assert.equal(networkCalls,3)
  // Second check on discarded sentence also hits cache (0 network requests) and keeps discardReason
  const badRev2=await reviewSentence(badLenSentence,cases[0].evidence,new AbortController().signal,info.runId)
  assert.equal(badRev2.finding,undefined)
  assert.equal(badRev2.httpRequests.length,0)
  assert.match(badRev2.discardReason,/跨句|断句/)
  assert.equal(networkCalls,3)
}finally{
  globalThis.fetch=origFetch
  delete globalThis.__JINSHA_TEST_AI_URL__
  delete globalThis.sessionStorage
}

console.log('证据与数字校验、三句请求、代理边界、助手、超时、502退避、缓存预热、后处理、人工裁决与签发回归通过（模拟上游）。')
