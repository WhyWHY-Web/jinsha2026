import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {strFromU8,unzipSync} from 'fflate'
import {evaluateEcology} from '../server/ecology.ts'
import {assessmentDigest} from '../server/assessment-integrity.ts'
import {assessmentEvidence,assessmentEvidenceUrl,verifySaved} from '../src/saved-runs.ts'
import {buildEvidencePackage} from '../src/evidence-package.ts'
import {reviewCsv,stationPairs} from '../src/station-comparison.ts'

const data=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const site='https://localhost/?scene=results&station=leibo&stationIds=leibo&scope=station:leibo'
const assess=query=>evaluateEcology(data,new URLSearchParams(query))
const report=await assess('scope=stations&stationIds=shigu,leibo&year=2025&compareYear=2020')
const run=assessmentEvidence(report,site)
assert.equal(await verifySaved(run),true)
const query=new URL(run.viewUrl).searchParams
assert.equal(query.get('stationIds'),'leibo,shigu')
assert.equal(query.get('inspect'),'1')
assert.equal((await evaluateEcology(data,query)).run.sha256,run.id)
const all=await assess('scope=basin&year=2025&compareYear=2020')
const whole=assessmentEvidenceUrl(all,site).searchParams
assert.equal(whole.get('stationIds'),null)
assert.equal((await evaluateEcology(data,whole)).summary.count,20)

const pack=unzipSync(await buildEvidencePackage(run))
const manifest=JSON.parse(strFromU8(pack['manifest.json']))
assert.equal(manifest.snapshotSha256,run.id)
assert.equal(manifest.files.length,6)
for(const file of manifest.files){
  assert.equal(file.bytes,pack[file.name].byteLength)
  assert.equal(file.sha256,createHash('sha256').update(pack[file.name]).digest('hex'))
}
const snapshot=JSON.parse(strFromU8(pack['evidence.json']))
assert.equal(await verifySaved(snapshot),true)
const csv=strFromU8(pack['paired-inputs.csv']).split('\r\n')
assert.equal(csv.length,7)
assert.ok(csv.some(row=>row.includes('石鼓')&&row.includes('0.0701')))
for(const change of [r=>r.stations[0].ndvi=0,r=>r.run.parameters.stationIds.pop(),r=>r.comparison.year=2014]){
  const altered=structuredClone(snapshot)
  change(altered.report)
  await assert.rejects(()=>buildEvidencePackage(altered),/完整性校验/)
}

const partial=structuredClone(report)
partial.stations[0].ndvi=null
partial.stations[1].ndvi=0
partial.quality.review.records.forEach(row=>{row.flags=[]})
assert.equal(stationPairs(partial,'ndvi').length,1)
assert.equal(stationPairs(partial,'ndvi')[0].after,0)
const review=reviewCsv(partial)
assert.ok(review.includes('石鼓')&&review.includes('雷波')&&review.includes('未触发'))

// Historical reports may only contain aggregate results, without per-station checks.
const {run:metadata,...result}=structuredClone(report)
delete result.comparison.stations
delete result.quality.review
const sha256=await assessmentDigest(result)
const legacy={...result,run:{id:sha256.slice(0,24),sha256,parameters:metadata.parameters}}
const earlier=unzipSync(await buildEvidencePackage(assessmentEvidence(legacy,site)))
assert.ok(!earlier['paired-inputs.csv']&&!earlier['comparison.csv']&&!earlier['review.csv'])
assert.doesNotMatch(strFromU8(earlier['summary.txt']),/paired-inputs/)
assert.match(strFromU8(earlier['summary.txt']),/旧版/)
console.log('Evidence verified: scopes, recomputation, ZIP manifest, modified copies, missing values, historical snapshots.')
