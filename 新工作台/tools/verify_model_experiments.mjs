import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runLearningExperiment,learningResultsCsv } from '../src/learning.ts'
import { defaultProcessParameters,runProcessCoupling,scsRunoff } from '../src/process-models.ts'

const history=Object.fromEntries(Array.from({length:10},(_,station)=>['s'+station,Array.from({length:10},(_,year)=>({year:2016+year,value:.03*station+.001*year}))]))
const groups=[{id:'subbasin:1',name:'小流域 1',kind:'subbasin',stationIds:['s0','s1','s2','s3','s8']},{id:'subbasin:2',name:'小流域 2',kind:'subbasin',stationIds:['s4','s5','s6','s7','s9']}]
for(const model of ['svr','boost','lstm']) {
  const result=runLearningExperiment(history,model)
  assert.ok(result.metrics.mae<.03,model+' must learn the fixture station signal')
  assert.ok(result.loss.at(-1).mse<result.loss[0].mse,model+' training reduces actual MSE')
  assert.deepEqual(result,runLearningExperiment(history,model),model+' deterministic training')
  const altered=structuredClone(history)
  for(const rows of Object.values(altered))rows.at(-1).value=.9
  assert.deepEqual(result.predictions.map(row=>row.predicted),runLearningExperiment(altered,model).predictions.map(row=>row.predicted),model+' final labels cannot affect predictions')
  const spatial=runLearningExperiment(history,model,{validation:'subbasin',groups})
  for(const fold of spatial.folds) {
    assert.ok(fold.trainStations.every(id=>!fold.testStations.includes(id)))
    assert.ok(Math.max(...fold.trainYears)<Math.min(...fold.testYears))
  }
  assert.ok(learningResultsCsv(spatial).includes(model))
  console.log(model,JSON.stringify({mae:result.metrics.mae,initialMse:result.loss[0].mse,finalMse:result.loss.at(-1).mse}))
}
assert.equal(scsRunoff(0,75),0)
assert.equal(scsRunoff(10,50),0)
assert.equal(scsRunoff(50,100),50)
assert.ok(Math.abs(scsRunoff(50,75)-9.287127217818038)<1e-10)
assert.throws(()=>scsRunoff(50,0),/CN/)
const parameters={...defaultProcessParameters},coupled=runProcessCoupling(.4,parameters)
assert.equal(coupled.baseline.cn,72)
assert.ok(coupled.scenario.forest===.45)
assert.ok(coupled.delta.runoff<0 && coupled.delta.erosion<0 && coupled.delta.carbon>0)
assert.ok(Math.abs(coupled.baseline.runoffVolume-coupled.baseline.runoff*1000)<1e-9)
assert.equal(coupled.baseline.erosion,parameters.r*parameters.k*parameters.ls*coupled.baseline.c*parameters.p)
assert.equal(coupled.scenario.carbonStock,coupled.scenario.carbon*parameters.area)
assert.equal(parameters.restoration,5,'Calculation does not mutate parameter assumptions')
assert.equal(runProcessCoupling(.99,parameters).scenario.forest,1,'Cannot restore beyond all forest')
const none=runProcessCoupling(.4,{...parameters,restoration:0})
assert.deepEqual(none.baseline,none.scenario)
for(const invalid of [{area:0},{rain:-1},{p:1.1},{cOther:NaN},{carbonForest:-1},{cnForest:101},{r:1e200,k:1e200}])assert.throws(()=>runProcessCoupling(.4,{...parameters,...invalid}))
assert.throws(()=>runProcessCoupling(NaN,parameters))
const [{stations},{ndvi}]=await Promise.all([readFile(new URL('../../系统/data/stations.json',import.meta.url),'utf8').then(JSON.parse),readFile(new URL('../../系统/data/gee/annual.json',import.meta.url),'utf8').then(JSON.parse)])
const actualHistory=Object.fromEntries(stations.map(station=>[station.id,(ndvi[station.name] ?? []).map(([year,value])=>({year:Number(year),value}))]))
for(const model of ['svr','boost','lstm']) {
  const start=performance.now(),result=runLearningExperiment(actualHistory,model)
  assert.equal(result.trainCount,120);assert.equal(result.testCount,40)
  assert.ok(Number.isFinite(result.metrics.mae));assert.ok(result.predictions.every(row=>Number.isFinite(row.predicted)))
  console.log('actual',model,JSON.stringify({ms:Math.round(performance.now()-start),mae:result.metrics.mae,baseline:result.baseline.mae}))
}
console.log('Verified new model learning, deterministic training, isolated labels and basin folds, real archive execution, SCS-CN limiting cases, process units, restoration bounds and input validation.')
