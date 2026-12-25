import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {archiveAssessment,evaluateEcology,stationEcology} from '../server/ecology.ts'
import {assessPeriod} from '../server/period-assessment.ts'
import {runEcologyAgent} from '../server/agent.ts'
import {verifyAssessment} from '../server/assessment-integrity.ts'
import {studyYears,climateYears,studyNdvi} from '../server/study-window.ts'
import {ecologyHistory} from '../server/assessment-history.ts'
import {checkMonths,unusualChange,reviewStation} from '../server/assessment-review.ts'
import {valuesFor,annualCsv,periodCsv,matchesStation,metricAlert} from '../src/year-series.ts'
import {deriveRainReference} from '../server/rain-reference.ts'
import {assessmentCsv} from '../src/assessment-export.ts'
const data=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const load=async path=>JSON.parse(await readFile(join(data,path),'utf8'))
const {stations}=await load('stations.json')
const [archive,monthly,ledger,vi]=await Promise.all(['climate_annual','climate_monthly','climate','gee/annual'].map(p=>load(p+'.json')))
const assess=(year,compareYear,extra={},current={},before={})=>evaluateEcology(data,new URLSearchParams({scope:'basin',year:String(year),
  ...(compareYear?{compareYear:String(compareYear)}:{}),...extra}),current,before)
const sample=await assess(2020,2019)
assert.ok(sample.quality.review,'Assessments must include a reproducible input and change audit')
assert.equal(sample.quality.review.records.length,20)
const record=(r,name)=>r.quality.review.records.find(item=>item.name===name)
const pingshan=record(sample,'屏山')
assert.equal(pingshan.delta.precip,528.3)
assert.ok(Math.abs(pingshan.delta.eei-5.1758)<.000051)
assert.equal(pingshan.current.monthly.months,12)
assert.equal(pingshan.current.chirps,1378.803)
assert.equal(pingshan.earlier.chirps,1241.019)
assert.ok(pingshan.flags.some(f=>f.code==='rainJump'))
assert.ok(assessmentCsv(sample).includes('核查状态'))
const altered=await assess(2020,2019,{scenario:'wet'},{[pingshan.id]:{precip:900}})
assert.equal(record(altered,'屏山').current.monthly.rainDelta,pingshan.current.monthly.rainDelta)
assert.equal(record(altered,'屏山').current.precip,900)
assert.equal(record(altered,'屏山').current.modeledRain,1080)
assert.ok(record(altered,'屏山').flags.some(f=>f.code==='manual'))
assert.equal(record(sample,'雷波').current.archiveRainDelta,-283.2)
assert.equal(record(sample,'皎平渡').current.archiveTempDelta,8.56)
assert.equal(record(sample,'皎平渡').current.monthly.stationM,890)
assert.equal(record(sample,'皎平渡').elevation,2207)
assert.equal(record(sample,'皎平渡').current.gradeFlip,false)
assert.equal(record(await assess(2023,2022),'屏山').delta.ndvi,.1383)
const first=await assess(2015)
assert.equal(record(first,'石鼓').earlier,null)
const one={year:2021,station:'A',station_id:50,temp_c:12,precip_mm:100}
assert.deepEqual(climateYears([one,one]),[])
assert.deepEqual(climateYears([one,{...one,station:'B'}]),[])
assert.equal(climateYears([{...one,precip_mm:-1}])[0].precip_mm,null)
assert.deepEqual(studyNdvi({A:[[2020,.3],['2020',.4],[2021,2]]}),{A:[[2021,null]]})
assert.equal(checkMonths(monthly.slice(0,12).map(m=>({...m,month:1})),one).complete,false)
const months=monthly.filter(m=>m.station==='屏山'&&m.year===2020)
assert.equal(checkMonths(months.map((m,i)=>i?m:{...m,station_id:1}),{...one,station_id:undefined,year:2020}).complete,false)
const partial=reviewStation({
  name:'屏山',id:'pingshan',year:2020,before:2019,elevation:364,months,
  annual:archive.filter(r=>r.station==='屏山').map(r=>r.year===2020?{...r,temp_c:null}:r),
  ledger:[],ndvi:[[2019,.5],[2020,.4]],evi:[[2019,.33],[2020,.34]],current:{},earlier:{},
  evaluate:({precip})=>({eei:55,grade:'C',risk:4,modeledRain:precip})
})
assert.equal(partial.current.eei,null)
assert.equal(partial.delta.precip,528.3)
assert.ok(['rainJump','greenJump','evi'].every(code=>partial.flags.some(f=>f.code===code)))
assert.equal(unusualChange(2025,2016,500,()=>1).z,null)
assert.equal(unusualChange(2025,2024,500,()=>1).z,null)
assert.equal(unusualChange(2025,2024,500,y=>y).n,8)
const annual=await ecologyHistory(data,new URLSearchParams(),4,()=>({}))
assert.equal(annual.frames.length,11)
assert.equal(annual.revision,4)
assert.equal(annual.stations.length,20)
assert.equal(annual.frames[0].before,null)
assert.equal(annual.frames[5].sha256,sample.run.sha256)
for(const f of annual.frames)for(const metric of ['temp','precip','ndvi','eei','risk']){
  for(const row of valuesFor(annual,f.year,metric,'previous'))
    assert.equal(row.delta,row.review.delta?.[metric]??null,metric+' '+row.name+' '+f.year)
}
const annualRows=annualCsv(annual,'previous').split('\r\n')
assert.equal(annualRows.length,221)
assert.ok(annualRows[0].includes('"植被绿度","同站差值 NDVI","年降水量 mm"'))
assert.ok(annualRows[0].includes('"EEI 生态筛查指数 分","同站差值 EEI 筛查"'))
const windowHistory=await ecologyHistory(data,new URLSearchParams('baseYear=2015'),0,()=>({}))
const current=valuesFor(windowHistory,2025,'ndvi','difference')
assert.equal(current.filter(r=>r.review.delta.ndvi*r.review.delta.eei<0).length,9)
const leibo=current.find(r=>r.name==='雷波').review.current
assert.deepEqual([leibo.grade,leibo.ledgerGrade],['D','C'])
for(const [filter,n] of [['all',20],['flagged',18],['missing',0]]){
  const rows=current.filter(r=>matchesStation(r,filter))
  assert.equal(rows.length,n)
  const exported=annualCsv(windowHistory,'difference',{year:2025,filter,rows,metric:'ndvi'}).split('\r\n').slice(1)
  assert.deepEqual(exported.map(s=>s.split(',')[2].replaceAll('"','')),rows.map(r=>r.id))
}
for(const row of current){
  assert.equal(Boolean(metricAlert(row,'ndvi')),row.review.flags.some(f=>f.code==='greenJump'))
  assert.equal(metricAlert(row,'carbon'),undefined)
}
await verifyPeriod(annual)
const same=await assess(2015,2015)
assert.deepEqual(same.quality.review.records.map(s=>s.flags),first.quality.review.records.map(s=>s.flags))
const opposite=record(await assess(2021,2020),'白鹤滩')
assert.ok(opposite.flags.some(f=>f.code==='evi'))
assert.ok(annual.stations.every(s=>s.basins.length))
const edits={pingshan:{precip:800,records:{precip:{reason:'PRIVATE-MARKER'}}}}
assert.equal(record(await assess(2020,undefined,{},{},edits),'屏山').delta.precip,895.4)
const fixed=await ecologyHistory(data,new URLSearchParams('baseYear=2019'),5,y=>y===2019?edits:{})
const yearPoint=(y)=>fixed.frames.find(f=>f.year===y).points.find(p=>p.id==='pingshan')
assert.equal(yearPoint(2019).review.delta.precip,0)
assert.equal(yearPoint(2020).review.earlier.precip,800)
assert.equal(yearPoint(2020).review.delta.precip,895.4)
assert.equal(yearPoint(2020).review.current.monthly.ok,true)
assert.ok(!JSON.stringify(fixed).includes('PRIVATE-MARKER'))
await assert.rejects(()=>ecologyHistory(data,new URLSearchParams('baseYear=2014'),5,()=>({})))
const csv=['date,year,month,grid_id,lon,lat,precip_mm',...Array.from({length:12},(_,i)=>'2020-'+String(i+1).padStart(2,'0')+',2020,'+(i+1)+',a,99,29,1')]
const rainfall=rows=>deriveRainReference(rows.join('\n'),[{id:'test',lon:99,lat:29}],'').stations.test.years[2020]
assert.equal(rainfall(csv),12)
assert.equal(rainfall(csv.slice(0,-1)),null)
assert.equal(rainfall([...csv,csv.at(-1)]),null)
const results=[],tolerance=.000051
for(const year of studyYears){
  const report=await assess(year,year===studyYears[0]?undefined:year-1)
  assert.ok(await verifyAssessment(report))
  assert.equal(report.stations.length,stations.length)
  for(const s of report.stations){
    const a=archive.filter(r=>r.station===s.name&&r.year===year),ms=monthly.filter(r=>r.station===s.name&&r.year===year)
    assert.equal(a.length,1)
    assert.equal(ms.length,12)
    assert.equal(new Set(ms.map(t=>t.month)).size,12)
    assert.equal(s.inputs.temp,a[0].temp_c)
    assert.equal(s.inputs.precip,a[0].precip_mm)
    const u=record(report,s.name)
    assert.equal(u.current.monthly.ok,true)
    assert.ok(Math.abs(ms.reduce((a,m)=>a+m.temp_c/12,0)-a[0].temp_c)<=.010001)
    assert.ok(Math.abs(ms.reduce((a,m)=>a+m.precip_mm,0)-a[0].precip_mm)<=.650001)
    assert.equal(s.ndvi,vi.ndvi[s.name].find(r=>Number(r[0])===year)[1])
    assert.equal(u.current.evi,vi.evi[s.name].find(r=>Number(r[0])===year)[1])
    assert.ok(Number.isFinite(u.current.chirps))
    assert.ok(Object.values(s.metrics).every(Number.isFinite))
    const expected=stationEcology(s.baselineInputs)
    assert.equal(Object.keys(expected).length,18)
    for(const k in expected)assert.ok(Math.abs(s.metrics[k]-expected[k])<tolerance,k)
    const alt=ledger.stations[s.name].years.find(r=>Number(r[0])===year)
    const other=stationEcology({...s.baselineInputs,temp:alt[1],precip:alt[2]})
    assert.ok(Math.abs(u.current.ledgerEei-other.eei)<tolerance)
    if(u.earlier){
      const effect=14/1000*(.5+.42*s.inputs.cover['林地'])*u.delta.precip
      assert.ok(Math.abs(effect-u.delta.eei)<tolerance)
    }
    results.push({year,run:report.run.sha256,metrics:s.metrics,...u})
  }
}
const flagged=results.filter(r=>r.flags.length)
const summary={records:results.length,pairs:results.filter(r=>r.earlier).length,review:flagged.length,
  codes:Object.fromEntries([...new Set(flagged.flatMap(r=>r.flags.map(f=>f.code)))].sort().map(code=>[code,results.filter(r=>r.flags.some(f=>f.code===code)).length]))}
assert.equal(summary.records,220);assert.equal(summary.pairs,200)
if(process.argv[2]){
  const dir=process.argv[2]
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'年度核查.json'),JSON.stringify({summary,results},null,2))
  const fields=['站名','年份','年温 ℃','月温均值 ℃','月表站高 m','登记站高 m','较台账温差 ℃','年雨量 mm','月累计 mm','较台账雨差 mm','CHIRPS 格号','距离 km','CHIRPS mm','NDVI','EVI','EEI','换源 EEI','年雨量差 mm','邻格雨量差 mm','NDVI 差','EEI 差','换源后 EEI 差','核查提示','运行 SHA-256']
  const lines=results.map(r=>{const a=r.current,b=r.delta
    return [r.name,r.year,a.temp,a.monthly.temp,a.monthly.stationM,r.elevation,a.archiveTempDelta,a.precip,a.monthly.precip,a.archiveRainDelta,r.rainCell?.id,r.rainCell?.km,a.chirps,a.ndvi,a.evi,a.eei,a.ledgerEei,b?.precip,b?.chirps,b?.ndvi,b?.eei,b?.ledgerEei,r.flags.map(x=>x.message).join('。'),r.run]})
  await writeFile(join(dir,summary.records+'站年核查.csv'),'\uFEFF'+[fields,...lines].map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n'))
}
console.log('Annual input and change audit',JSON.stringify(summary))


async function verifyPeriod(annual){
  const summary=assessPeriod(annual)
  assert.equal(summary.stations.length,20)
  assert.deepEqual([summary.basins,summary.basinCount],[7,27])
  assert.equal(summary.metrics.length,7)
  assert.ok(summary.metrics.every(m=>m.n===20&&m.series.length===11))
  const rain=summary.metrics.find(m=>m.metric==='precip')
  assert.deepEqual([rain.delta,rain.stage,rain.opposite,rain.peak],[91.925,-50.381666667,true,{year:2020,delta:256.77}])
  assert.deepEqual(summary.metrics.filter(m=>m.opposite).map(m=>m.metric),['precip','eei','water','carbon'])
  const csv=periodCsv(summary)
  assert.equal(csv.trim().split('\r\n').length,78)
  assert.doesNotMatch(csv,/"(2014|2026)"/)
  assert.ok(csv.includes('"2015","0.54106","-0.005505","0.539481667","0.526685","-0.012796667"'))
  assert.equal(assessPeriod(annual,'station','pingshan').metrics.find(m=>m.metric==='precip').peak.delta,528.3)
  assert.equal(assessPeriod(annual,'zone','batang').stations.length,2)
  assert.throws(()=>assessPeriod(annual,'zone','unknown'),/所选站点/)
  const changing=structuredClone(annual)
  changing.frames.unshift({...annual.frames[0],year:2014})
  assert.deepEqual(assessPeriod(changing),summary)
  changing.frames[4].points[0].values.ndvi=null
  const reduced=assessPeriod(changing)
  assert.equal(reduced.metrics.find(m=>m.metric==='ndvi').n,19)
  assert.ok(!reduced.metrics.find(m=>m.metric==='ndvi').ids.includes(annual.stations[0].id))
  assert.deepEqual(reduced.metrics.find(m=>m.metric==='precip'),rain)
  changing.frames.push(changing.frames.at(-1))
  assert.throws(()=>assessPeriod(changing),/年度档案缺失或重复/)
  changing.frames.pop()
  changing.frames[2].points.push(changing.frames[2].points[0])
  assert.throws(()=>assessPeriod(changing),/站点记录重复/)
  for(const station of stations){
    const average=annual.frames.reduce((a,f)=>a+f.points.find(p=>p.id===station.id).values.eei,0)/11
    assert.ok(Math.abs(archiveAssessment(station,archive).eei-average)<.000051)
    assert.equal(archiveAssessment(station,archive.filter(row=>row.year!==2015)),null)
  }
  const ask=(prompt,params={})=>runEcologyAgent({prompt,...params},{sourceData:data,newData:fileURLToPath(new URL('../data/',import.meta.url)),
    stations,overrides:()=>({}),readHistory:async()=>annual})
  const full=await ask('2015—2025 年全站生态环境有哪些变化？')
  assert.match(full.answer,/20 站.*7 \/ 27.*91\.9 mm \/ -50\.4 mm.*方向相反/s)
  assert.equal(full.evidence.filter(item=>item.url?.includes('trendMode=pair')).length,4)
  assert.match((await ask('全期生态环境有哪些变化？',{view:{period:{scope:'station'}},stationId:'shigu'})).answer,/石鼓共 1 站/)
  assert.match((await ask('2014 年石鼓生态环境如何？')).answer,/未读取窗外观测/)
  const three=await ask('全流域全期 RSEI',{year:2025,compareYear:2020})
  assert.match(three.answer,/2015 年 0\.500640.*2020 年 0\.537772.*2025 年 0\.499784.*75\.0%/)
  assert.doesNotMatch(three.evidence[0].url,/rseiCompareYear/)
  assert.match((await ask('全流域 RSEI 2020 和 2025 年')).answer,/84\.4%/)
  assert.match((await ask('全流域 RSEI 2015 和 2025 年')).answer,/-0\.000133.*80\.1%/)
  console.log('Verified equal-station period analysis, archive EEI, missing-year exclusions, seven indicators and assistant evidence.')
}
