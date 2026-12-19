import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {studyYears} from '../server/study-window.ts'
import { researchClimate } from '../server/workflow-core.ts'
import { fieldPreview } from '../server/field-core.ts'
import { screenStations,replayStudy } from '../src/rain-study.ts'
import { evidence,fieldTemplate,planCsv } from '../src/study-export.ts'
import { readViewQuery,writeViewQuery } from '../src/view-query.ts'

const stations=['a','b','c','d','e'].map(id=>({id,name:id,cover:{林地:.6,农田:.4}}))
const years=[2020,2021,2022]
const series=values=>values.map((value,i)=>({year:years[i],value}))
const data={stations,ndvi:series([0,0,0]),ndviHistory:{
  a:series([.7,.68,.68]),b:series([.7,.5,.71]),c:series([.7,null,.2]),d:series([.7,.65,.6]),e:series([.5,.5,0])
}}
const climate=stations.flatMap(({name})=>years.map((year,index)=>({station:name,year,temp_c:null,precip_mm:name==='d'?null:index*100})))
const original=researchClimate({stations,climate},()=>new Map(),0)
const edited=researchClimate({stations,climate},(id,field)=>new Map(id==='b' && field==='precipitation'?[[2021,0]]:[]),1)
const settings={base:2020,year:2021,drop:.02,budget:2}
const base=screenStations(data,original,settings)
const result=screenStations(data,edited,settings)
assert.deepEqual(base.priority.map(row=>row.station.id),['b','a'])
assert.deepEqual(result.priority.map(row=>row.station.id),['a'],'Include the exact threshold, exclude no increase and missing rain')
assert.deepEqual(result.baseline.map(row=>row.station.id),['b'],'Both methods use the same available capacity')
assert.equal(result.valid.length,3)
assert.equal(result.priority[0].forest,60)
assert.equal(result.baseline[0].now.rainChanged,true)
assert.equal(screenStations(data,edited,{...settings,drop:0}).candidates.length,1,'A zero threshold still requires a negative change')
assert.throws(()=>screenStations(data,edited,{...settings,base:2021}))
assert.equal(replayStudy(data,edited,settings,years).count,0,'No validation beyond the selected end year')
const replay={...settings,year:2022,base:2021}
const check=replayStudy(data,edited,replay,years)
assert.deepEqual([check.used,check.joint,check.simple,check.count,check.common],[1,1,0,1,0])
assert.deepEqual(check.workload.full,{rounds:1,selected:2,observed:2,hits:1,missed:0})
const missing=structuredClone(data)
missing.ndviHistory.a[2].value=null
assert.equal(replayStudy(missing,edited,replay,years).count,0,'Missing next year excludes both selections')
assert.equal(replayStudy(missing,edited,replay,years).workload.unknown,1)
assert.equal(replayStudy(data,edited,{...replay,base:2020},years).used,0,'Only replay matching time intervals')
const exported=evidence(data,edited,settings,result,'basin')
assert.equal(exported.climateRevision,1)
assert.equal(exported.inputs[1].climate[2021].rain,0)
assert.equal(planCsv(result.priority,settings,1,'增雨且降绿').split('\r\n').length,2)
const template=fieldTemplate(result.priority,settings,1)
assert.equal(fieldPreview(template).records.length,0,'Never generate field observations from station metadata')
const filled=template.replaceAll(',"","","","","","","",',',"2025-06-03T10:00:00+08:00","100","26","","","","",')
  .replace(/,"","(%|1)",""/g,',"0","$1","测试"')
const preview=fieldPreview(filled)
assert.deepEqual(preview.errors,[])
assert.deepEqual(preview.records.map(row=>row.value),[0,0])
const query=readViewQuery('?scene=dashboard&board=study&study=test&drop=0&budget=5&year=2025&compareYear=2023')
assert.deepEqual(readViewQuery(writeViewQuery(query,new URL('https://example.org')).search),query)
assert.equal(readViewQuery('?drop=-4&budget=1.5').dashboard.budget,undefined)
assert.equal(readViewQuery('?board=map').dashboard.view,'map')
assert.equal(readViewQuery('').dashboard.view,'study')
assert.equal(readViewQuery('?board=study&plan=low').dashboard.plan,'low')
const history=values=>values.map((value,i)=>({year:2016+i,value}))
const archive={...data,ndviHistory:{
  a:history([.69,.72,.71,.74,.70,.68,.10]),
  b:history([.5,.8,.79,.77,.70,.5]),
  c:history([.7,null,.8,.77,.70,.49])
}}
const recent=screenStations(archive,original,settings)
assert.deepEqual(recent.lows.map(row=>row.station.id),['a'],'A tie, missing year or future value cannot create or hide a new low')
assert.equal(recent.lows[0].gap,-.01)
assert.equal(recent.lows[0].median,.71)
assert.deepEqual(evidence(archive,original,settings,recent,'basin','low').fieldSelection,['a'])
const review={a:{decision:'暂缓外业',note:'=测试',updated:'2026-12-14'}}
assert.ok(planCsv(recent.lows,settings,0,'五年新低',review).includes('"暂缓外业","\'=测试"'))
const source=async file=>JSON.parse(await readFile(new URL('../../系统/data/'+file+'.json',import.meta.url),'utf8'))
const [{stations:network},{ndvi},archiveRain]=await Promise.all(['stations','gee/annual','climate_annual'].map(source))
const ndviHistory=Object.fromEntries(network.map(s=>[s.id,ndvi[s.name].map(([year,value])=>({year:+year,value}))]))
const current=researchClimate({stations:network,climate:archiveRain},()=>new Map(),0)
const {workload,folds}=replayStudy({stations:network,ndviHistory},current,{base:2024,year:2025,budget:3,drop:.02},studyYears)
assert.equal(folds.length,9)
const empty=folds.find(f=>f.year===2019)
assert.deepEqual([empty.candidates.length,empty.possible,empty.joint.length],[12,8,0])
assert.deepEqual(workload.joint,{rounds:6,selected:11,observed:11,hits:7,missed:19})
assert.deepEqual(workload.simple,workload.joint)
assert.deepEqual(workload.full,{rounds:9,selected:24,observed:24,hits:13,missed:13})
console.log('Verified rain/greenness selections, corrections, all decision years, equal and full capacity, timing, missing samples, field roundtrip and shared URLs.',workload)
