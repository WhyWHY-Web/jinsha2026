import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { runEcologyAgent,planAgentTask } from '../server/agent.ts'
import { evaluateEcology } from '../server/ecology.ts'
import { constrainAgent } from '../src/agent-layout.ts'
import { restoreAgentTask,nextAgentStep } from '../src/agent-task.ts'
import { assessmentComparisonValues } from '../src/assessment-export.ts'

process.env.JINSHA_AGENT_MODEL='off'
const sourceData=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const {stations}=JSON.parse(await readFile(new URL('../../系统/data/stations.json',import.meta.url),'utf8'))
let writes=0
const context={sourceData,stations,overrides:()=>({}),submitRemote:async()=>{writes++;throw new Error('Read tasks must not write')}}
const prompt='先定位石鼓，再比较2020年和2025年的NDVI，最后列出来源'
const input={prompt,stationId:'leibo',year:2022,scenario:'baseline'}
const plan=await runEcologyAgent({...input,phase:'plan'},context)
assert.deepEqual(plan.plan.map(step=>step.id),['locate','compare','evidence','summary'])
const current=await evaluateEcology(sourceData,new URLSearchParams({scope:'station:shigu',year:'2025'}))
const earlier=await evaluateEcology(sourceData,new URLSearchParams({scope:'station:shigu',year:'2020'}))
let comparison
for(const step of plan.plan) {
  const reply=await runEcologyAgent({...input,phase:'step',stepId:step.id,expectedRun:comparison?.facts.sha256},context)
  assert.equal(reply.mode,'local')
  if(step.id==='locate')assert.equal(reply.action.stationId,'shigu','The named station overrides the currently inspected one')
  if(step.id==='compare') {
    comparison=reply
    assert.equal(reply.facts.current,current.stations[0].ndvi)
    assert.equal(reply.facts.earlier,earlier.stations[0].ndvi)
    assert.ok(Math.abs(reply.facts.delta-(current.stations[0].ndvi-earlier.stations[0].ndvi))<1e-10)
    assert.equal(reply.facts.count,1)
    assert.match(reply.answer,/2020.*0\.4188.*2025.*0\.4889.*\+0\.0701/s)
    assert.equal(reply.action.compareYear,2020)
    assert.equal(reply.action.year,2025)
  }
  if(step.id==='evidence')assert.match(reply.answer,/MODIS MOD13Q1.*NDVI/s)
  if(step.id==='summary')assert.match(reply.answer,/研究摘要.*2020.*2025/s)
}
assert.equal(writes,0)
await assert.rejects(()=>runEcologyAgent({...input,phase:'step',stepId:'shell'},context),/白名单/)
await assert.rejects(()=>runEcologyAgent({...input,phase:'step',stepId:'summary',expectedRun:'old-version'},context),/版本已变化/)
assert.equal(planAgentTask({prompt:'把石鼓2020年降水修正为2025，再比较变化'},stations).length,0,'Writes must never be planned as an automatic read sequence')
for(const metric of ['EEI','气温','降水','林地占比']) {
  const reply=await runEcologyAgent({prompt:`对比石鼓2020年和2025年的${metric}`},context)
  assert.match(reply.answer,/2020.*2025.*变化/s)
  assert.ok(reply.evidence.some(row=>row.detail.includes('SHA-256')))
  assert.ok(reply.facts.count>0)
}
const a=await evaluateEcology(sourceData,new URLSearchParams({scope:'basin',year:'2025',compareYear:'2016'}))
const b=await evaluateEcology(sourceData,new URLSearchParams({scope:'basin',year:'2025',compareYear:'2020'}))
assert.equal(assessmentComparisonValues(a,'current').eei,assessmentComparisonValues(b,'current').eei)
assert.equal(assessmentComparisonValues(a,'change').eei,-.0803)
assert.equal(assessmentComparisonValues(b,'change').eei,-1.0772)
const reply={answer:'Preserved result',evidence:[],mode:'local'}
const saved={id:'fixture',prompt,input,createdAt:'2026-12-03',steps:[{id:'locate',label:'定位',state:'done',reply},{id:'compare',label:'比较',state:'running'}]}
const restored=restoreAgentTask(saved)
assert.equal(nextAgentStep(restored),1)
assert.equal(restored.steps[0].reply.answer,reply.answer)
assert.equal(restored.steps[1].state,'queued')
assert.equal(restoreAgentTask({...saved,steps:[{id:'locate',state:'done'}]}),null)
for(const viewport of [{width:1920,height:1080},{width:390,height:844},{width:360,height:320},{width:1280,height:720,left:92},{width:390,height:844,bottom:67}]) {
  for(const dock of ['float','left','right']) {
    const box=constrainAgent({x:5000,y:-100,width:640,height:900,dock},viewport)
    assert.ok(box.x>=(viewport.left??0)+8 && box.y>=8)
    assert.ok(box.x+box.width<=viewport.width-8)
    assert.ok(box.y+box.height<=viewport.height-(viewport.bottom??36))
  }
}
console.log('Verified four real research steps, both NDVI years and +0.0701 change, EEI/temperature/rainfall, evidence hashes, read-only whitelist, version changes, interval comparisons, task restoration and viewport constraints.')
