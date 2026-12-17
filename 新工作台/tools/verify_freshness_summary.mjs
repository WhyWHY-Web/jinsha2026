import assert from 'node:assert/strict'
import {windowIssue,inStudyYear,inStudyDate} from '../server/study-window.ts'
import { readFile } from 'node:fs/promises'
import { forecastFreshness,forecastSummary,forecastUsable,snapshotLiveStatus } from '../server/forecast-model.ts'

const start=Date.parse('2026-12-01T00:00:00Z'),hour=3_600_000
const snapshot={id:'fixture-batch',retrievedAt:new Date(start).toISOString(),validFrom:new Date(start).toISOString(),validTo:new Date(start+72*hour).toISOString(),stations:[{hours:[{time:new Date(start+72*hour).toISOString()}]}]}
const summary=forecastSummary(snapshot)
assert.equal('stations' in summary,false,'The summary must not carry hourly station arrays')
assert.ok(Buffer.byteLength(JSON.stringify(summary))<512)
assert.equal(forecastSummary(null),null)
const source={id:'forecast',label:'七天气象预报',state:'fresh',detail:'真实来源说明',retrievedAt:summary.retrievedAt,validTo:summary.validTo}
const status={asOf:summary.retrievedAt,mode:'service',collecting:true,sources:[source],history:[]}
for(const [now,reason] of [[start,'current'],[start+12*hour,'current'],[start+12*hour+1,'stale'],[start+72*hour,'expired']]) {
  assert.equal(forecastFreshness(summary,now).reason,reason)
  assert.equal(forecastUsable(snapshot,now),reason==='current')
  const publicStatus=snapshotLiveStatus(status,summary,now)
  assert.equal(publicStatus.collecting,false)
  assert.equal(publicStatus.sources[0].state,reason==='current'?'offline':'delayed')
  assert.match(publicStatus.sources[0].detail,/只读资料快照.*刷新网页不采集新资料.*重新导出/s)
}
assert.equal(forecastFreshness({...summary,retrievedAt:new Date(start+300_001).toISOString()},start).reason,'invalid')
assert.equal(forecastFreshness({...summary,lastForecastHourAt:null},start).reason,'invalid')
assert.equal(forecastFreshness(null,start).reason,'missing')
assert.equal(snapshotLiveStatus({...status,sources:[{...source,state:'failed'}]},summary,start).sources[0].state,'failed','A retained snapshot must not hide a source failure')

// Execute the actual public adapter and transport cache against small HTTP fixtures.
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
const ioCode=(await readFile(new URL('../public-export/snapshot-io.js',import.meta.url),'utf8')).replaceAll('import.meta.url',JSON.stringify('https://fixture.test/jinsha2026/runtime/snapshot-io.js')).replace(/^export /gm,'')
let attempts=0
const fixtureIO=await new AsyncFunction('window',ioCode+'\nreturn {readFile,abortable};')({fetch:async(_url,options)=>{
  attempts++
  if(attempts===1)return new Response('<html>Not ready</html>')
  if(attempts===2)return new Response('',{status:403})
  assert.ok(options.signal instanceof AbortSignal)
  return new Response('{"ok":true}')
}})
await assert.rejects(fixtureIO.readFile('recovery/catalog.json'),{status:503})
await assert.rejects(fixtureIO.readFile('recovery/catalog.json'),{status:403})
assert.equal(await fixtureIO.readFile('recovery/catalog.json'),'{"ok":true}')
assert.equal(attempts,3)
const apiCode=(await readFile(new URL('../public-export/public-api.js',import.meta.url),'utf8')).replace(/^import[^\r\n]*(?:\r?\n|$)/gm,'').replaceAll('import.meta.url',JSON.stringify('https://fixture.test/jinsha2026/runtime/public-api.js'))
async function publicFixture(withSummary=true) {
  const calls=[]
  const fixtures={'api/live/status.json':status,'api/live/forecast.json':{snapshot,usable:true,sourceStatus:source},'api/dashboard.json':{stations:[]},...(withSummary?{'api/live/forecast-summary.json':summary}:{})}
  const window={fetch:async input=>{
    const path=new URL(input).pathname.split('/snapshot/')[1];calls.push(path)
    return Object.hasOwn(fixtures,path)?new Response(JSON.stringify(fixtures[path]),{status:200}):new Response('',{status:404})
  }}
  const io=await new AsyncFunction('window',ioCode+'\nreturn {readFile,abortable};')(window)
  await new AsyncFunction('window','document','location','readFile','forecastUsable','snapshotLiveStatus','runEcologyAgent','createBrowserWorkflow','createBrowserRecords','windowIssue','inStudyYear','inStudyDate','abortable','enableSiteCache',apiCode)(
    window,{baseURI:'https://fixture.test/jinsha2026/'},{origin:'https://fixture.test'},io.readFile,forecastUsable,snapshotLiveStatus,
    async(_input,context)=>({mode:'local',answer:JSON.stringify(await context.readStatus()),evidence:[]}),
    ()=>({snapshot:async()=>({overrides:()=>({})})}),()=>({fieldData:{},climateReviews:{}}),windowIssue,inStudyYear,inStudyDate,io.abortable,async()=>{}
  )
  const request=async(path,body)=>{const response=await window.fetch(path,body?{method:'POST',body:JSON.stringify(body)}:undefined);assert.equal(response.status,200);return response.json()}
  return {calls,request}
}
const originalNow=Date.now
try {
  const fixture=await publicFixture()
  for(const time of [start+12*hour,start+12*hour+1,start+72*hour]) {
    Date.now=()=>time
    const page=await fixture.request('/api/live/status')
    const agent=await fixture.request('/api/ecology/agent',{prompt:'后端当前运行状态如何？'})
    assert.deepEqual(JSON.parse(agent.answer),page,'Page and agent must evaluate the same current clock and summary')
  }
  assert.equal(fixture.calls.filter(path=>path==='api/live/forecast.json').length,0,'The home/status/agent path must not fetch forecast hours')
  await fixture.request('/api/live/forecast');await fixture.request('/api/live/forecast')
  assert.equal(fixture.calls.filter(path=>path==='api/live/forecast.json').length,1,'Forecast detail is fetched once and then reused from the real transport cache')
  const missing=await publicFixture(false)
  const unavailable=await missing.request('/api/live/status')
  assert.equal(unavailable.sources[0].state,'missing')
  assert.match(unavailable.sources[0].detail,/缺少预报批次摘要/)
  assert.equal(missing.calls.filter(path=>path==='api/live/forecast.json').length,0,'Missing summaries must not fall back to the full hourly file')
}finally {Date.now=originalNow}
console.log('Freshness checks passed: shared 12-hour and validity boundaries, failure retention, public page/agent agreement, small summaries, no home hourly fetch, one cached detail fetch and safe missing-summary fallback.')
