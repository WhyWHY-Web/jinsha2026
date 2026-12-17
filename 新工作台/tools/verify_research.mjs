import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises'
import { dirname,join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { ecologyOptions,evaluateEcology,ecologyRseiLayer,ecologyRseiPair,stationEcology } from '../server/ecology.ts'
import { assessmentComparisonCsv,assessmentMeans,assessmentCsv,assessmentRows,verifyAssessment } from '../src/assessment-export.ts'
import { assessmentEvidence,inSavedWindow,rseiEvidence,verifySaved } from '../src/saved-runs.ts'

const scratch=await mkdtemp(join(tmpdir(),'jinsha-research-test-'))
const cover={林地:.6,草地灌丛:.2,农田:.1,建成区:0,裸地:.1,水体:0,湿地:0}
try {
  for(const folder of ['basin','gee','ecology'])await mkdir(join(scratch,folder),{recursive:true})
  const save=(file,data)=>writeFile(join(scratch,file),JSON.stringify(data))
  const stations=[{id:'a',name:'甲',lon:100,lat:28,zone:'区',type:'研究站',elev:2000,slope:10,relief:100,temp:15,precip:1000,lc:cover},
    {id:'b',name:'乙',lon:102,lat:28,zone:'区',type:'研究站',elev:1500,slope:20,relief:400,temp:22,precip:800,lc:{...cover,林地:.1,裸地:.6}}]
  const annual=[{station:'甲',year:2020,temp_c:15,precip_mm:1000},{station:'甲',year:2025,temp_c:15,temp_c_raw:12,precip_mm:1000,updated_at:'fixture-1'},{station:'乙',year:2025,temp_c:22,precip_mm:800}]
  const polygon=(id,w,e)=>({type:'Feature',properties:{HYBAS_ID:id},geometry:{type:'Polygon',coordinates:[[[w,27],[e,27],[e,29],[w,29],[w,27]]]}})
  await Promise.all([save('stations.json',{stations}),save('climate_annual.json',annual),save('climate.json',{stations:{}}),
    save('gee/annual.json',{ndvi:{甲:[['2020',.4],['2025',.7]]}}),save('basin/jinsha_basin.geojson',{type:'FeatureCollection',features:[polygon(1,99,101),polygon(2,101,103)]})])
  const options=await ecologyOptions(scratch)
  assert.equal(options.metricDefinitions.length,18)
  const params=new URLSearchParams({scope:'basin',year:'2025',compareYear:'2020',scenario:'baseline'})
  const report=await evaluateEcology(scratch,params)
  assert.equal(report.summary.count,2);assert.equal(report.comparison.count,1)
  assert.equal(report.comparison.currentMeans.eei,report.stations[0].metrics.eei)
  assert.equal(report.comparison.delta.eei,0)
  assert.deepEqual(report.summary.eligibleStationIds,['a','b'])
  for (const station of report.stations) {
    const total=Object.values(station.eeiContributions).reduce((sum,value)=>sum+value,0)
    assert.equal(Number(total.toFixed(4)),station.metrics.eei)
  }
  assert.equal(report.scenarioMatrix.length,6)
  assert.equal(report.scenarioMatrix.find(row=>row.id==='baseline').delta.eei,0)
  assert.equal(report.summary.sampledBasins,2)
  assert.equal(report.stations[0].inputs.climate.temp.raw,12)
  assert.equal(report.stations[0].inputs.climate.temp.processed,15)
  assert.equal(report.stations[0].inputs.climate.temp.inputVersion,'fixture-1')
  assert.equal(report.stations[0].inputs.climate.precip.raw,null)
  const {run,...payload}=report
  assert.equal(run.hashVersion,2)
  assert.equal(run.id,run.sha256.slice(0,24))
  assert.equal((await evaluateEcology(scratch,params)).run.id,run.id)
  assert.equal(await verifyAssessment(report),true)
  for(const tamper of [
    evidence=>evidence.stations[0].metrics.eei++,
    evidence=>evidence.run.parameters.bbox=[99,24,105,31],
    evidence=>evidence.run.parameters.compareYear=2025,
    evidence=>evidence.run.id='a'.repeat(24),
    evidence=>delete evidence.run.hashVersion,
  ]) {
    const tampered=structuredClone(report)
    tamper(tampered)
    assert.equal(await verifyAssessment(tampered),false)
  }
  const reordered=Object.fromEntries(Object.entries(report).reverse())
  assert.equal(await verifyAssessment(reordered),true)
  const oldHash=createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  const {hashVersion,...legacyRun}=run
  const legacy={...payload,run:{...legacyRun,id:oldHash.slice(0,24),sha256:oldHash}}
  assert.equal(await verifyAssessment(legacy),true)
  const evidence=assessmentEvidence(report,'http://localhost:8732/?scene=results')
  assert.equal(await verifySaved(evidence),true)
  assert.ok(!inSavedWindow({...evidence,viewUrl:evidence.viewUrl+'&trendBase=2014'}))
  const older=structuredClone(evidence)
  older.report.run.parameters.compareYear=2014
  assert.ok(!inSavedWindow(older))
  const combined=structuredClone(evidence)
  combined.report.stations[0].inputs.climate.temp.originalRecord.years=[2014,2015,2025]
  assert.ok(!inSavedWindow(combined))
  assert.equal(new URL(evidence.viewUrl).searchParams.get('compareYear'),'2020')
  assert.equal(assessmentCsv(report).includes(run.sha256),true)
  assert.equal(assessmentCsv(report).includes('2020'),true)
  assert.match(assessmentCsv(report),/本期站点/)
  const paired=assessmentComparisonCsv(report)
  assert.equal(paired.split('\r\n').length,2)
  assert.match(paired,/"2025","2020","a","甲"/)
  assert.doesNotMatch(paired,/"乙"/)
  assert.ok(assessmentRows(report).some(row=>row[0]==='两期共同样本' && row[1]==='1'))
  const noPair=await evaluateEcology(scratch,new URLSearchParams({scope:'station:b',year:'2025',compareYear:'2020'}))
  assert.equal(noPair.comparison.count,0)
  assert.equal(assessmentMeans(noPair),null)
  assert.notEqual(noPair.summary.means.eei,null)
  assert.deepEqual(assessmentRows(noPair).find(row=>row[0]==='生态环境综合指数 EEI'),['生态环境综合指数 EEI','— → —','分 · 差值 —'])
  assert.ok(assessmentRows(noPair).some(row=>row[0]==='本期全部有效站 EEI' && row[1]!=='—'))
  const twoPairs=await evaluateEcology(scratch,new URLSearchParams({year:'2025',compareYear:'2025'}))
  assert.equal(twoPairs.comparison.count,2)
  assert.equal(assessmentComparisonCsv(twoPairs).split('\r\n').length,3)
  const noComparison=await evaluateEcology(scratch,new URLSearchParams({year:'2025'}))
  assert.equal(noComparison.comparison,null)
  assert.equal(assessmentMeans(noComparison),noComparison.summary.means)
  const stationSet=await evaluateEcology(scratch,new URLSearchParams({scope:'stations',stationIds:'b,a,b',region:'区',bbox:'99,27,103,29',year:'2025'}))
  assert.deepEqual(stationSet.run.parameters.stationIds,['a','b'])
  assert.equal(stationSet.run.parameters.region,'zone:区')
  assert.deepEqual(stationSet.stations.map(row=>row.id),['a','b'])
  await assert.rejects(()=>evaluateEcology(scratch,new URLSearchParams({scope:'stations',stationIds:'a,b',region:'区',bbox:'99,27,101,29',year:'2025'})),/超出/)
  for(const scenario of options.scenarios) {
    const result=await evaluateEcology(scratch,new URLSearchParams({scope:'basin',year:'2025',scenario:scenario.id}))
    assert.equal(result.summary.count,2)
    assert.ok(result.stations.every(row=>Object.values(row.metrics).every(Number.isFinite)))
    assert.ok(result.stations.every(row=>Math.abs(Object.values(row.inputs.cover).reduce((a,b)=>a+b,0)-1)<1e-10))
  }
  const extreme=stationEcology({temp:20,precip:3000,slope:0,relief:0,cover:{...Object.fromEntries(Object.keys(cover).map(key=>[key,0])),林地:1}})
  assert.ok(extreme.eei>100)
  assert.match(report.modelCard.eeiRange,/无固定 100/)
  const empty=await evaluateEcology(scratch,new URLSearchParams({scope:'bbox',bbox:'80,20,81,21',year:'2025'}))
  assert.equal(empty.summary.means,null);assert.equal(empty.summary.count,0)
  await save('stations.json',{stations:[{...stations[0],lc:{}}]})
  const noCover=await evaluateEcology(scratch,new URLSearchParams({year:'2025'}))
  assert.equal(noCover.summary.means,null)
  await save('stations.json',{stations})
  await assert.rejects(()=>evaluateEcology(scratch,new URLSearchParams({scope:'bbox',bbox:'103,30,99,20'})),/无效/)
  await assert.rejects(()=>evaluateEcology(scratch,new URLSearchParams({year:'2026'})),/档案/)
  const annualRecord={year:2025,value:.5,coverageKm2:50,allYearsCommon:{value:.4,coverageKm2:20,validPixels:20}}
  await save('ecology/rsei-support.json',{source:'fixture',version:'test',rasterSources:[{year:2020},{year:2025}],regions:{
    'subbasin:1':{id:'subbasin:1',areaKm2:100,records:[{...annualRecord,year:2020},annualRecord],
      pairs:[{startYear:2020,endYear:2025,coverageKm2:30,validPixels:40,startValue:0,endValue:.1,delta:.1}]}}})
  assert.equal((await ecologyRseiLayer(scratch,2025)).values['1'],.1,'共同覆盖取窗内两期交集，不能沿用旧版全年份共同像元')
  assert.equal((await ecologyRseiLayer(scratch,2025,'annual')).values['1'],.5)
  assert.equal((await ecologyRseiLayer(scratch,2025)).coverage['1'],.3)
  await assert.rejects(()=>ecologyRseiLayer(scratch,2025,'invalid'),/掩膜/)
  const pair=await ecologyRseiPair(scratch,2020,2025)
  assert.equal(pair.areas['subbasin:1'].start.value,0)
  assert.equal(pair.areas['subbasin:1'].end.coverageKm2,30)
  assert.equal((await ecologyRseiPair(scratch,2020,2025,'annual')).areas['subbasin:1'].end.coverageKm2,50)
  const rsei=await rseiEvidence(pair,'subbasin:1',{start:'A',end:'B'},'http://localhost:8732/?scene=ecology')
  assert.equal(await verifySaved(rsei),true)
  const url=new URL(rsei.viewUrl)
  assert.deepEqual(['scope','rseiYear','rseiCompareYear','mask'].map(k=>url.searchParams.get(k)),['subbasin:1','2025','2020','common'])
  assert.ok(!inSavedWindow({...rsei,pair:{...rsei.pair,startYear:2014}}))
  assert.equal(await verifySaved({...rsei,pair:{...pair,mask:'annual'}}),false)
  console.log('Verified empirical-score limits, six sensitivity cases, empty scope, paired comparisons, run integrity, exports and RSEI mask consistency.')
} finally {
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
  await rm(scratch,{recursive:true,force:true})
}
