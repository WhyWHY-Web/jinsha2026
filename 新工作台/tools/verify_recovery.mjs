import {matchingControls,pairedVisits} from '../server/recovery-review.ts'
import {temporalBlocks,holdouts} from '../server/recovery-holdouts.ts'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {studyWindow,studyYears,studyRows,studyNdvi,windowIssue} from '../server/study-window.ts'
import {classify,episodes,frameRange,rainfall} from '../server/recovery-engine.ts'
import {observation,resampleImpact,summarize,median,selectCells,makeGroups} from '../server/recovery-common.ts'
import {eventSummary,eventSets} from '../server/recovery-common.ts'
import {studyAnswer} from '../server/agent-study.ts'
import {readStudyView,writeStudyView} from '../src/recovery-view.ts'
import {assessmentDigest} from '../server/assessment-integrity.ts'
import {verifyRecovery} from '../server/evidence.ts'
import {createRecoveryStore,verifyPrimary} from '../server/recovery-store.ts'
import {recoveryService} from '../server/recovery.ts'
import {recoveryRoute} from '../server/recovery-routes.ts'
import {researchClimate} from '../server/workflow-core.ts'
import {ledgerSeries} from '../server/ecology.ts'
import {screenStations,replayStudy} from '../src/rain-study.ts'

assert.deepEqual(studyWindow,{from:2015,to:2025,baselineFrom:2016,baselineEnd:2020})
for(const y of [1990,2014,2026,2025.1,'2014','2026','2025-01'])assert.equal(windowIssue({year:y}).code,'STUDY_WINDOW')
assert.ok(windowIssue(new URLSearchParams('year=2025&year=2026')))
assert.ok(!windowIssue({year:2025,compareYear:'2015'}))
const data=fileURLToPath(new URL('../data/',import.meta.url))
const read=async file=>JSON.parse(await readFile(new URL('../../系统/data/'+file,import.meta.url),'utf8'))
const {stations}=await read('stations.json')
const climate=studyRows(await read('climate_annual.json'))
const ndvi=studyNdvi((await read('gee/annual.json')).ndvi)
const annual=researchClimate({stations,climate},()=>new Map(),0)
const ledger=await ledgerSeries(fileURLToPath(new URL('../../系统/data/',import.meta.url)))
const archive={stations:stations.map(s=>({...s,cover:s.lc})),ndviHistory:Object.fromEntries(stations.map(s=>[
  s.id,ndvi[s.name].map(([y,value])=>({year:+y,value})),
]))}
assert.equal(Object.values(archive.ndviHistory).flat().length,220)
const settings={year:2025,base:2024,drop:.02,budget:3}
const current=screenStations(archive,annual,settings)
const names=rows=>rows.map(r=>r.station.name)
assert.deepEqual(names(current.declines),['金江街','绥江','溪洛渡','巴塘','雷波'])
assert.deepEqual(names(current.candidates),['金江街','绥江','溪洛渡','雷波'])
assert.deepEqual(names(current.lows),['金江街','盐源','巴塘'])
const replay=replayStudy(archive,annual,settings,[2014,...studyYears,2026])
assert.deepEqual(replay.folds.map(f=>f.year),studyYears.slice(1,-1))
const score=r=>[r.used,r.count,r.joint,r.simple,r.common]
assert.deepEqual(score(replay),[6,11,7,7,7])
assert.deepEqual(score(replayStudy(archive,annual,settings,studyYears.slice(1))),[5,9,5,6,6])
let diff=0,flips=0,filtered=0
for(const year of studyYears){
  for(const {id} of stations)if(annual.values[id][year].rain!==ledger.values[id][year].rain)diff++
  if(year===2015)continue
  const options={...settings,base:year-1,year}
  const a=screenStations(archive,annual,options),b=screenStations(archive,ledger,options)
  if(year<2020)assert.equal(a.lows.length,0)
  if(year===2020)assert.equal(a.lows.length,4)
  for(const row of a.rows)if((row.rain>0)!==(b.rows.find(r=>r.station.id===row.station.id).rain>0)){
    flips++
    if(row.decline)filtered++
  }
}
assert.deepEqual([diff,flips,filtered],[72,7,4])

// Deliberately constructed edge cases, never included in a published product.
const p=Array(132).fill(1)
const rain=rainfall(p,'p20')
assert.deepEqual(rain.slice(0,3).map(r=>r.p3),[null,null,3])
assert.equal(rain[72].peers,9)
assert.equal(rain[74].peers,10)
assert.equal(rain[74].dry,true)
p[74]=null
assert.ok(rainfall(p,'p20').slice(74,77).every(r=>r.dry===null))
const mock=rain.map((r,i)=>({...r,dry:[72,73,76,77,130,131].includes(i)}))
const events=episodes(mock,4,'p20')
assert.equal(events.length,3)
assert.equal(events[0].recurrence,'2021-05')
assert.equal(events[2].exited,false)
const tie=Array.from({length:132},(_,i)=>[.3,.2,.1][i%3])
tie.splice(72,3,.1,.2,.3)
assert.equal(rainfall(tie,'p20')[74].dry,true,'Decimal P3 equality is inclusive')
const gap=structuredClone(mock)
gap[74].dry=null
assert.equal(episodes(gap,4,'p20')[0].exited,true)
gap[75].dry=null
assert.equal(episodes(gap,4,'p20')[0].exited,false,'A new dry reading after a gap cannot establish exit')
mock[73].dry=null
assert.equal(episodes(mock,4,'p20').length,2)
const frames=Array.from({length:13},(_,i)=>({phase:i<5?'event':'after',end:i<5?'2021-03-26':'2021-05-01'}))
const event={...events[0],end:'2021-03',recurrence:null}
const outcome=(a,e={},change=null)=>classify(frames.slice(0,a.length),a,{...event,...e},change,{drop:.03,tolerance:.02})
const down=[-.03,-.03,null,0,0],low=Array(8).fill(-.021)
assert.equal(outcome([0,null,0,null,0]).status,'insufficient')
assert.equal(outcome([-.05,null,-.06,0,0]).status,'noDrop')
assert.equal(outcome(Array(13).fill(null)).status,'insufficient')
assert.equal(outcome([...down,-.02,-.02]).confirm,2)
assert.equal(outcome([...down,-.02,null,-.02,-.02]).confirm,4)
assert.equal(outcome([...down,...low]).status,'censored')
assert.equal(outcome([...down,...low.slice(0,7)]).status,'truncated')
assert.equal(outcome([...down,...low],{recurrence:'2021-05'}).status,'recurrent')
assert.equal(outcome([...down,...low],{},'2021-05').status,'cover')
assert.equal(outcome([...down,...low],{left:true}).status,'truncated')
const lagged=frames.slice(0,5).map((p,i)=>i===3?{...p,phase:'cross'}:p)
assert.equal(classify(lagged,[0,0,-.04,-.04,-.04],event,null,{drop:.03,tolerance:.02}).status,'noDrop')
assert.deepEqual(temporalBlocks([{start:'2021-03',end:'2021-04'},{start:'2021-01',end:'2021-02'},
  {start:'2021-02',end:'2021-03'},{start:'2022-01',end:'2022-03'}]).map(v=>v.items.length),[3,1])
const uncertain=outcome([...down,null,0,...low.slice(0,6)])
assert.deepEqual([uncertain.status,uncertain.possible,uncertain.confirm],['unknown',2,null])
assert.equal(summarize([]).median,null)
assert.equal(summarize(Array(6).fill(uncertain)).median,null)
assert.equal(median([0,null,.1]),.05)
const obs=[[12,0,200,0,0,0],[7,600,400,0,0,0],[3,100,0,0,0,0],[4,-3000,0,0,1,4096|512]]
assert.equal(observation(obs,{index:'NDVI',qa:'standard'}).value,.01)
assert.equal(observation(obs,{index:'NDVI',qa:'four'}).value,null)
assert.equal(observation(obs,{index:'EVI',qa:'marginal'}).valid,4)
assert.equal(observation(obs,{index:'NDVI',qa:'marginal'}).valid,3)

const store=await createRecoveryStore(data)
const verified=verifyPrimary(store)
const {primary}=store.catalog
assert.equal(new Set(primary.map(row=>row.runId)).size,31)
for(const row of primary){
  const {info,cells}=store.run(row.runId)
  assert.equal(row.lastFrame,info.frames.length-1)
  assert.equal(info.spec.index,'NDVI')
  assert.equal(info.spec.rain,'p20')
  assert.equal(info.spec.qa,'standard')
  assert.equal(row.included,cells.length)
  assert.equal(row.judged,selectCells(cells,{status:'judged'}).length)
  assert.equal(row.declined,selectCells(cells,{status:'drop'}).length)
  for(const status of eventSets.slice(1))assert.equal(row.statuses[status],selectCells(cells,{status}).length)
}
const expectedSets={all:[31,5,1573,962,187,11,136],confirmed:[5,3,472,360,90,11,45],
  unknown:[10,3,896,776,166,10,136],censored:[1,1,121,108,60,2,38]}
for(const eventSet of eventSets){
  const s=eventSummary(primary,eventSet)
  assert.deepEqual([s.rows.length,s.areas,s.included,s.judged,s.declined,s.confirmed,s.unknown],expectedSets[eventSet])
  const prompt=eventSet==='unknown'?'哪些偏干时段有随访缺测？':'当前组合中有多少格次确认回升？'
  const reply=await studyAnswer(prompt,{study:{recovery:{eventSet}}},{recovery:async()=>({catalog:async()=>store.catalog})})
  assert.equal(reply.study.confirmed,s.confirmed)
  assert.equal(reply.study.unknown,s.unknown)
  assert.equal(reply.study.unit,'格次')
  const target=eventSet==='unknown'?'unknown':'confirmed'
  assert.equal(reply.evidence.length,1+s.rows.filter(r=>r.statuses[target]).length)
  for(const [i,item] of reply.evidence.entries()){
    const q=new URL(item.url,'https://example.test').searchParams
    const view=readStudyView(q)
    assert.equal(view.eventSet,eventSet)
    if(i){
      assert.ok(s.rows.some(r=>r.runId===view.runId&&r.lastFrame===view.frame&&r.statuses[target]))
      assert.equal(view.filter.status,target)
    }else assert.equal(view.page,'events')
    writeStudyView(q,undefined)
    assert.ok(!q.has('eventSet'))
  }
}
console.log('Verified 31 primary event summaries, four subsets and linked observations for maps and agent.')
assert.equal(verified,1573)
assert.deepEqual(Object.fromEntries(store.catalog.areas.map(a=>[a.area,[a.counts.candidates,a.counts.rain,a.counts.soils]])),
  {shigu:[173,7,28],benzilan:[62,5,11],muli:[121,8,20],xiluodu:[7,1,2],yanyuan:[12,2,5]})
assert.deepEqual(store.catalog.excluded.map(a=>[a.area,a.classified,a.forest]),[['gangtuo',441,0]])
assert.equal(store.catalog.areas.reduce((n,a)=>n+a.choices.length,0),344)
const gridScript=await readFile(new URL('../scripts/recovery_grid.py',import.meta.url))
const scriptSha=createHash('sha256').update(gridScript).digest('hex')
for(const meta of store.catalog.areas){
  const {source}=store.area(meta.area)
  assert.equal(source.provenance.script,scriptSha,meta.name+' must match the released preprocessing script')
  assert.equal(source.provenance.batches.length,28)
  assert.equal(source.periods[0].start,'2015-01-01')
  assert.equal(source.periods.at(-1).end,'2025-12-31')
  assert.deepEqual(source.provenance.rainUrls.map(v=>[v.first,v.last]),[[2015,2015],[2016,2025]])
  assert.equal(new Set(source.cells.flatMap(c=>c.childIndices)).size,4*source.cells.length)
  assert.equal(new Set(source.cells.map(c=>c.id)).size,source.cells.length)
  assert.ok(source.cells.every(c=>c.raw.every(children=>children.length===4)&&c.demCount>=135))
}
const meta=store.catalog.areas[0],id=meta.defaultRun
const run=store.run(id),spec=run.info.spec
assert.equal(meta.area,'shigu')
assert.equal(spec.eventId,'2021-01_2021-05')
const {books,source}=store.area('shigu')
assert.equal(frameRange(source.periods,event,0).filter(f=>f.phase==='event').length,5)
assert.equal(run.info.frames.filter(f=>f.phase==='event').length,9)
assert.equal(run.info.frames.find(f=>f.phase==='cross').start,'2021-05-25')
assert.ok(books.p20.gauges.every(g=>g.months.slice(72,77).every(r=>r.dry)&&!g.months[71].dry&&!g.months[77].dry))
assert.deepEqual([source.periods.length,source.cells.length,source.gauges.length],[253,173,7])
assert.equal(run.info.totals.judged,156)
assert.equal(run.info.totals.declined,9)
assert.equal(run.info.totals.statuses.unknown,9)
assert.equal(run.info.totals.median,null)
assert.equal(selectCells(run.cells,{altitude:'low',face:'偏南'}).length,0)
assert.equal(selectCells(run.cells,{soil:'clayLow'}).length,62)
assert.equal(store.submit({...spec}).runId,id)
assert.throws(()=>store.submit({...spec,layer:'soil'}),e=>e.status===422)
assert.throws(()=>store.submit({...spec,version:'obsolete'}),e=>e.status===409)

const db=new DatabaseSync(':memory:')
const service=recoveryService(data,()=>db,true)
const route=(path,q='',input=null,reader=service)=>recoveryRoute(reader,path,new URLSearchParams(q),input)
const root='runs/'+id+'/'
const first=await route(root+'cells','limit=1')
assert.equal(first.next,1)
const cell=first.cells[0]
const detail=await route(root+'cells/'+cell.id)
assert.ok(detail.observations.every(o=>o.children.length===4&&o.reference.length===5))
for(const param of ['altitude=low&face=偏南','soil=clayLow','status=drop','bbox=99,26,101,27']){
  const [list,groups,exp]=await Promise.all(['cells','groups','export'].map(key=>route(root+key,param)))
  assert.deepEqual(list.totals,groups.totals)
  assert.deepEqual(exp.totals,list.totals)
  assert.equal(list.selection,exp.selection)
  assert.equal(exp.cells.length,exp.totals.included)
}
const checks=await route(root+'validation','status=drop')
assert.equal(checks.blocks.length,2)
assert.equal(checks.impactRange.range,null)
const defaultCheck=await route(root+'validation')
const range=defaultCheck.impactRange
assert.equal(range.judged,156)
assert.ok(range.blocks>=5&&range.replicates===1000&&range.range[0]<=range.range[1])
assert.deepEqual(range,resampleImpact([...run.cells].reverse()))
const example=[1,2,3,4,5].map(rainId=>({rainId,impact:rainId===5?null:0.02}))
assert.equal(resampleImpact(example).range,null,'A completely missing block is not a usable block')
example[4].impact=0.02
assert.deepEqual(resampleImpact(example).range,[.02,.02])
const matched=await route(root+'export','altitude=high&face=偏北')
for(const query of ['status=drop','soil=clayLow','rainId=20&face=东西']){
  const subset=await route(root+'groups',query)
  assert.equal(subset.groups.length,new Set(subset.groups.map(g=>JSON.stringify(g.filter))).size)
  for(const g of subset.groups){
    assert.deepEqual(summarize(selectCells(run.cells,g.filter)),g.totals,'Reopen the same sample with the returned filter')
    if(query==='soil=clayLow')assert.equal(g.filter.soil,'clayLow')
  }
}
assert.equal(matched.cells.length,37)
assert.equal(matched.groups.length,4)
assert.ok(matched.groups.every(g=>g.filter.face==='偏北'&&g.filter.altitude==='high'))
const controlsCheck=matched.validation.alternatives.find(c=>c.title==='同格非偏干同期')
assert.ok(controlsCheck.totals?.included>0)
assert.equal([...controlsCheck.event.matchAll(/起 (\d+) 格/g)].reduce((n,r)=>n+Number(r[1]),0),controlsCheck.totals.included)
const empty=await route(root+'export','altitude=low&face=偏南')
assert.equal(empty.groups.length,4)
assert.ok(empty.groups.every(g=>g.totals.included===0))
assert.equal(empty.validation.alternatives.find(c=>c.title==='同格非偏干同期').event,null)
const save={...matched,view:{runId:id,filter:matched.filter},source:'http://127.0.0.1/'}
const validate=async packet=>verifyRecovery({...packet,digest:await assessmentDigest(packet)})
assert.ok(await validate(save))
const retro=structuredClone(save)
delete retro.validation
retro.groups=makeGroups(retro.cells,retro.filter,true)
assert.ok(await validate(retro))
for(const invalid of [
  p=>p.info.event.start='2021-13',p=>p.info.frames[0].start='2020-02-31',p=>p.view.rainMonth='2026-01',
  p=>p.info.spec.index='EVI',p=>p.validation.impactRange.blocks++,p=>p.validation.blocks[0].totals.included++,
  p=>p.info.event.end='2021-04',p=>p.info.algorithm='f'.repeat(64),
]){
  const packet=structuredClone(save)
  invalid(packet)
  assert.equal(await validate(packet),false,'Recomputing the outer digest must not admit mismatched evidence')
}
console.log('CHIRPS block resampling and same-cell control:',JSON.stringify({range,matched:controlsCheck.event}))
assert.deepEqual(checks.holdouts,holdouts(store))
assert.deepEqual([checks.holdouts.episodes,checks.holdouts.excluded,checks.holdouts.folds.length],[7,3,18])
for(const fold of checks.holdouts.folds){
  assert.ok(!fold.latest||fold.latest<fold.cutoff)
  assert.ok(fold.test.trials.length>=1)
  for(const key of fold.test.trials)assert.equal(store.run(key).info.spec.area,fold.area)
  for(const key of fold.train.trials){
    const trial=store.run(key)
    assert.equal(trial.info.spec.rain,'prior')
    assert.notEqual(trial.info.spec.area,fold.area)
    assert.ok(trial.info.frames.at(-1).end.slice(0,7)<fold.cutoff)
    assert.equal(trial.info.frames.at(-1).step,8)
  }
  if(fold.train.events<2||fold.train.areas<2)assert.equal(fold.impactMAE,null)
  for(const side of [fold.train,fold.test]){
    const judged=side.trials.map(id=>store.run(id)).filter(run=>run.cells.some(c=>c.impact!==null))
    assert.equal(side.areas,new Set(judged.map(run=>run.info.spec.area)).size)
    assert.equal(side.rain,new Set(judged.flatMap(run=>run.cells.filter(c=>c.impact!==null).map(c=>run.info.spec.area+':'+c.rainId))).size)
  }
}
for(const m of store.catalog.areas){
  const result=store.run(m.defaultRun)
  assert.equal(m.months,132)
  assert.equal(m.periods,253)
  assert.equal(result.info.spec.area,m.area)
  assert.equal(result.info.spec.version,m.version)
  for(const c of result.cells)for(const d of c.delta)if(d!=null)assert.ok(Math.abs(d)<=result.info.axes.delta)
}
assert.ok(checks.alternatives.every(c=>!c.totals||c.totals.included<=9))
const privateRecord={runId:id,eventId:spec.eventId,visitId:'test',cellId:cell.id,revision:0,
  date:'2021-06-01',source:'test',reason:'test',kind:'field',role:'gap',canopy:0,disturbance:'未核',
  lon:cell.lon,lat:cell.lat,moisture:0,depth:20}
await assert.rejects(()=>route('reviews','',{...privateRecord,lat:0}),e=>e.status===422)
await assert.rejects(()=>route('reviews','',{...privateRecord,date:'2025-02-29'}),e=>e.status===422)
await assert.rejects(()=>route('reviews','',{...privateRecord,depth:null}),e=>e.status===422)
assert.equal((await route('reviews','',privateRecord)).records[0].revision,1)
await assert.rejects(()=>route('reviews','',privateRecord),e=>e.status===409)
assert.equal((await route('reviews','',{...privateRecord,revision:1,reason:'recheck'})).records.length,2)
await assert.rejects(()=>route('reviews','',privateRecord,{...service,reviews:undefined}),e=>e.status===403)
assert.ok(!JSON.stringify(await route(root+'export')).includes('recheck'))
const attempt={...privateRecord,visitId:'batch-1'}
await assert.rejects(()=>route('reviews','',{runId:id,records:[attempt,{...attempt,visitId:'batch-2',lat:0}]}),e=>e.status===422)
assert.equal((await route('reviews','runId='+id)).records.length,2,'Reject the entire invalid batch')
await assert.rejects(()=>route('reviews','',{runId:id,records:[attempt,attempt]}),e=>e.status===422)
assert.equal((await route('reviews','',{runId:id,records:[attempt,{...attempt,visitId:'batch-2'}]})).records.length,4)
const sample=run.cells.find(r=>r.decline!==null&&matchingControls(r,run.cells).length)
assert.ok(sample)
const controls=matchingControls(sample,run.cells)
assert.ok(controls.every(c=>c.status==='noDrop'&&c.rainId===sample.rainId&&c.forestType===sample.forestType&&c.face===sample.face))
const anchor={...privateRecord,cellId:sample.id,moisture:15,canopy:45}
const other={...anchor,cellId:controls[0].id,canopy:47,moisture:16}
assert.equal(pairedVisits(sample,controls,[anchor,{...other,date:'2021-06-02'}]).length,0)
assert.equal(pairedVisits(sample,controls,[anchor,{...other,kind:'scene'}]).length,0)
assert.equal(pairedVisits(sample,controls,[anchor,{...other,depth:10}])[0].moisture,null)
const pairs=pairedVisits(sample,controls,[anchor,other,{...other,revision:2,canopy:46}])
assert.deepEqual(pairs.map(p=>[p.canopy,p.moisture]),[[-1,-1]])
db.close()
console.log('Verified 220 station-years, three annual strategies, climate-source flips, recovery edge cases, '+verified+' cross-checked cell-event records, filters, exports, spatial support and review revisions.')
