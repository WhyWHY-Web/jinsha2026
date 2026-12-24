import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {runEcologyAgent} from '../server/agent.ts'
import {recoveryService} from '../server/recovery.ts'
import {assessmentInputs} from '../server/ecology.ts'
import {filterQuery} from '../server/recovery-common.ts'
import {forestAnswerFacts} from '../server/brief-facts.ts'
import {validAnswer} from '../server/ai-request.ts'

process.env.JINSHA_AGENT_MODEL='off'
const sourceData=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const newData=fileURLToPath(new URL('../data/',import.meta.url))
const {stations}=await assessmentInputs(sourceData)
const reader=recoveryService(newData,()=>assert.fail('read only'),false)
const {primary}=await reader.catalog()
const {runId}=primary.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')
const info=await reader.info(runId)
const all=await reader.cells(runId)
const home={page:'meeting',cell:'R16C11',frame:info.frames.length-1,where:'status=drop',runId,selection:runId+'?status=drop'}
const context={sourceData,newData,stations,overrides:()=>({}),recovery:async()=>reader,
  submitRemote:async()=>assert.fail('must not run a task'),planWithCloud:async()=>assert.fail('do not transmit grid questions')}
const ask=(prompt,r={},extra={},tools=context)=>runEcologyAgent({
  year:2025,scope:'basin',phase:'plan',prompt,study:{recovery:{...home,...r}},...extra
},tools)
const first=await ask('这一格怎么判的？')
assert.match(first.answer,/R16C11.*第 2 期/)
assert.match(first.answer,/-0\.00075.*-0\.00415.*-0\.02/s)
assert.match(first.answer,/第 3 期.*-0\.05085/)
assert.match(first.answer,/第 8 期.*缺测/)
assert.ok(first.forest.next)
assert.equal(first.forest.traces.length,1)
const trace=first.forest.traces[0]
assert.equal(trace.status,'confirmed')
assert.equal(trace.confirm,2)
assert.equal(trace.points.filter(p=>p.step).length,8)
assert.equal(trace.points.find(p=>p.step===8).delta,null)
assert.equal(trace.points.find(p=>p.step===2).value,0.7261)
assert.equal(trace.points.find(p=>p.step===2).base,0.73025)
const firstSource=[{id:'E1',text:forestAnswerFacts(first.forest).join('')}]
assert.ok(validAnswer({parts:[{id:'E1',text:'R16C11 第 2 期首次达线。'}]},firstSource))
assert.ok(!validAnswer({parts:[{id:'E1',text:'R16C10 第 2 期首次达线。'}]},firstSource))
const third=await ask('R16C11 第 3 期偏差是多少？')
assert.ok(validAnswer({parts:[{id:'E1',text:'R16C11 第 3 期 NDVI 同季偏差为 -0.05085。'}]},
  [{id:'E1',text:forestAnswerFacts(third.forest).join('')}]))
assert.ok(first.evidence.some(row=>row.url?.includes('cell=R16C11')&&row.url.includes(runId)))
assert.ok(first.evidence.every(row=>!row.url||row.url.startsWith('?scene=dashboard&board=study&')))
const gap=await ask('为什么第六期缺测？',{}, {useCloud:true})
assert.match(gap.answer,/第 6 期.*0\s*\/\s*4.*边缘质量/s)
assert.equal(gap.forest.traces[0].points[gap.forest.frame].step,6)
assert.match((await ask('第四期呢？')).answer,/高气溶胶.*3.*年/s)
assert.match((await ask('第3期为什么又掉下去了？')).answer,/-0\.05085/)
assert.match((await ask('当前林格海拔多少、坡向如何？')).answer,/R16C11.*m.*316\.6°/s)
assert.match((await ask('这格能证明干旱导致森林退化吗？')).answer,/不能.*(?:因果|证明|归因)/s)
assert.match((await ask('缺测是不是没恢复？')).answer,/缺测.*不能.*(?:未|没).*回?复?/s)
const other=await ask('R16C10 呢？')
assert.match(other.answer,/R16C10.*未定/)
assert.match(other.answer,/4、6、7、8/)
const prior={forest:other.forest.context,prompt:'R16C10 呢？'}
assert.match((await ask('为什么？',{}, {history:[prior]})).answer,/R16C10/)
assert.match((await ask('那第七期呢',{}, {history:[prior]})).answer,/R16C10.*第 7 期/)
assert.match((await ask('当前格呢？',{}, {history:[prior]})).answer,/R16C11/)
assert.match((await ask('它呢？',{cell:'R19C14'}, {history:[prior]})).answer,/R19C14/)
const pair=await ask('R16C11 和 R16C10 到底差在哪？')
assert.match(pair.answer,/R16C11.*第 2 期.*R16C10.*未定/s)
assert.equal(pair.forest.traces.length,2)
assert.match(pair.answer,/同一雨格|共享.*雨格|共用.*雨格/)
const batch=await ask('这9格中哪些需要优先补证？')
assert.equal(batch.forest.roster.length,4)
assert.deepEqual(batch.forest.roster.map(r=>r.id).sort(),all.filter(c=>c.status==='unknown').map(c=>c.id).sort())
assert.match(batch.answer,/缺测|未定/)
const summary=await ask('这批林格的恢复率是多少？')
assert.match(summary.answer,/5\s*\/\s*9.*55\.6%/)
assert.match(summary.answer,/4 格.*未定|未定.*4 格/)
const pitch=await ask('给我一段30秒答辩稿')
assert.match(pitch.answer,/石鼓南侧.*173.*165.*9.*5.*4/s)
assert.match(pitch.answer,/不能|无法|不代表/)
const briefSummary=await ask('给我一段整批汇报摘要')
assert.match(briefSummary.answer,/石鼓南侧.*173.*165.*9.*5.*4/s)
assert.doesNotMatch(briefSummary.forest.title,/答辩/)
const where=filterQuery({status:'unknown',search:'R16'}).toString()
const narrow={cell:'R16C10',where,selection:runId+'?'+where}
assert.match((await ask('R16C11 呢？',narrow)).answer,/不在.*筛选/)
assert.doesNotMatch((await ask('给我一段答辩稿',narrow)).answer,/5\s*\/\s*9|173 个|9 格/)
for(const [query,patch,re] of [
  ['这格怎么判的？',{selection:'tampered'},/指纹/],
  ['R99C99 的结论是什么？',{},/不在.*筛选/],
  ['第9期如何？',{},/随访期|期次/],
  ['当前林格怎么判定？',{cell:undefined},/选择.*林格/],
  ['当前林格怎么判定？',{runId:undefined},/选择|载入/],
  ['当前林格怎么判定？',{frame:999},/期次/],
  ['当前林格2014年怎么判的？',{},/研究窗口/]
])assert.match((await ask(query,patch)).answer,re,query)
const unavailable={...context,recovery:async()=>({...reader,source:async()=>{throw Object.assign(new TypeError('offline'),{code:'RECOVERY_MISSING'})}})}
const offline=await ask('第8期为什么缺测？',{}, {},unavailable)
assert.match(offline.answer,/0\s*\/\s*4/)
assert.doesNotMatch(offline.answer,/可靠性不合格|高气溶胶/)
assert.match(offline.notice,/原始|子格/)
assert.match((await ask('石鼓 2025 年 7 月降水和气温各是多少？')).answer,/235.*23\.59/)
assert.equal((await ask('比较不同海拔、坡向和土壤背景下的恢复能力')).study.tool,'recovery')
assert.equal((await ask('比较石鼓和岗拖2020年和2025年的NDVI')).plan[0].id,'compare')
const past=await ask('比较这两格',{compareCells:['R16C10']})
const updated=await ask('第 2 期呢',{compareCells:['R18C12']},{history:[{forest:past.forest.context}]})
assert.doesNotMatch(updated.answer,/R16C10/)
assert.match(updated.answer,/R16C11.*R18C12.*-0\.00415.*-0\.04295/s)
assert.match((await ask('这一格为什么判为持续下降')).answer,/2021-11-17.*2021-12-02.*-0\.063.*2021-12-03.*2021-12-18.*-0\.0376.*≤ -0\.03/s)
assert.match((await ask('R16C11 第 2 期和第 8 期各是多少')).answer,/第 2 期.*0\.7261.*第 8 期.*缺测/s)
assert.match(pair.answer,/第 2 期.*0\.12785/s)
assert.match((await ask('第 8 期比较 R16C10 和 R16C11')).answer,/第 2 期.*-0\.12785/s)
for(const q of ['R16C11和R16C11','比较R16C11和R16C10和R18C12'])assert.match((await ask(q)).answer,/两个不同/)
assert.deepEqual(batch.forest.roster.map(r=>[r.id,...r.priority]),[['R18C12',4],['R18C13',4],['R20C14',4],['R16C10',6,7]])
assert.match(batch.forest.roster.at(-1).reason,/2022-04-23.*2022-05-24/)
assert.doesNotMatch((await ask('这批回升率',narrow)).answer,/%/)
const {areas}=await reader.catalog()
for(const line of [-0.01,-0.02,-0.03]){
  const trial=await ask('这批林格回升线改成 '+String(line).replace('-','−')+' 会怎样？')
  assert.equal(trial.forest.requested,line)
  assert.deepEqual(trial.forest.tests.map(t=>[t.confirmed,t.unknown]),[[2,7],[5,4],[6,3]])
  const match=areas.find(a=>a.area===info.spec.area).choices.find(t=>Object.entries(info.spec).every(([k,v])=>t.spec[k]===(k==='tolerance'?-line:v)))
  const expected=await reader.cells(match.runId)
  for(const row of trial.forest.tests.find(t=>t.line===line).rows){
    const c=expected.find(c=>c.id===row.id)
    assert.deepEqual([row.status,row.confirm],[c.status,c.confirm])
  }
  assert.equal(trial.forest.tests[0].rows.find(r=>r.id==='R16C11').confirm,2)
  assert.equal(trial.forest.mainLine,-0.02)
  assert.equal(trial.forest.line,line)
  assert.equal((await ask('回升线改为 '+line,narrow)).forest.tests[0].rows.length,1)
}
assert.match((await ask('回升线改为 −0.025')).answer,/只支持/)
const oral='石鼓 2025 年 7 月下了多少雨'
const rain=await ask(oral)
assert.match(rain.answer,/235/)
assert.match((await ask('气温呢',{}, {history:[{prompt:oral,stationIds:rain.stationIds,metrics:['precip']}]})).answer,/23\.59/)
for(const field of ['base','level','validity','delta']){
  const corrupt=structuredClone(all)
  corrupt.find(c=>c.id===home.cell)[field][0]=999
  for(const question of ['第2期','这批回升率','回升线改成 −0.01'])assert.match((await ask(question,{}, {},{...context,recovery:async()=>({...reader,cells:async()=>corrupt})})).answer,/版本不一致/)
}
for(const name of ['AbortError','SyntaxError']){
  const tools={...context,recovery:async()=>({...reader,source:async()=>{throw Object.assign(new Error('invalid'),{name})}})}
  if(name==='AbortError')await assert.rejects(ask('第2期',{}, {},tools),{name})
  else assert.match((await ask('第2期',{}, {},tools)).answer,/解析/)
}
assert.match((await ask('R16C11 第 2 期和 8 期各是多少')).answer,/第 8 期.*缺测/s)
assert.match((await ask('这批第 9 期回升率')).answer,/期次/)
assert.match((await ask('R16C11 第 -1 期')).answer,/期次/)
const exchange=await ask('第 8 期比较 R16C11 和 R16C10')
assert.match((await ask('再交换顺序',{}, {history:[{forest:exchange.forest.context}]})).answer,/-0\.12785/)
const startTest=await ask('这批回升线改成 −0.01')
const followTest={history:[{forest:startTest.forest.context}]}
assert.equal((await ask('−0.02',{},followTest)).forest.requested,-.02)
assert.match((await ask('−0.025呢',{},followTest)).answer,/只支持/)
const solo=await ask('R16C11 回升线试算 -0.01')
const soloNext=await ask('那它改成 -0.03 呢？',{}, {history:[{forest:solo.forest.context}]})
assert.deepEqual(soloNext.forest.tests[0].rows.map(r=>r.id),['R16C11'])
assert.equal(soloNext.forest.line,-.03)
const sensitive=soloNext.forest.tests[0].rows
assert.equal(sensitive[0].confirm,2)
const switched=await ask('反过来，比较 2022-05-25',{}, {history:[{forest:updated.forest.context}]})
assert.match(switched.answer,/第 8 期.*缺测/s)
const shifted=await ask('这批林格回升线改为 -0.01')
const changedId=shifted.forest.tests[0].rows.find(r=>r.change).id
const stricter=await ask(changedId+' 试算回升线 -0.01')
assert.equal(stricter.forest.traces[0].confirm,null)
assert.equal(stricter.forest.line,-.01)
assert.equal(primary.length,31)
const statuses=new Set()
for(const event of primary){
  const run=await reader.info(event.runId)
  const rows=await reader.cells(event.runId)
  const r={runId:event.runId,where:'',selection:event.runId+'?',frame:run.frames.length-1,cell:rows[0]?.id,page:'map'}
  const output=await ask('当前筛选回升率',r)
  if(!rows.length){assert.match(output.answer,/没有林格/);continue}
  assert.deepEqual(output.forest.roster.map(c=>[c.id,c.status]),rows.map(c=>[c.id,c.status]))
  const byStatus=new Map(rows.map(c=>[c.status,c]))
  for(const [status,{id}] of byStatus){
    statuses.add(status)
    const result=await ask('当前林格怎么判的？',{...r,cell:id})
    assert.equal(result.forest?.traces[0].status,status,result.answer)
  }
  console.log(event.runId,rows.length,[...byStatus.keys()].join(','))
}
console.log('31 runs, statuses:',[...statuses])
console.log('Forest assistant verified against the current run, QA exclusions, follow-up, selection, paired cells, missing data and research scope.')
