import assert from 'node:assert/strict'
import { readFile,mkdtemp,mkdir,copyFile,unlink,rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join,dirname,resolve } from 'node:path'
import { climateReconciliation,evaluateEcology,ecologyRseiSeries,ecologyRseiPair,ecologyRseiLayer } from '../server/ecology.ts'
import { runEcologyAgent } from '../server/agent.ts'
import { assessmentCsv,assessmentRows,verifyAssessment } from '../src/assessment-export.ts'

process.env.JINSHA_AGENT_MODEL='off'
const sourceData=fileURLToPath(new URL('../../系统/data/',import.meta.url)),newData=fileURLToPath(new URL('../data/',import.meta.url))
const {stations}=JSON.parse(await readFile(join(sourceData,'stations.json'),'utf8'))
const context={sourceData,newData,stations,overrides:()=>({})}
const assess=query=>evaluateEcology(sourceData,new URLSearchParams(query))
const audit=await climateReconciliation(sourceData)
assert.deepEqual(audit.summary,{paired:220,tempOverOneDegree:66,explained:0,pending:220})
assert.equal(new Set(audit.records.map(row=>row.stationId+'|'+row.year)).size,220)
for(const row of audit.records) {
  assert.equal(row.delta.temp,Number((row.annual.temp-row.ledger.temp).toFixed(4)))
  assert.equal(row.delta.precip,Number((row.annual.precip-row.ledger.precip).toFixed(4)))
  assert.equal(row.status,'订正过程待核实')
  assert.ok(audit.stations[row.stationId].ledger.correctionMethod)
  assert.equal(audit.stations[row.stationId].annual.gridElevationM,null,'Unknown annual grid elevation must not be copied from the other archive')
}
for(const [name,year,field,ledgerValue,annualValue] of [['金江街',2023,'temp',13.08,21.58],['雷波',2020,'precip',1530.7,1247.5]]) {
  const pair=audit.records.find(row=>row.station===name && row.year===year)
  assert.equal(pair.ledger[field],ledgerValue);assert.equal(pair.annual[field],annualValue)
  const report=await assess({scope:'station:'+pair.stationId,year:String(year)})
  const trace=report.stations[0].inputs.climate[field]
  assert.equal(trace.originalRecord.file,'climate_annual.json')
  assert.equal(trace.adopted,annualValue);assert.equal(trace.archiveComparison.value,ledgerValue)
  assert.equal(trace.archiveComparison.delta,pair.delta[field])
  assert.equal(trace.provenance.reviewStatus,'订正过程待核实')
  assert.match(trace.provenance.adoptionReason,/沿用 v1/)
  assert.equal(await verifyAssessment(report),true)
  assert.ok(assessmentCsv(report).includes(report.run.sha256))
  assert.match(assessmentCsv(report),/气温原值|降水原值/)
  const ledger=await assess({scope:'station:'+pair.stationId})
  assert.equal(ledger.stations[0].inputs.climate.temp.raw,null,'Do not reconstruct an undocumented raw observation')
  assert.equal(ledger.stations[0].inputs.climate.temp.provenance.gridElevationM,audit.stations[pair.stationId].ledger.gridElevationM)
}
const basin=await assess({scope:'basin',year:'2025'})
assert.equal(basin.method,'jinsha-legacy-ecology-v1')
assert.equal(basin.summary.count,20);assert.equal(basin.summary.eligible,20)
assert.equal(basin.summary.sampledBasins,7);assert.equal(basin.summary.totalBasins,27)
assert.ok(assessmentRows(basin).some(row=>row[1]==='7 / 27'))
console.log('Climate: all 220 pairs traceable; 66 temperature differences >1°C; both reported examples, source registrations, unchanged v1 inputs, hashes and exports passed.')

const compare=await runEcologyAgent({prompt:'比较石鼓和岗拖 2025 年的 NDVI，哪个站更高？',stationId:'leibo',year:2020,compareYear:2016},context)
assert.deepEqual(compare.results.map(row=>[row.station,row.current]),[['石鼓',.4889],['岗拖',.68]])
assert.ok(compare.results.every(row=>row.fromYear===null))
assert.match(compare.answer,/0\.1911.*岗拖更高/)
assert.equal(compare.action.scope,'stations');assert.equal(compare.action.stationIds,'shigu,gangtuo')
for(const id of ['shigu','gangtuo'])assert.ok(compare.evidence.some(row=>row.url?.includes('scope=station%3A'+id)))
const dual=await runEcologyAgent({prompt:'石鼓 2025 年的 NDVI 和降水各是多少？'},context)
assert.deepEqual(dual.results.map(row=>row.metric),['ndvi','precip'])
assert.equal(dual.results[0].current,.4889);assert.equal(dual.results[1].unit,'mm')
assert.equal(dual.results[1].current,(await assess({scope:'station:shigu',year:'2025'})).stations[0].inputs.precip)
const missing=await runEcologyAgent({prompt:'石鼓 1990 年的 NDVI 和降水各是多少？'},context)
assert.equal(missing.results,undefined)
assert.match(missing.answer,/2015—2025.*未读取窗外/)
const cross=await runEcologyAgent({prompt:'比较石鼓和岗拖2020年与2025年的NDVI和降水'},context)
assert.equal(cross.results.length,4)
assert.ok(cross.results.every(row=>row.fromYear===2020 && row.toYear===2025 && row.count===1))
const original=await runEcologyAgent({prompt:'比较石鼓2020年和2025年的NDVI'},context)
assert.match(original.answer,/2020.*0\.4188.*2025.*0\.4889.*\+0\.0701/s)
assert.match((await runEcologyAgent({prompt:'石鼓2025年NDVI和水位各是多少？'},context)).answer,/尚不支持.*水位/)
assert.match((await runEcologyAgent({prompt:'比较石鼓2016、2020、2025年的NDVI'},context)).answer,/2016.*2020.*2025.*尚不支持/)
assert.match((await runEcologyAgent({prompt:'全流域2025年生态综合评估'},context)).answer,/20\/20.*7\/27/)
console.log('Agent: two stations, two metrics, cross-product years, per-cell missingness, omissions, comparison difference, source evidence and original two-period query passed.')

const common=await ecologyRseiSeries(sourceData,newData)
assert.equal(common.maskMode,'all-years-common');assert.equal(common.comparable,true)
assert.deepEqual(common.values,[{year:2015,value:.50064},{year:2020,value:.537772},{year:2025,value:.499784}])
assert.equal(common.coverageKm2,356276.87)
assert.equal((common.coverageKm2/common.areaKm2*100).toFixed(1),'75.0')
const rsei=await runEcologyAgent({prompt:'全流域2025年RSEI是多少？'},context)
assert.match(rsei.answer,/75\.0%/)
const trio=await runEcologyAgent({prompt:'全流域2015、2020、2025年RSEI是多少？'},context)
assert.match(trio.answer,/2015 年 0\.500640.*2020 年 0\.537772.*2025 年 0\.499784.*75\.0%/)
const pair2015=await ecologyRseiSeries(sourceData,newData,'basin',[2015,2025])
assert.equal(pair2015.coverageKm2,380589.24)
assert.deepEqual(pair2015.values,[{year:2015,value:.500834},{year:2025,value:.500701}])
const rseiComparison=await runEcologyAgent({prompt:'比较全流域2020年和2025年的RSEI',phase:'plan'},context)
assert.equal(rseiComparison.plan,undefined)
assert.match(rseiComparison.answer,/共同像元变化.*84\.4%/)
const region='4060810520'
const maskCheck=await ecologyRseiPair(newData,2020,2025)
const target=maskCheck.areas['subbasin:'+region]
assert.equal(target.pairedDelta,-.002965)
assert.equal(target.commonCheck.delta,.001132)
assert.equal(target.commonCheck.coverageKm2,11507.21)
assert.equal(target.commonCheck.opposite,true)
assert.deepEqual(maskCheck.commonSources.map(v=>v.year),[2015,2020,2025])
assert.equal(Object.values(maskCheck.areas).filter(a=>a.commonCheck?.opposite).length,1)
const reversal=await runEcologyAgent({prompt:'子流域 '+region+' 2020 和 2025 年 RSEI 怎么变化？'},context)
assert.ok(reversal.answer.startsWith('子流域 '+region))
assert.equal(reversal.evidence.find(e=>e.label==='空间范围').detail,'子流域 '+region)
assert.match(reversal.answer,/-0\.002965.*0\.001132.*变化方向相反/)
assert.ok(reversal.evidence.some(e=>e.label==='共同覆盖复核'&&new URLSearchParams(e.url.slice(1)).get('scope')==='subbasin:'+region))
for(const scope of ['station:shigu','bbox','stations']) {
  const unavailable=await ecologyRseiSeries(sourceData,newData,scope)
  assert.equal(unavailable.comparable,false);assert.deepEqual(unavailable.values,[])
  assert.match((await runEcologyAgent({prompt:'当前区域2025年RSEI是多少？',scope,stationIds:'shigu',bbox:'99,26,101,28'},context)).answer,/不能输出共同像元变化/)
}
const scratch=await mkdtemp(join(tmpdir(),'jinsha-first-batch-'))
try {
  await mkdir(join(scratch,'ecology'))
  const support=join(scratch,'ecology','rsei-support.json')
  await copyFile(join(newData,'ecology','rsei-support.json'),support)
  assert.equal((await ecologyRseiSeries(sourceData,scratch)).comparable,true)
  const layer=await ecologyRseiLayer(scratch,2025,'annual')
  assert.equal((layer.coverageKm2/common.areaKm2*100).toFixed(1),'92.0')
  await unlink(support)
  const unavailable=await ecologyRseiSeries(sourceData,scratch)
  assert.equal(unavailable.comparable,false);assert.equal(unavailable.maskMode,'unavailable')
  assert.deepEqual(unavailable.values,[]);assert.equal(unavailable.coverageKm2,null)
  assert.doesNotMatch(unavailable.scope,/八期共同有效覆盖/)
  await assert.rejects(()=>ecologyRseiPair(scratch,2020,2025),/ENOENT/)
  assert.match((await runEcologyAgent({prompt:'比较全流域2020年和2025年的RSEI'},{...context,newData:scratch})).answer,/不能输出共同像元变化/)
}finally {
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
  await rm(scratch,{recursive:true,force:true})
}
console.log('RSEI: 75.0% three-period common / 84.4% 2020–2025 common / 92.0% 2025 annual. Verified scope restrictions and unavailable masks.')
