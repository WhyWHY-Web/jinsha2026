import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {auditCsv} from '../scripts/release_audit.mjs'
import {inSavedWindow,presetArchives,removeRun,savedRuns,saveRun} from '../src/saved-runs.ts'
import {inStudyDate,inStudyYear,windowIssue} from '../server/study-window.ts'
import {getEngineeringCatalog} from '../server/operations.ts'
import {readFile as readArchive} from 'node:fs/promises'

const original=JSON.parse(await readArchive('data/engineering/catalog.json','utf8'))
const engineering=await getEngineeringCatalog('data')
assert.deepEqual(engineering.projects,original.projects.map(project=>{
  const copy={...project}
  if(!inStudyYear(copy.firstOperationYear))delete copy.firstOperationYear
  return copy
}))
assert.deepEqual(engineering.dispatch,original.dispatch.filter(entry=>inStudyDate(entry.date)))
assert.ok(engineering.dispatch.some(entry=>entry.date==='2018'))

const archive={id:'test',startYear:2015,endYear:2025,rows:2}
const file=(first='2015-01',y='2015')=>gzipSync('date,year,value\n'+first+','+y+',0\n2025-12,2025,1\n')
auditCsv(file(),archive)
assert.throws(()=>auditCsv(file('2014-12'),archive),/outside/)
assert.throws(()=>auditCsv(file('2015-01','2016'),archive),/inconsistent/)
assert.throws(()=>auditCsv(file(),{...archive,rows:1}),/rows/)
assert.throws(()=>auditCsv(file(),{...archive,startYear:2014}),/first year/)
assert.throws(()=>auditCsv(file(),{...archive,csvGzipSha256:'changed'}),/SHA-256/)
for(const key of ['trendBase','trendYear','year','compareYear','startYear','rseiYear','monitorYear','from','to']){
  const query=new URLSearchParams([[key,'2015'],[key,'2025']])
  assert.equal(windowIssue(query),null)
  query.append(key,'2014')
  assert.equal(windowIssue(query)?.field,key)
}

// A previous release might have saved both old and valid work in this browser.
// Preserve the old objects byte-for-byte while excluding them from views and quotas,
// and merge non-dismissed preset records with persistent dismissal tracking.
const run=(id,year)=>({id,schema:'jinsha-evidence-v1',kind:'assessment',title:'archive '+id,
  savedAt:'2025-12-31',viewUrl:'https://example.test/?year='+year,report:{year}})
const old=Array.from({length:30},(_,i)=>run(String(i),2014))
const store=new Map([['jinsha-evidence-v1',JSON.stringify(old)]])
globalThis.document={documentElement:{dataset:{jinshaMode:'public'}}}
globalThis.localStorage={
  getItem:key=>store.get(key)??null,
  setItem:(key,value)=>{
    assert.ok(key==='jinsha-evidence-v1'||key==='jinsha-dismissed-presets-v1')
    store.set(key,value)
  },
}
const presets=await presetArchives()
assert.ok(presets.length>=2)
assert.deepEqual((await savedRuns()).map(r=>r.id),presets.map(p=>p.run.id))
for(const preset of presets)await removeRun(preset.run.id)
assert.deepEqual(JSON.parse(store.get('jinsha-dismissed-presets-v1')),presets.map(p=>p.run.id))
assert.deepEqual(await savedRuns(),[])
await assert.rejects(saveRun(run('before',2014)),/研究成果/)
const current=run('in-range',2015)
await saveRun(current)
assert.deepEqual(await savedRuns(),[current])
assert.deepEqual(JSON.parse(store.get('jinsha-evidence-v1')).slice(1),old)
const mixed=run('older-baseline',2025)
mixed.report.comparison={year:2014}
await assert.rejects(saveRun(mixed),/研究成果/)
const forecast={kind:'forecast',viewUrl:'?scene=forecast',snapshot:{
  validFrom:'2026-01-01T00:00:00Z',validTo:'2026-01-01T02:00:00Z',
  stations:[{hours:[{time:'2026-01-01T01:00:00Z'}]}]}}
assert.ok(inSavedWindow(forecast))
forecast.snapshot.stations[0].hours[0].time='2014-12-31T23:00:00Z'
assert.equal(inSavedWindow(forecast),false)
forecast.snapshot.stations=[]
forecast.snapshot.validFrom='2014-12-31T23:00:00Z'
assert.equal(inSavedWindow(forecast),false)

// An invalid or interrupted response must not poison a later retry. A caller
// abandoning one map must not cancel a second map awaiting the same resource.
const queue=[]
let requests=0
globalThis.window={fetch:async(url,{signal})=>{
  requests++
  assert.ok(signal instanceof AbortSignal)
  assert.ok(url.href.includes('/snapshot/'))
  return queue.shift()()
}}
const {abortable,readFile}=await import('../public-export/snapshot-io.js')
await assert.rejects(readFile('../secret.json'),/unavailable/)
assert.equal(requests,0)
for(const [response,status] of [
  [()=>new Response('missing',{status:404}),404],
  [()=>new Response('denied',{status:403}),403],
  [()=>new Response('down',{status:503}),503],
  [()=>new Response('{"truncated":'),503],
  [()=>{throw new DOMException('slow','TimeoutError')},408]
]){
  queue.push(response)
  await assert.rejects(readFile('recovery/info.json'),error=>error.status===status)
}
const pending=Promise.withResolvers()
queue.push(()=>pending.promise)
const a=new AbortController(),b=new AbortController(),url='recovery/info.json'
const stopped=abortable(readFile(url),a.signal)
const live=abortable(readFile(url),b.signal)
a.abort()
await assert.rejects(stopped,error=>error.name==='AbortError')
pending.resolve(new Response('{"valid":true}'))
assert.equal(await live,await readFile(url))
assert.equal(requests,6)
console.log('Verified archive dates, hashes, legacy retention, preset dismissal, retry and isolated cancellation of shared requests.')
