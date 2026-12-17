import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,dirname,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'
import { fieldColumns,previewFieldCsv } from '../server/field-data.ts'
import { climateReviewSignature } from '../server/climate-review-types.ts'

const scratch=await mkdtemp(join(tmpdir(),'jinsha-browser-records-'))
try {
  for(const name of ['study-window','workflow-core','observation-csv','field-core','climate-review-core','climate-review-types','assessment-integrity']) {
    const input=await readFile(new URL('../server/'+name+'.ts',import.meta.url),'utf8')
    const code=stripTypeScriptTypes(input).replace(/(from\s*['"]\.\/[^'"]+)\.ts(['"])/g,'$1.js$2')
    await writeFile(join(scratch,name+'.js'),code)
  }
  await writeFile(join(scratch,'browser-records.js'),await readFile(new URL('../public-export/browser-records.js',import.meta.url)))
  await writeFile(join(scratch,'package.json'),' {"type":"module"}')
  // The browser regression exercises IndexedDB; this adapter isolates parsing, hashing and transactional revision checks.
  await writeFile(join(scratch,'browser-state.js'),`
    const rows=new Map();let tail=Promise.resolve()
    export async function readState(key,initial){return structuredClone(rows.get(key) ?? initial)}
    export async function updateState(key,initial,transform){
      const operation=tail.then(()=>{const next=transform(structuredClone(rows.get(key) ?? initial));rows.set(key,next);return structuredClone(next)})
      tail=operation.catch(()=>{});return operation
    }
  `)
  const {createBrowserRecords}=await import(pathToFileURL(join(scratch,'browser-records.js')).href)
  const pairs=[{stationId:'fixture-a',year:2025,ledger:{temp:0,precip:1000},annual:{temp:2,precip:900,rawTemp:1,rawPrecip:null,version:'v1',source:'fixture-source'}}]
  const untouched=structuredClone(pairs)
  const records=()=>createBrowserRecords(()=>{throw new Error('Field and review writes must not upload source data')},async()=>pairs)
  const first=records(),second=records()
  const csv=fieldColumns.join(',')+'\n'+['sensor','fixture-1','真实点位','2025-01-01T08:00:00+08:00','100','28','','','','','precipitation','0','mm','fixture-source'].join(',')
  const preview=await first.fieldData.preview(csv)
  assert.deepEqual(preview,previewFieldCsv(csv),'Browser and Node previews use the same SHA-256 and normalized records')
  assert.equal(preview.records[0].value,0)
  assert.equal(preview.records[0].quality,'manual_pending_review')
  await assert.rejects(first.fieldData.commit({csv,previewHash:'tampered',reason:'fixture import'}),error=>error.status===409)
  await assert.rejects(first.fieldData.commit({csv,previewHash:preview.previewHash,reason:' '}),error=>error.status===400)
  const writes=await Promise.allSettled([
    first.fieldData.commit({csv,previewHash:preview.previewHash,reason:'fixture import one'}),
    second.fieldData.commit({csv,previewHash:preview.previewHash,reason:'fixture import two'}),
  ])
  assert.equal(writes.filter(row=>row.status==='fulfilled').length,1)
  assert.equal(writes.find(row=>row.status==='rejected').reason.status,409)
  assert.equal((await records().fieldData.list()).revision,1,'New adapter instances retain committed data')
  assert.equal((await second.fieldData.preview(csv)).duplicates,1)
  const conflict=await second.fieldData.preview(csv.replace(',0,mm,',',1,mm,'))
  assert.equal(conflict.errors.length,1)
  await assert.rejects(second.fieldData.commit({csv:csv.replace(',0,mm,',',1,mm,'),previewHash:conflict.previewHash,reason:'fixture conflict'}),error=>error.status===400)
  assert.equal((await first.fieldData.list()).revision,1)
  await assert.rejects(first.fieldData.preview(csv+'测'.repeat(5000)),/12 KB/)

  const draft={revision:0,stationId:'fixture-a',year:2025,status:'explained',reviewer:'核查甲',source:'fixture-note-v1',reason:'真实材料解释采用值的加工过程',recordSignature:climateReviewSignature(pairs[0])}
  await assert.rejects(first.climateReviews.append({...draft,recordSignature:'tampered'}),error=>error.status===409)
  await assert.rejects(first.climateReviews.append({...draft,year:2014}),error=>error.status===422)
  await assert.rejects(first.climateReviews.append({...draft,reviewer:' '}),error=>error.status===400)
  const reviews=await Promise.allSettled([first.climateReviews.append(draft),second.climateReviews.append({...draft,status:'rejected'})])
  assert.equal(reviews.filter(row=>row.status==='fulfilled').length,1)
  assert.equal(reviews.find(row=>row.status==='rejected').reason.status,409)
  const returned=await second.climateReviews.append({...draft,revision:1,status:'pending'})
  assert.equal(returned.entries[1].previousId,1)
  returned.entries[0].source='mutated response'
  assert.notEqual((await records().climateReviews.list()).entries[0].source,'mutated response')
  assert.deepEqual(pairs,untouched,'Review annotations must leave source inputs unchanged')
  pairs[0].annual.version='v2'
  await assert.rejects(first.climateReviews.append({...draft,revision:2}),error=>error.status===409)
  assert.equal((await first.climateReviews.list()).revision,2)
  console.log('Browser record checks passed: shared preview/hash, zero values, size limits, duplicate conflicts, atomic revisions, persistence, review signatures and immutable source data.')
} finally {
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
  await rm(scratch,{recursive:true,force:true})
}
