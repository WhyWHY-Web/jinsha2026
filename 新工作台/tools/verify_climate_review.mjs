import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname,join,resolve } from 'node:path'
import { createClimateReviewStore } from '../server/climate-review.ts'
import { climateReviewKey,climateReviewSignature } from '../server/climate-review-types.ts'

const scratch=await mkdtemp(join(tmpdir(),'jinsha-climate-review-'))
const pairs=[{stationId:'fixture-a',year:2025,ledger:{temp:0,precip:1000},annual:{temp:2,precip:900,rawTemp:1,rawPrecip:null,version:'fixture-v1',source:'fixture-source'}}]
const original=structuredClone(pairs),file=join(scratch,'reviews.json')
try {
  const store=createClimateReviewStore(file,async()=>pairs)
  assert.deepEqual(await store.list(),{revision:0,entries:[]},'No records are explained automatically')
  const draft={revision:0,stationId:'fixture-a',year:2025,status:'explained',reviewer:'核查甲',source:'fixture-processing-note-v1',reason:'测试材料解释采用值的加工过程',recordSignature:climateReviewSignature(pairs[0])}
  for(const patch of [
    {revision:-1},{revision:'0'},{year:2025.5},{status:'approved'},{reviewer:' '},{source:' '},{reason:'过短'},
  ])await assert.rejects(store.append({...draft,...patch}),error=>error.status===400)
  await assert.rejects(store.append({...draft,revision:1}),error=>error.status===409)
  await assert.rejects(store.append({...draft,stationId:'unknown'}),error=>error.status===404)
  await assert.rejects(store.append({...draft,year:2024}),error=>error.status===404)
  await assert.rejects(store.append({...draft,recordSignature:'old-values'}),error=>error.status===409)
  assert.equal((await store.list()).revision,0,'Rejected annotations cannot advance the journal')

  const simultaneous=await Promise.allSettled([store.append(draft),store.append({...draft,status:'rejected'})])
  assert.equal(simultaneous.filter(result=>result.status==='fulfilled').length,1)
  assert.equal(simultaneous.find(result=>result.status==='rejected').reason.status,409,'Only one writer can use a revision')
  const first=await store.list()
  assert.equal(first.entries[0].status,'explained');assert.equal(first.entries[0].previousId,null)
  assert.equal(first.entries[0].recordSignature,climateReviewSignature(pairs[0]))
  assert.equal(climateReviewKey(first.entries[0]),'fixture-a|2025')
  first.entries[0].source='mutated response'
  assert.notEqual((await store.list()).entries[0].source,'mutated response','API results must not mutate the in-memory journal')

  const returned=await store.append({...draft,revision:1,status:'rejected',source:'fixture-return-note',reason:'处理材料尚缺格点高程，退回补充'})
  assert.equal(returned.revision,2);assert.equal(returned.entries[1].previousId,1)
  const pending=await store.append({...draft,revision:2,status:'pending',source:'fixture-review-register',reason:'已收到材料但未完成复核，恢复待核实'})
  assert.deepEqual(pending.entries.map(entry=>entry.status),['explained','rejected','pending'])
  assert.deepEqual(pairs,original,'Human annotations must not rewrite climate input values')
  assert.deepEqual(await createClimateReviewStore(file,async()=>pairs).list(),pending,'Every state transition survives restart')
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),pending)
  const legacy=join(scratch,'mixed.json')
  const old={...pending.entries[0],year:2014}
  await writeFile(legacy,JSON.stringify({revision:1,entries:[old]}))
  const scoped=createClimateReviewStore(legacy,async()=>pairs)
  assert.deepEqual(await scoped.list(),{revision:1,entries:[]})
  await assert.rejects(scoped.append({...draft,revision:1,year:2014}),error=>error.status===422)
  const visible=await scoped.append({...draft,revision:1})
  assert.deepEqual(visible.entries.map(row=>row.id),[2])
  assert.equal(visible.entries[0].previousId,null)
  assert.deepEqual(JSON.parse(await readFile(legacy,'utf8')).entries,[old,...visible.entries])

  pairs[0].annual.version='fixture-v2';pairs[0].annual.temp=3
  await assert.rejects(store.append({...draft,revision:3}),error=>error.status===409,'A previous preview must not annotate a changed archive')
  assert.equal((await store.list()).revision,3)
  const rechecked=await store.append({...draft,revision:3,status:'pending',recordSignature:climateReviewSignature(pairs[0])})
  assert.equal(rechecked.entries[3].previousId,3)
  assert.notEqual(rechecked.entries[3].recordSignature,rechecked.entries[0].recordSignature)
  assert.equal(rechecked.entries[0].recordSignature,draft.recordSignature,'Earlier source snapshots remain intact')

  const blocked=join(scratch,'not-a-directory')
  await writeFile(blocked,'retain this file')
  const failed=createClimateReviewStore(join(blocked,'reviews.json'),async()=>pairs)
  const unreadable=await failed.list().catch(error=>error)
  if(unreadable instanceof Error)assert.match(unreadable.message,/ENOTDIR/)
  else assert.equal(unreadable.revision,0)
  await assert.rejects(failed.append({...draft,recordSignature:climateReviewSignature(pairs[0])}),/ENOTDIR|EEXIST/)
  assert.equal(await readFile(blocked,'utf8'),'retain this file')
  for(const payload of ['{broken','null',JSON.stringify({revision:1,entries:[]}),JSON.stringify({revision:1,entries:[null]})]) {
    const bad=join(scratch,'invalid.json');await writeFile(bad,payload)
    await assert.rejects(createClimateReviewStore(bad,async()=>pairs).list())
    assert.equal(await readFile(bad,'utf8'),payload,'Invalid journals are never silently reset')
  }
  console.log('Climate review checks passed: no automatic approval, source/author/reason validation, real-pair and snapshot binding, revision conflicts, append-only history, restart, immutable inputs and corrupt-file preservation.')
}finally {
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
  await rm(scratch,{recursive:true,force:true})
}
