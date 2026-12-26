import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {claimModel,parseHints} from '../server/claim-analysis.ts'
import {classifyClaims} from '../server/agent-cloud.ts'
import {trialCsv} from '../src/meeting-trial.ts'
import {checkClaims,initialClaims,canIssue,validClaims,reviewedText,demoDraft,rulesOnly,sentenceEvidence} from '../src/claim-review.ts'
import {validateAndProcessRewrite} from '../src/ai-rewrite.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,rows:cells,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}
const initial=initialClaims(cx)
assert.equal(initial.draft,demoDraft)
assert.ok(validClaims(cx,initial))
assert.ok(!canIssue(cx,initial))
const rows=checkClaims(cx,demoDraft)
assert.deepEqual(rows.map(r=>r.kind),['unit','complete','degrading','causal'])
for(const row of rows){
  assert.equal(row.text,demoDraft.slice(row.start,row.end))
  assert.notEqual(row.verdict,'支持')
  assert.ok(row.refs.every(r=>r.id.startsWith(info.runId+'/'+r.cell+'/'+info.frames[r.frame].start+'/')))
}
const confirmed=rows[1].refs.filter(r=>r.cell==='R16C11')
assert.deepEqual(confirmed.map(r=>r.value),[-.00075,-.00415,-.05085,0])
assert.ok(rows[0].refs.every(r=>r.id.endsWith('/rainId')&&r.value===20))
assert.ok(rows[2].refs.every(r=>r.id.endsWith('/validity')&&r.value===r.valid))
const example=structuredClone(cx.visible.find(c=>c.id==='R16C11'))
const frames=info.frames.filter(f=>f.phase!=='after'||f.step<=5)
const late={...cx,visible:[example],info:{...info,frames}}
example.delta.splice(-8,8,0,0,0,-.04,.01)
const laterDrop=checkClaims(late,'R16C11持续回升')[0]
assert.equal(laterDrop.verdict,'矛盾')
assert.ok(laterDrop.refs.some(r=>frames[r.frame].step===4&&r.value===-.04))
assert.equal(rows[2].refs.length,16)
assert.deepEqual(rows[2].refs.filter(r=>r.cell==='R16C10').map(r=>info.frames[r.frame].step),[4,6,7,8])
const check=text=>checkClaims(cx,text)[0]
assert.match(check('多数地块已恢复到事件前水平').gaps.join(),/分母.*地块.*事件前水平/)
assert.equal(check('五格首次达线').verdict,'支持')
assert.equal(check('六格首次达线').verdict,'矛盾')
assert.equal(check('4格因随访缺测未定').verdict,'支持')
assert.equal(check('R19C14第2期首次达线').verdict,'矛盾')
assert.equal(check('R19C14第3期首次达线').verdict,'支持')
assert.equal(check('R16C10首次达线').verdict,'矛盾')
assert.equal(check('R99C99第2期首次达线').refs.length,0)
assert.equal(check('奔子栏有5格首次回升').refs.length,0)
assert.equal(check('2024年5月有5格首次回升').refs.length,0)
assert.equal(check('5格首次达到−0.03回升线').verdict,'矛盾')
assert.notEqual(check('5格并未达线').verdict,'支持')
assert.equal(check('全流域有5格首次回升').verdict,'范围不明')
assert.equal(check('R16C11持续回升').verdict,'矛盾')
for(const text of ['奔子栏，5 格首次达线','木里样区首次达线5格','全县5格首次达线','5格无缺测未定','5格没有首次回升','4格并非缺测未定','错配地区5格首次达线','一百格持续下降','5格首次达线65%','5格首次达线引发林损']){
  assert.ok(checkClaims(cx,text).every(r=>r.verdict!=='支持'),text)
}
const checkedAt=new Date().toISOString()
const state={...initial,checkedAt,rows}
assert.ok(validClaims(cx,state))
assert.ok(!canIssue(cx,state))
const accepted={...state,rows:rows.map(row=>({...row,reviewer:'乙',reason:'逐期核查',decision:'接受建议',decidedAt:checkedAt}))}
assert.ok(canIssue(cx,accepted))
for(const replacement of ['R16C10第999期未定','R16C11第999期持续降绿','R16C11第999期首次达线','R16C10第2期未定','R16C11第2期第3期首次达线']){
  const revised=structuredClone(accepted)
  Object.assign(revised.rows[0],{decision:'修改',replacement})
  assert.equal(check(replacement).verdict,'范围不明',replacement)
  assert.ok(!canIssue(cx,revised),replacement)
}
const revised=structuredClone(accepted)
Object.assign(revised.rows[1],{decision:'修改',replacement:'R19C14第3期首次达线。'})
assert.ok(canIssue(cx,revised))
assert.ok(check(revised.rows[1].replacement).refs.every(r=>r.cell==='R19C14'))
revised.rows[1].replacement='R19C14第3期首次达线'
assert.match(reviewedText(revised),/R19C14第3期首次达线。4 格/)
assert.match(reviewedText(accepted),/165.*9.*5.*4.*建议/)
assert.ok(!validClaims({...cx,visible:cx.visible.slice(1)},accepted))
assert.ok(!validClaims({...cx,selection:cx.selection+'&search=R16'},accepted))
for(const mutate of [s=>s.rows[1].suggestion='全部恢复',s=>s.rows[1].refs[0].frame=3,s=>s.rows[0].refs[0].id='伪造',s=>s.draft='已改稿']){
  const copy=structuredClone(accepted)
  mutate(copy)
  assert.ok(!validClaims(cx,copy))
}
for(const change of [{decision:'要求补证'},{reason:''},{decision:'修改',replacement:'干旱导致退化。'}]){
  const copy=structuredClone(accepted)
  Object.assign(copy.rows[0],change)
  assert.ok(!canIssue(cx,copy))
}
const quote='旱情是林木损失的根源'
const hints=[{index:0,quote,kind:'causal'}]
assert.equal(parseHints(hints,['其他句子']),null)
assert.equal(checkClaims(cx,quote,{...rulesOnly,hints})[0].kind,'causal')
assert.equal(checkClaims(cx,'原文已改',{...rulesOnly,hints})[0].kind,'other')

// Exercise the service adapter without reading a real key or calling a provider.
process.env.JINSHA_AGENT_MODEL='off'
assert.equal((await classifyClaims([quote],new AbortController().signal)).calls,0)
process.env.JINSHA_AGENT_MODEL='test'
process.env.JINSHA_ZHIPU_API_KEY='test-only'
const original=globalThis.fetch
try{
  globalThis.fetch=async (_,options)=>{
    const input=JSON.parse(options.body)
    assert.equal(input.model,claimModel)
    assert.equal(input.messages[1].content,JSON.stringify([quote]))
    return Response.json({choices:[{message:{content:JSON.stringify({hints})}}],usage:{total_tokens:68}})
  }
  const result=await classifyClaims([quote],new AbortController().signal)
  assert.equal(result.calls,1)
  assert.equal(result.tokens,68)
  assert.deepEqual(result.hints,hints)
  globalThis.fetch=async ()=>Response.json({choices:[{message:{content:'{"hints":[]}'}}]})
  assert.equal((await classifyClaims([quote],new AbortController().signal)).hints.length,0)
}finally{globalThis.fetch=original}
const csv=trialCsv()
assert.equal(csv.charCodeAt(0),0xfeff)
const [columns,...trials]=csv.trimEnd().split('\r\n').map(line=>line.split(','))
assert.equal(trials.length,18)
assert.equal(new Set(trials.map(r=>r[1])).size,6)
assert.ok(trials.every(r=>r.length===columns.length&&r[1][Number(r[2])-1]===r[4]&&r.slice(6).every(field=>field==='')))
for(const method of 'ABC')for(const round of ['1','2','3']){
  assert.equal(trials.filter(r=>r[4]===method&&r[2]===round).length,2)
}
const demoEv=sentenceEvidence(cx,rows)
assert.equal(validateAndProcessRewrite(demoDraft,'石鼓南侧 9 格林地中，5 格首次达线，4 格缺测未定。',demoEv).accepted,false,'必须拒绝「9 格林地」误用量词')
assert.equal(validateAndProcessRewrite(demoDraft,'石鼓南侧 9 格中，5 格首次达线，4 格缺测未定，说明偏干事件造成持续降绿，但历史观测仅显示同期变化。',demoEv).accepted,false,'必须拒绝「说明…造成」无因果对照断言')
console.log('Claim review verified: scope, original spans, 5/4 evidence, rulings, model validation and fallback.')
