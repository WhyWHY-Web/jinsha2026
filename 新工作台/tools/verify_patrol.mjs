import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {rainfall} from '../server/recovery-engine.ts'
import {childEvidence,median,round6} from '../server/recovery-common.ts'
import {patrolRun,readStudyView,writeStudyView} from '../src/recovery-view.ts'
import {data,gaps,gridGeoJSON,qualityReason,sceneUrl,verifyScope} from '../src/patrol/study.ts'
import {blankRecord,parseRecord,permit,progress,reviewNote} from '../src/patrol/record.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)),false)
const {info,cells}=store.run(patrolRun)
const nine=cells.filter(c=>c.decline!==null)
const {source}=store.area('shigu')
assert.ok(verifyScope(info,nine))
assert.ok(!verifyScope(info,nine.slice(1)))
assert.ok(!verifyScope({...info,spec:{...info.spec,version:'other'}},nine))
assert.deepEqual([cells.length,info.totals.judged,info.totals.statuses.cover,info.totals.statuses.insufficient],[173,165,2,6])
assert.deepEqual(nine.map(c=>c.id),data.grid)
assert.deepEqual(nine.map(c=>c.confirm),[null,2,2,null,null,2,3,null,2])
assert.equal(nine[1].delta[10],-.05085)
assert.equal(nine[0].soilId,nine[1].soilId)
assert.equal(nine[0].soilId,'S137')
assert.ok(nine.slice(0,2).every(c=>c.forestType===2))
assert.equal(Math.round(Math.hypot(nine[0].east-nine[1].east,nine[0].north-nine[1].north)),464)
const repeat=patch=>store.run(store.submit({...info.spec,...patch}).runId).cells.filter(c=>c.decline!==null)
assert.deepEqual([.02,.04].map(drop=>repeat({drop}).length),[13,7])
assert.deepEqual(repeat({index:'EVI'}).map(c=>c.id),['R16C10'])
const rain=rainfall(source.gauges.find(g=>g.id===20).p,'p20')
for(const m of data.months){
  const r=rain.find(r=>r.month===m.month)
  assert.deepEqual([round6(r.p3),round6(r.threshold),r.peers,r.dry],[m.p3,m.p20,m.n,m.p3<=m.p20])
}
assert.equal(data.early.length,10)
for(const s of data.early){
  const cell=source.cells.find(c=>c.id===s.grid)
  const i=source.periods.findIndex(f=>f.start===s.start)
  assert.ok(i>=0&&source.periods[i+4].end===s.end)
  assert.equal(s.start,s.year+'-01-01')
  const frame=store.series(cell,info.spec).slice(i,i+5)
  assert.ok(frame.every(f=>f.delta!==null))
  assert.deepEqual(frame.map(f=>f.delta),s.delta)
  assert.equal(median(s.delta),s.median)
}
assert.ok(data.early[0].delta.slice(0,2).every(d=>d<=-.03))
const tiers={}
for(const {id,periods} of gaps){
  const cell=source.cells.find(c=>c.id===id)
  const series=store.series(cell,info.spec)
  for(const p of periods){
    const f=info.frames.find(f=>f.step===p.step)
    assert.deepEqual([p.start,p.end],[f.start,f.end])
    assert.equal(series[f.i].valid,0)
    assert.equal(qualityReason(id,p.step).includes('仅 3 年'),series[f.i].years===3)
    const expected=p.step===8?['可靠性不合格','VI 质量不合格']:p.step===4?['高气溶胶','边缘质量']:['边缘质量']
    for(const [i,r] of cell.raw[f.i].entries())assert.deepEqual(childEvidence(r,i,f.start,info.spec).reasons,expected)
    tiers[p.tier]=(tiers[p.tier]??0)+1
    assert.ok(p.scenes.every(s=>s.date>=f.start&&s.date<=f.end&&sceneUrl(s.id).endsWith('/'+s.id)))
    assert.equal(p.valid,Math.max(...p.scenes.map(s=>s.counts[id])))
    assert.equal(p.valid>0,!!p.scene)
    assert.ok(p.valid<=p.total)
    if(p.step===8)assert.equal(p.valid,0)
  }
}
assert.deepEqual(tiers,{'可补看':7,'局部':4,'无有效覆盖':5})
assert.deepEqual([data.coverage.length,new Set(data.coverage.map(s=>s.date)).size],[12,11])
assert.deepEqual(data.pre,{valid:241,low:[0,44]})
assert.deepEqual(data.sectors.map(s=>s.valid),[170,276,485])
assert.deepEqual(data.sectors.map(s=>s.low),[[0,25,86,90],[1,0,0,1],[0,8,3,3]])
assert.deepEqual(data.splits[1].north,data.sectors[0])
assert.deepEqual(data.splits[1].south,data.sectors[1])
for(const [i,low] of data.pixels.low.entries()){
  assert.equal(low.length,data.sectors.reduce((sum,s)=>sum+s.low[i],0))
  assert.equal(new Set([...low,...data.pixels.missing]).size,low.length+data.pixels.missing.length)
}
const geo=gridGeoJSON(nine)
for(const [i,f] of geo.features.entries()){
  const ring=f.geometry.coordinates[0]
  assert.deepEqual(ring[0],ring.at(-1))
  assert.deepEqual([...ring].reverse().slice(0,-1),nine[i].polygon)
  assert.ok(ring.every(([x,y])=>x>99&&x<101&&y>26&&y<27))
  assert.ok(ring.slice(1).reduce((a,[x,y],j)=>a+ring[j][0]*y-x*ring[j][1],0)>0)
}
const search=new URLSearchParams('mode=recovery&pane=meeting&runId='+patrolRun+'&patrol=task')
assert.equal(readStudyView(search).patrol,'task')
writeStudyView(search,{...readStudyView(search),page:'map'})
assert.equal(search.has('patrol'),false)
for(const q of ['pane=map&patrol=site','pane=meeting&patrol=bad','pane=meeting&patrol=task&runId='+'0'.repeat(32)]){
  assert.ok(!readStudyView(new URLSearchParams(q)).patrol)
}
const today='2026-01-02'
const draft=blankRecord()
assert.equal(reviewNote(draft,today),null)
assert.equal(permit(draft),false)
draft.read=true
draft.access='许可与安全均已核实'
assert.equal(permit(draft),false)
draft.basis='TEST'
assert.equal(permit(draft),true)
assert.match(progress(draft,today),/P1/)
for(const p of draft.points)Object.assign(p,{date:today,seen:'已观察',position:'TEST-'+p.id,wide:p.id+'W',detail:p.id+'D',
  terrain:'测试',tree:'测试',surface:'植被覆盖',crown:'可见连续林冠',erosion:'未见明显冲刷'})
assert.match(progress(draft,today),/待独立复核/)
Object.assign(draft,{reason:'测试',due:'2026-03-25',advice:'建议同季复拍'})
assert.match(progress(draft,today),/草稿/)
assert.deepEqual(parseRecord(JSON.stringify(draft)),draft)
assert.match(reviewNote(draft,today),/P3W/)
for(const edit of [r=>r.ticket='other',r=>r.points.reverse(),r=>r.points.splice(0,1),r=>r.read='true',r=>r.due='2026-02-30',
  r=>r.advice='正式办结',r=>r.points[0].seen='无法到达',r=>r.points[2].rawPhoto='unknown',r=>r.reason='长'.repeat(241)]){
  const wrong=structuredClone(draft)
  edit(wrong)
  assert.throws(()=>parseRecord(JSON.stringify(wrong)))
}
draft.points[2].wide=draft.points[0].wide
assert.match(progress(draft,today),/重复/)
draft.points[2]={...blankRecord().points[2],seen:'无法到达',date:today}
assert.match(progress(draft,today),/缺少未到原因/)
draft.points[2].note='测试'
assert.match(progress(draft,today),/未到位置/)
draft.advice='退回补证'
assert.match(progress(draft,today),/草稿/)
assert.doesNotMatch(reviewNote(draft,today),/P1W/)
assert.match(reviewNote(draft,today),/不出具现场判断/)
console.log('YL-SG-01 checked: 9 grids, 50 early composites, 64 child quality records, 16 gaps, 4 images, handoff and import guards.')
