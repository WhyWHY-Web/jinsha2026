import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { buildLearningSamples,learningMetrics,learningResultsCsv,planLearningValidation,runLearningExperiment } from '../src/learning.ts'
import { ecologyOptions } from '../server/ecology.ts'

const history=Object.fromEntries(Array.from({length:10},(_,station)=>['s'+station,Array.from({length:10},(_,year)=>({year:2016+year,value:.03*station+.001*year}))]))
const groups=[{id:'subbasin:1',name:'子流域 1',kind:'subbasin',stationIds:['s0']},
  {id:'subbasin:2',name:'子流域 2',kind:'subbasin',stationIds:['s1','s2','s3','s8']},
  {id:'subbasin:3',name:'子流域 3',kind:'subbasin',stationIds:['s4','s5','s6','s7','s9']}]
assert.equal(buildLearningSamples({gap:[{year:2016,value:0},{year:2017,value:null},{year:2018,value:.4},{year:2019,value:.5}]}).length,0)
const zero=Object.fromEntries(Object.keys(history).map(id=>[id,history[id].map(row=>({...row,value:0}))]))
const zeroResult=runLearningExperiment(zero,'forest')
assert.equal(zeroResult.metrics.mae,0);assert.equal(zeroResult.baseline.mae,0);assert.equal(zeroResult.metrics.r2,null)
assert.ok(zeroResult.folds[0].trainSamples.every(row=>row.y===0 && row.x.every(value=>value===0)))
assert.throws(()=>planLearningValidation(history,{validation:'subbasin'}),/缺少水文子流域归属/)
assert.throws(()=>planLearningValidation(history,{validation:'subbasin',groups:[{...groups[0],id:'zone:上游',kind:'zone'}]}),/水文子流域/)
assert.throws(()=>planLearningValidation(history,{validation:'subbasin',groups:[...groups,{...groups[0],id:'subbasin:4'}]}),/多个子流域/)
assert.throws(()=>planLearningValidation(history,{validation:'subbasin',groups:[{...groups[0],stationIds:Object.keys(history)}]}),/至少需要两个/)
assert.throws(()=>planLearningValidation({s0:history.s0},{validation:'rolling'}),/40 条/)
const warned=planLearningValidation({...history,empty:[]},{validation:'subbasin',groups})
assert.ok(warned.warnings.some(warning=>warning.includes('empty')))
assert.ok(warned.warnings.some(warning=>warning.includes('子流域 1') && warning.includes('仅 2 条')))
for(const model of ['forest','mlp']) {
  for(const validation of ['holdout','rolling','subbasin']) {
    const options={validation,groups},result=runLearningExperiment(history,model,options)
    assert.equal(result.validation,validation)
    assert.equal(result.testCount,20);assert.equal(result.testStations.length,10)
    assert.equal(result.folds.length,validation==='holdout'?1:validation==='rolling'?2:3)
    assert.equal(new Set(result.predictions.map(row=>row.station+'|'+row.year)).size,20,'No station/year may be counted twice in combined test metrics')
    const actual=result.predictions.map(row=>row.actual)
    assert.deepEqual(result.metrics,learningMetrics(actual,result.predictions.map(row=>row.predicted)))
    const worst=result.folds.find(fold=>fold.id===result.worstFoldId)
    assert.equal(worst.metrics.mae,Math.max(...result.folds.map(fold=>fold.metrics.mae)))
    for(const fold of result.folds) {
      assert.ok(Math.max(...fold.trainYears)<Math.min(...fold.testYears),'Every fold trains before its target years')
      assert.ok(fold.trainSamples.every(row=>row.year<Math.min(...fold.testYears)))
      if(validation==='subbasin') {
        assert.ok(fold.testStations.every(id=>groups.find(group=>group.id===fold.id).stationIds.includes(id)))
        assert.ok(fold.trainStations.every(id=>!fold.testStations.includes(id)),'A held-out basin station must never appear in training, including earlier years')
      }
      for(const prediction of fold.predictions) {
        assert.deepEqual(prediction.inputYears,[prediction.year-3,prediction.year-2,prediction.year-1])
        assert.deepEqual(prediction.x,prediction.inputYears.map(year=>history[prediction.station].find(row=>row.year===year).value))
        assert.equal(prediction.actual,history[prediction.station].find(row=>row.year===prediction.year).value)
        assert.equal(prediction.baseline,prediction.x[2]);assert.equal(prediction.error,prediction.predicted-prediction.actual)
        assert.equal(prediction.baselineError,prediction.baseline-prediction.actual)
        assert.equal(prediction.mean3,prediction.x.reduce((sum,n)=>sum+n,0)/3)
        assert.equal(prediction.mean3Error,prediction.mean3-prediction.actual)
        assert.equal(prediction.mean3AbsoluteError,Math.abs(prediction.mean3Error))
      }
    }
    const altered=structuredClone(history)
    for(const rows of Object.values(altered))rows.at(-1).value=.9
    const rerun=runLearningExperiment(altered,model,options)
    assert.deepEqual(result.predictions.map(row=>row.predicted),rerun.predictions.map(row=>row.predicted),'Unseen final-year targets must not affect any fitted model, scaler or prediction')
    if(validation==='subbasin') {
      const spatial=structuredClone(history)
      for(const row of spatial.s0)if(row.year<=2020)row.value=.9
      const changed=runLearningExperiment(spatial,model,options)
      assert.deepEqual(result.folds[0].predictions.map(row=>row.predicted),changed.folds[0].predictions.map(row=>row.predicted),'Earlier labels from a held-out basin must not influence its model; its three test input years remain unchanged')
    }
    assert.deepEqual(result,runLearningExperiment(history,model,options),'A fixed seed and split reproduce all folds')
    const csv=learningResultsCsv(result).split('\r\n'),width=csv[0].split(',').length
    assert.equal(csv.length,1+result.folds.reduce((count,fold)=>count+fold.trainCount+fold.testCount,0))
    assert.ok(csv.every(row=>row.split(',').length===width),'Training and test rows must align with the complete export schema')
    assert.match(csv[0],/input_year_1.*ndvi_t_minus_3.*absolute_error.*train_stations.*test_stations/)
    assert.match(csv[0],/three_year_mean_error.*fold_three_year_mean_mae/)
  }
}
const unsafe={...history,'=formula':history.s0}
assert.ok(learningResultsCsv(runLearningExperiment(unsafe,'forest')).includes('"\'=formula"'),'CSV strings must use the existing formula-injection protection')

const sourceData=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const [{stations},{ndvi},options]=await Promise.all([
  readFile(new URL('../../系统/data/stations.json',import.meta.url),'utf8').then(JSON.parse),
  readFile(new URL('../../系统/data/gee/annual.json',import.meta.url),'utf8').then(JSON.parse),
  ecologyOptions(sourceData),
])
const actualHistory=Object.fromEntries(stations.map(station=>[station.id,(ndvi[station.name] ?? []).map(([year,value])=>({year:Number(year),value}))]))
const actualGroups=options.regions.filter(region=>region.kind==='subbasin')
const realPlan=planLearningValidation(actualHistory,{validation:'subbasin',groups:actualGroups})
assert.equal(realPlan.folds.length,7)
for(const model of ['forest','mlp']) {
  const holdout=runLearningExperiment(actualHistory,model)
  assert.equal(holdout.trainCount,120);assert.equal(holdout.testCount,40)
  assert.equal(Number(holdout.metrics.mae.toFixed(5)),model==='forest'?.02564:.02708,'The fixed-window baseline matches the review')
  assert.equal(Number(holdout.baseline.mae.toFixed(5)),.02600)
}
const previous=Object.fromEntries(Object.entries(actualHistory).map(([id,rows])=>[id,rows.filter(p=>p.year>=2016)]))
const archived={
  holdout:[.02767,.02570,.02522,.02907,.02424],
  rolling:[.02717,.02379,.02457,.02795,.02478],
  subbasin:[.02565,.02648,.02467,.03189,.02335],
}
const benchmark={
  holdout:[.02564,.02708,.02424,.02946,.02409],
  rolling:[.02521,.02677,.02397,.02816,.02331],
  subbasin:[.03006,.02577,.02374,.03014,.02201],
}
for(const [validation,expected] of Object.entries(benchmark)){
  for(const [i,model] of ['forest','mlp','svr','boost','lstm'].entries()){
    const replay=runLearningExperiment(previous,model,{validation,groups:actualGroups})
    assert.ok(Math.abs(replay.metrics.mae-archived[validation][i])<=.000005001,'2016—2025 original benchmark')
    const result=runLearningExperiment(actualHistory,model,{validation,groups:actualGroups})
    assert.equal(result.testCount,40)
    assert.deepEqual([...new Set(result.predictions.map(p=>p.year))].sort(),[2024,2025])
    assert.ok(result.predictions.every(p=>Math.min(...p.inputYears)>=2015))
    assert.ok(Math.abs(result.metrics.mae-expected[i])<=.000005001,model+' '+validation+': MAE differs from 2015—2025 benchmark')
    assert.ok(Math.abs(result.baseline.mae-.026)<1e-9)
    assert.equal(Number(result.mean3.mae.toFixed(5)),.02218)
    for(const fold of result.folds)assert.deepEqual(fold.mean3,learningMetrics(fold.predictions.map(p=>p.actual),fold.predictions.map(p=>p.mean3)))
    if(validation==='holdout'&&model==='lstm'){
      assert.equal(result.ranking.rounds.length,2)
      assert.equal(result.ranking.rounds[1].candidates,2)
      for(const method of ['model','baseline','mean3']){
        assert.equal(result.ranking.rounds.flatMap(round=>round[method].selected).length,5)
        assert.equal(result.ranking.rounds.reduce((n,round)=>n+round[method].hits,0),4)
      }
    }
    if(validation==='subbasin'&&['lstm','svr'].includes(model))
      assert.equal(result.folds.filter(f=>f.metrics.mae<f.baseline.mae).length,model==='lstm'?4:6)
  }
}
const spatial=runLearningExperiment(actualHistory,'forest',{validation:'subbasin',groups:actualGroups})
assert.equal(spatial.testCount,40);assert.equal(spatial.testStations.length,20)
assert.equal(new Set(spatial.folds.flatMap(fold=>fold.testStations)).size,20)
console.log('Learning validation passed: default RF/MLP compatibility, rolling years, seven actual hydrological basin holdouts, temporal and spatial leakage isolation, missing/zero handling, small-sample preflight, full fold exports and CSV safety.')
console.log(JSON.stringify({spatialFolds:spatial.folds.length,stations:spatial.testStations.length,modelMae:spatial.metrics.mae,baselineMae:spatial.baseline.mae,worstFold:spatial.worstFoldId,warnings:spatial.warnings}))
