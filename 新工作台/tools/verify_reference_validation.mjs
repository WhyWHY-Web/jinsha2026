import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { compareReference,referenceColumns } from '../src/reference-validation.ts'
import { evaluateEcology,ecologyOptions } from '../server/ecology.ts'
import { assessmentDigest } from '../server/assessment-integrity.ts'
const source=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const report=await evaluateEcology(source,new URLSearchParams({scope:'basin',year:'2025'}))
const options=await ecologyOptions(source)
assert.equal(options.regions.filter(row=>row.kind==='subbasin' && row.stationIds.length).length,7)
assert.equal(report.summary.basinCoverage.filter(row=>row.status==='no-project-station').length,20)
assert.equal(report.summary.basinCoverage.filter(row=>row.status==='covered').length,7)
const baseline=JSON.stringify(report),header=referenceColumns.join(',')+'\n'
const row=(id,metric,value,unit,method)=>[id,2025,metric,value,unit,'annual_station',method,'independent-fixture-document'].join(',')
const csv=header+row('shigu','ndvi',.4,'1','NDVI')+'\n'+row('gangtuo','ndvi',.7,'1','NDVI')
const result=await compareReference(csv,report,true)
assert.equal(result.complete,true)
assert.equal(result.rows.length,2)
assert.ok(Math.abs(result.summaries[0].mae-(.0889+.02)/2)<1e-10)
assert.equal(result.assessmentHash,report.run.sha256)
assert.equal(result.referenceHash.length,64)
assert.equal(await assessmentDigest(result.reference),result.referenceHash,'The exported reference must reproduce its hash')
assert.equal((await compareReference(csv,report,true)).referenceHash,result.referenceHash)
await assert.rejects(()=>compareReference(csv,report,false),/确认/)
for(const invalid of [csv.replace('annual_station','instant_point'),csv.replace(',1,annual_station',',%,annual_station'),csv.replace('2025','2024'),csv+'\n'+csv.split('\n')[1],csv.replace('NDVI','other-method'),csv.replace('shigu','unknown-station')]) {
  const rejected=await compareReference(invalid,report,true)
  assert.equal(rejected.complete,false);assert.ok(rejected.errors.length)
}
const zero=await compareReference(header+row('shigu','ndvi',0,'1','NDVI'),report,true)
assert.equal(zero.rows[0].reference,0)
const empty=await compareReference(header+row('shigu','ndvi','','1','NDVI'),report,true)
assert.equal(empty.rows.length,0)
const over100=await compareReference(header+row('shigu','eei',120,'分','jinsha-legacy-ecology-v1'),report,true)
assert.equal(over100.complete,true,'Do not impose an invented 100-point EEI maximum')
const large=await compareReference(header+row('shigu','eei',1e308,'分','jinsha-legacy-ecology-v1'),report,true)
assert.equal(large.complete,true);assert.ok(Number.isFinite(large.summaries[0].rmse))
assert.equal(JSON.parse(JSON.stringify(large)).summaries[0].rmse,large.summaries[0].rmse)
assert.equal(JSON.stringify(report),baseline,'Reference comparison must never mutate formal model inputs or evidence')
const paired=await evaluateEcology(source,new URLSearchParams({scope:'basin',year:'2025',compareYear:'2020'}))
assert.ok(paired.comparison.sampledBasinIds.length>0)
const local=await evaluateEcology(source,new URLSearchParams({scope:'station:shigu',year:'2025'}))
assert.equal(local.summary.basinCoverage.filter(row=>row.status==='covered').length,1)
assert.equal(local.summary.basinCoverage.filter(row=>row.status==='outside-selection').length,6)
console.log('Reference checks passed: real basin gaps and station grouping, declared support, year/method/unit validation, duplicate rejection, missing/zero, error arithmetic, hashes and immutable inputs.')
