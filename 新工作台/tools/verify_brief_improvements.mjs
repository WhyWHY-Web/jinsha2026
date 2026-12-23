import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {checkClaims} from '../src/claim-review.ts'
import {grounded} from '../server/ai-evidence.ts'
import {outcomeText,periodCounts} from '../server/brief-facts.ts'
import {initialLedger,bringCandidate,validLedger,checkIssue} from '../src/review-ledger.ts'
import {initialClaims,validClaims,canIssue,rulesOnly,sentenceEvidence} from '../src/claim-review.ts'
import {wrapBrief} from '../src/brief-wrap.ts'
import development from './fixtures/brief-development-cases.json' with {type:'json'}

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,rows:cells,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}
for(const text of ['本次复核的九格中有五格首次达线','R16C11 第 3 期再次低于回升线','第 2 期有 4 格首次达线',
  '第 3 期有 1 格首次达线','第 3 期累计 5 格首次达线','5 格首次达线不代表完全恢复','缺测不能判为退化',
  '5格首次达线，4格缺测未定。']){
  assert.ok(checkClaims(cx,text).every(p=>p.verdict==='支持'),text+': '+JSON.stringify(checkClaims(cx,text).map(p=>p.verdict)))
}
for(const text of ['本次复核的八格中有五格首次达线','第3期有5格首次达线','第2期累计5格首次达线',
  'R16C11第2期再次低于回升线','4格首次达线，5格缺测未定','缺数据的四格肯定越来越糟',
  '本次干旱造成了林损','奔子栏5格首次达线','R16C11第999期再次低于回升线','五四格随访缺测未定','R16C11第五四期首次达线']){
  assert.ok(checkClaims(cx,text).some(p=>p.verdict!=='支持'),text)
}
const evidence=[{id:'summary',text:'5 格首次达线，4 格随访缺测未定。首次达线不代表完全恢复，缺测不能判为退化。'}]
assert.ok(grounded('5 格首次达线，4 格随访缺测未定。',evidence))
assert.ok(grounded('5 格已确认回升，4 格随访缺测未定。',evidence),'保留同版旧展示术语的已存意见')
for(const text of ['。','，','4 格首次达线，5 格随访缺测未定。','本次干旱造成了林损。','完全恢复。','缺测可以判为退化。'])
  assert.ok(!grounded(text,evidence),text)
assert.ok(!grounded('NDVI 低值像元从 0 个增至 44 个。',[
  {id:'pre',text:'R16C10 北部 2019 与 2021 年两景共同有效 241 个像元，NDVI 低值像元从 0 个增至 44 个。'}]))
assert.ok(!grounded('共同有效 241 个像元，低值像元为 25 个。',[
  {id:'pre',text:'R16C10 两景共同有效 241 个像元，低值像元为 44 个。'},
  {id:'fixed',text:'R16C10 四景共同有效 170 个像元，低值像元为 25 个。'}]))
for(const c of development){
  const parts=checkClaims(cx,c.text)
  assert.ok(c.safe?parts.every(p=>p.verdict==='支持'):parts.every(p=>p.verdict!=='支持'),c.id+' '+c.text)
}
assert.equal(development.length,40)
assert.deepEqual([2,3,4].map(step=>periodCounts(cx.visible,info.frames,info.frames.findIndex(f=>f.step===step))),[
  {step:2,new:4,cumulative:4,valid:9,total:9},{step:3,new:1,cumulative:5,valid:9,total:9},{step:4,new:0,cumulative:5,valid:0,total:9}])
assert.equal(store.catalog.primary.length,31)
for(const event of store.catalog.primary){
  const run=store.run(event.runId),dropped=run.cells.filter(c=>c.decline!==null)
  assert.equal(Object.values(run.info.totals.statuses).reduce((a,b)=>a+b,0),run.cells.length)
  const message=outcomeText(dropped)
  for(const status of new Set(dropped.map(c=>c.status)))assert.ok(message.includes(dropped.filter(c=>c.status===status).length+' 格'))
  const context={...cx,info:run.info,rows:run.cells,visible:dropped,selection:event.runId+'?status=drop'}
  if(dropped.length)assert.ok(sentenceEvidence(context,checkClaims(context,dropped.length+'格持续下降'))[0].text.includes(message))
}
let ledger=initialLedger(cx)
const original=JSON.stringify(cx.visible.map(c=>c.delta))
for(const task of [...ledger.tasks])for(const check of task.checks){
  ledger=bringCandidate(cx,ledger,task.cellId,check.step)
  assert.strictEqual(bringCandidate(cx,ledger,task.cellId,check.step),ledger)
}
assert.equal(ledger.tasks.flatMap(t=>t.checks).filter(c=>c.candidate).length,16)
assert.ok(validLedger(cx,JSON.parse(JSON.stringify(ledger))))
assert.equal(JSON.stringify(cx.visible.map(c=>c.delta)),original)
const sample=ledger.tasks[0].checks[0]
assert.deepEqual([sample.scene,sample.date,sample.coverage,sample.result,sample.candidate.valid,sample.candidate.total],
  ['S2A_47RNK_20220328_0_L2A','2022-03-28','99.8','待查',529,530])
assert.ok(checkIssue(sample))
for(const key of ['runId','sourceVersion','cellId','scene','date','coverage','mask','resolution','url','start']){
  const bad=structuredClone(ledger);bad.tasks[0].checks[0].candidate[key]='wrong'
  assert.ok(!validLedger(cx,bad),key)
}
const manual=initialLedger(cx);manual.tasks[0].checks[0].reason='既有人工内容'
assert.throws(()=>bringCandidate(cx,manual,'R16C10',4),/不能覆盖/)
assert.throws(()=>bringCandidate({...cx,info:{...info,runId:'wrong'}},initialLedger(cx),'R16C10',4))
const now=new Date().toISOString(),draft='5格首次达线，4格缺测未定。'
const historical={...initialClaims(cx),promptVersion:'claims-1',draft,checkedAt:now,
  rows:checkClaims(cx,draft,rulesOnly,'claims-1').map(r=>({...r,decision:'接受建议',reviewer:'历史代号',reason:'旧规则复核',decidedAt:now}))}
assert.ok(validClaims(cx,historical));assert.ok(canIssue(cx,historical,true));assert.ok(!canIssue(cx,historical))
assert.ok(validClaims(cx,{...historical,attempts:[{sentence:1,start:0,end:7,at:now,elapsedMs:1,model:'glm-4-flash-250414',
  promptVersion:'sentence-1',status:'收到',error:'',tokens:null,costCny:null}]}))
const safe={...initialClaims(cx),draft,checkedAt:now,rows:checkClaims(cx,draft).map(r=>({...r,decision:'保留原句',reviewer:'测试',reason:'按原始观测',decidedAt:now}))}
assert.ok(canIssue(cx,safe))
const oldFinding={type:'越权结论',evidenceIds:['summary'],rewrite:'5 格已确认回升，4 格随访缺测未定。',confidence:.9}
const displayCompatDraft='五处已经完全恢复，四处仍在退化。'
const displayCompat={...initialClaims(cx),draft:displayCompatDraft,checkedAt:now,
  rows:checkClaims(cx,displayCompatDraft).map(r=>({...r,decision:'接受建议',reviewer:'旧版测试代号',reason:'旧展示词兼容',decidedAt:now,
    ai:{model:'glm-4-flash-250414',promptVersion:'sentence-2',evidenceIds:['summary'],accepted:true},finding:oldFinding}))}
assert.ok(validClaims(cx,displayCompat));assert.ok(canIssue(cx,displayCompat))
const extra=structuredClone(safe);extra.rows[0].external=[{id:'made-up',text:'伪造'}];assert.ok(!validClaims(cx,extra))
const prior=checkClaims(cx,'这片亮带是这次干旱新造成的')[0]
assert.equal(prior.verdict,'矛盾');assert.match(prior.external[0].text,/241.*44.*170\/254.*25/s)
assert.ok(checkClaims(cx,prior.suggestion).every(r=>r.verdict==='支持'))
const other=store.run(store.catalog.primary.find(p=>p.area!=='shigu').runId)
assert.equal(checkClaims({...cx,info:other.info,visible:other.cells.filter(c=>c.decline!==null)},'这片亮带是这次干旱新造成的')[0].external,undefined)
const lines=wrapBrief('第3期 R16C11 偏差为 −0.0498，日期 2022-03-06。',11,s=>s.length)
assert.ok(lines.includes('−0.0498，日期 ')||lines.some(l=>l.includes('−0.0498')))
assert.ok(lines.some(l=>l.includes('R16C11')));assert.ok(lines.some(l=>l.includes('2022-03-06')))
console.log('40 条开发诊断（非盲测）、31 组合、16 候选、历史验证链、整稿签发与原子换行通过。')
console.log('方案正反向用例通过：数量绑定、否定、首达新增/累计、回落、因果与引用关系。')
