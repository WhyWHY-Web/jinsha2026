import assert from 'node:assert/strict'
import { buildLearningSamples,learningMetrics,runLearningExperiment } from '../src/learning.ts'
import { runEcologyAgent,agentCapabilities } from '../server/agent.ts'
import { readAgentSources } from '../server/agent-sources.ts'
import { fileURLToPath } from 'node:url'
import { modelAnswerMatchesFacts } from '../server/agent-knowledge.ts'

const history=Object.fromEntries(Array.from({length:8},(_,station)=>['s'+station,Array.from({length:20},(_,year)=>({year:2000+year,value:.03*station+.001*year}))]))
const samples=buildLearningSamples({zero:[{year:2010,value:0},{year:2011,value:.2},{year:2012,value:.3},{year:2013,value:.4}],gap:[{year:2010,value:.1},{year:2011,value:null},{year:2012,value:.2},{year:2013,value:.3}]})
assert.equal(samples.length,1,'Missing years may not be filled or jumped over')
assert.equal(samples[0].x[0],0,'A measured zero remains a valid feature')
assert.equal(learningMetrics([1,1],[1,1]).r2,null,'Constant labels have no R²')
assert.throws(()=>runLearningExperiment({},'forest'),/至少/)
for(const model of ['forest','mlp']) {
  const result=runLearningExperiment(history,model)
  assert.ok(Math.max(...result.trainYears)<Math.min(...result.testYears),'Target years cannot cross the split')
  assert.ok(result.metrics.mae<.025,'The model must learn the station signal in the fixture')
  assert.ok(Number.isFinite(result.metrics.rmse))
  assert.deepEqual(result,runLearningExperiment(history,model),'A fixed seed must reproduce the run')
  const altered=structuredClone(history)
  for(const rows of Object.values(altered))rows.at(-1).value=.9
  const rerun=runLearningExperiment(altered,model)
  assert.deepEqual(result.predictions.map(row=>row.predicted),rerun.predictions.map(row=>row.predicted),'Unseen final-year labels must not influence training, scaling or prediction')
  if(model==='mlp')assert.ok(result.loss.at(-1).mse<result.loss[0].mse,'Backpropagation must reduce training error')
}
process.env.JINSHA_AGENT_MODEL='off'
let submitted=0
const context={sourceData:'not-needed-for-knowledge',stations:[{id:'shigu',name:'石鼓',lon:99.98,lat:26.88}],overrides:()=>({}),
  readStatus:async()=>({sources:[{label:'fixture-source',state:'failed',detail:'fixture-error'}]}),
  submitRemote:async()=>{submitted++;return {id:'fixture',name:'石鼓周边',stage:'queued'}}}
for(const prompt of ['后端是什么架构？','EEI 公式为什么不封顶？','机器学习和深度学习目前能运行什么？','后端如何修正异常数据？','Sentinel-2 如何处理最新影像？','土壤数据能否直接驱动模型？','数据库的证据如何校验？']) {
  const reply=await runEcologyAgent({prompt},context)
  assert.ok(reply.evidence.length>0,prompt)
  assert.notEqual(reply.action?.type,'showAssessment',prompt+' must not be misrouted to a generic assessment')
}
assert.equal(submitted,0,'Questions about processing must not submit a task')
const status=await runEcologyAgent({prompt:'后端当前运行状态如何？'},context)
assert.match(status.answer,/fixture-error/,'Status answers must use the actual callback')
for(const [prompt,type,field,value] of [
  ['打开算法中心','showData','tab','algorithms'],['添加现场资料','showData','tab','field'],
  ['打开成果中心','navigate','scene','results'],['切换二维地图','setMapView','view','flat'],
  ['隐藏河网','setMapView','enabled',false],['刷新资料','refreshData',null,null],
]) {
  const reply=await runEcologyAgent({prompt},context)
  assert.equal(reply.action?.type,type,prompt)
  if(field)assert.equal(reply.action[field],value,prompt)
}
const draft=await runEcologyAgent({prompt:'把当前区域2025年降水修正为900',scope:'zone:测试区域',stationId:'shigu'},context)
assert.equal(draft.action.type,'draftAmendment')
assert.equal(draft.action.scope,'zone:测试区域')
assert.equal(draft.action.stationId,undefined,'A currently inspected station must not replace the requested region')
assert.equal(draft.action.value,900)
assert.ok(agentCapabilities.commands.some(command=>command.id==='amend'))
const sources=await readAgentSources(fileURLToPath(new URL('../',import.meta.url)),'/api/ecology/amendments/preview 接口 revision')
assert.ok(sources.some(source=>source.text.includes('/api/ecology/amendments/preview')),'Backend answers must retrieve the actual route or documentation')
assert.ok(sources.every(source=>source.line>=1 && !source.file.includes('..')))
assert.equal(modelAnswerMatchesFacts('文档没有明确提到并发，通常使用数据库事务保护。',['amend']),false)
assert.equal(modelAnswerMatchesFacts('preview 预览后携带 revision，版本冲突返回 409，并填写来源。',['amend']),true)
console.log('Verified real RF/MLP training, missing/zero handling, temporal isolation, deterministic backtests, grounded backend routing and frontend/data commands.')
