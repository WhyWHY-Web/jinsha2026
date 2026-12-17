import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { summarizeStations,pairedChange,rankStationRisk,projectRow,projectMetrics,readMonitoringQuery,writeMonitoringQuery } from '../src/monitoring-data.ts'
import { forecastPeriod,compareForecastStations } from '../server/forecast-model.ts'

const a={id:'a',name:'A',zone:'上游',lon:100,lat:28,cover:{林地:.25}},b={...a,id:'b',name:'B'},c={...a,id:'c',name:'C',zone:'下游'}
const stations=[a,b,c]
const summary=summarizeStations(stations,{a:0,b:1,c:null,unrelated:99})
assert.equal(summary.mean,.5,'站点均值排除缺测及范围外条目，保留零值')
assert.equal(summary.valid.length,2)
assert.equal(summary.zones.find(row=>row.zone==='下游').mean,null)
assert.deepEqual(pairedChange(stations,{a:0,b:1,c:.9},{a:0,b:.8,c:null}),{count:2,delta:(1-.8)/2,increased:1,decreased:0},'两年变化只能使用共同有效站点')
assert.equal(pairedChange(stations,{a:NaN},{a:0}).delta,null)
const ranked=rankStationRisk(stations,{stations:[{id:'a',riskLevel:'低',metrics:{risk:0}},{id:'b',riskLevel:'高',metrics:{risk:61}},{id:'c',riskLevel:'低',metrics:{risk:NaN}}]})
assert.deepEqual(ranked.map(row=>[row.station.id,row.level]),[['b','高'],['a','低'],['c','无法评估']])
assert.deepEqual(rankStationRisk(stations,null),[],'No request result is not station missingness')
for(const metric of Object.keys(projectMetrics)) {
  const view=readMonitoringQuery('?monitorProjectMetric='+metric,[2025],['上游'])
  assert.equal(readMonitoringQuery(writeMonitoringQuery(view,new URL('https://example.org')).search,[2025],['上游']).projectMetric,metric)
  assert.equal(projectRow(a,{a:0},2025,'测试来源',metric).value,0)
  assert.equal(projectRow(a,{a:null},2025,'测试来源',metric).quality,'missing')
}
assert.equal(readMonitoringQuery('?monitorProjectMetric=invalid',[2025],[]).projectMetric,'ndvi')
assert.equal(projectRow(a,{a:25},2025,'台账','forest').time,'固定背景')
assert.equal(projectRow(a,{a:25},2025,undefined,'precipitation').source,'资料读取中')

const now=Date.parse('2026-11-28T15:00:00Z')
const hour=(time,precipitation,et0,temperature=10)=>({time,precipitation,et0,temperature,vpd:1})
const grid={id:'a',name:'A',hours:[hour('2026-11-28T15:00:00Z',50,1),hour('2026-11-28T16:00:00Z',10,1,15),hour('2026-11-28T17:00:00Z',2,1),hour('2026-11-29T16:00:00Z',1,1)]}
const period=forecastPeriod(grid,'',now)
assert.equal(period.hours,3,'已结束的小时不能进入未来汇总')
assert.equal(period.precipitation,13)
assert.equal(period.balance,10)
assert.equal(forecastPeriod(grid,'2026-11-28',now).precipitation,10,'北京时间零点记录属于前一天 23:00–00:00 累计')
assert.equal(forecastPeriod(grid,'2026-11-28',now).et0,1)
assert.equal(forecastPeriod(grid,'2026-11-29',now).maxTemperature,15,'零点瞬时温度属于次日')
for(const cutoff of ['2026-11-28T16:00:00Z','2026-11-28T16:30:00Z']) {
  const remaining=forecastPeriod(grid,'',Date.parse(cutoff))
  assert.equal(remaining.hours,2,'北京时间 00:00 起停止统计前一天小时')
  assert.equal(remaining.precipitation,3,'已过零点前小时不计入剩余降水')
  assert.equal(remaining.maxTemperature,cutoff.includes('16:30')?10:15,'刚好到达的瞬时样本可使用，经过后移出')
}
assert.equal(forecastPeriod(grid,'2026-11-29',now).hours,2,'日期按北京时间分组')
assert.equal(forecastPeriod(grid,'2099-01-01',now).balance,null,'无有效小时不能伪装成零差值')
const missing={...grid,id:'missing',hours:grid.hours.map((row,index)=>index===1?{...row,et0:null}:row)}
assert.equal(forecastPeriod(missing,'',now).balance,null,'任一有效小时缺测时，不输出完整累计差值')
assert.equal(forecastPeriod(missing,'',now).et0Count,2)
const short={...grid,id:'short',hours:[hour('2026-11-28T17:00:00Z',0,4)]}
const comparison=compareForecastStations([grid,short,missing],'',now)
assert.ok(comparison.every(row=>row.hours===1),'格点对比使用共同小时，不能按各站不同长度的时段排名')
assert.equal(comparison[0].station.id,'short')
assert.equal(compareForecastStations([grid,{...grid,id:'empty',hours:[]}],'',now)[0].balance,null)

// Run the public snapshot route itself, with small source fixtures instead of copying its logic.
const source=await readFile(new URL('../public-export/public-api.js',import.meta.url),'utf8')
const start=source.indexOf("  if (key==='monitoring/annual')"),end=source.indexOf("  if (key==='layers/ndvi')",start)
assert.ok(start>0 && end>start)
const route=new (Object.getPrototypeOf(async function(){}).constructor)('key','params','dashboard','read','assessWithRevisions','sourceData','json','error','workflow',source.slice(start,end))
const staticLayer=async query=>route('monitoring/annual',new URLSearchParams(query),async()=>({stations}),async()=>Object.fromEntries(stations.flatMap(station=>['ndvi','temperature','precipitation','evapotranspiration'].map(metric=>[station.id+'|'+metric,{values:[{year:2025,value:metric==='ndvi'?0:100}]}]))),async()=>({stations:[{id:'a',metrics:{eei:150,risk:60,carbon:20,water:800,habitat:.8}}]}),'source',body=>({status:200,body}),(error,status)=>({status,error}),{snapshot:async()=>({overrides:()=>({}),stationSeries:(id,metric)=>new Map(id==='a'&&metric==='precipitation'?[[2025,345]]:[])})})
assert.equal((await staticLayer('year=2025&metric=ndvi')).body.values.a,0)
assert.equal((await staticLayer('year=2025&metric=forest')).body.values.a,25)
assert.equal((await staticLayer('year=2025&metric=precipitation')).body.values.a,345)
assert.equal((await staticLayer('year=2025&metric=eei')).body.values.a,150,'EEI 不封顶到 100')
assert.equal((await staticLayer('year=2025&metric=eei')).body.values.b,null)
assert.equal((await staticLayer('year=2025&metric=bad')).status,400)
assert.equal((await staticLayer('year=NaN&metric=ndvi')).status,400)
console.log('Verified dashboard paired samples, risk ordering/missing grades, 10 metric URL states, forecast sums/common hours and public snapshot annual layers.')
