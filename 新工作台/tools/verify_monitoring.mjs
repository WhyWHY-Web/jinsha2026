import assert from 'node:assert/strict'
import { observationRow, projectRow, readMonitoringQuery, writeMonitoringQuery } from '../src/monitoring-data.ts'

const now=Date.parse('2026-11-28T12:00:00Z')
const station={id:'TEST',name:'测试气象站',lon:100,lat:28,elevation:1000,retrievedAt:'2026-11-28T10:00:00Z',observedAt:'2026-11-28',sha256:'test',qualityRejected:0,
  latest:{TAVG:{date:'2026-11-20',value:12,unit:'°C'},PRCP:{date:'2026-11-28',value:0,unit:'mm'}},recent:[]}
assert.equal(observationRow(station,'TAVG',now).quality,'delayed','不能用站内另一变量的新日期代替所选变量时效')
assert.equal(observationRow(station,'PRCP',now).value,0,'零降水是有效观测')
assert.equal(observationRow(station,'PRCP',now).quality,'fresh')
assert.equal(observationRow(station,'PRCP',Date.parse('2026-11-28T00:00:00Z')+72*3_600_000).quality,'delayed')
assert.equal(observationRow(station,'TMIN',now).quality,'missing')
const failed=observationRow({...station,error:'源连接失败'},'TAVG',now)
assert.equal(failed.quality,'failed')
assert.equal(failed.value,12,'采集失败时保留最后有效值并明确状态')
assert.equal(failed.id,'noaa:TEST','独立气象站不能与项目站共享身份')
const project={id:'project',name:'项目点',lon:100,lat:28,elevation:1000,type:'研究点',zone:'测试',temp:null,precip:null,cover:null}
assert.equal(projectRow(project,{},2025).value,null,'NDVI 缺测不补零')
assert.equal(projectRow(project,{project:0},2025).quality,'archive')
assert.equal(projectRow(project,{project:0},2025).time,'2025 年')
assert.equal(readMonitoringQuery('',[2025],[]).tab,'map')
for(const tab of ['map','trend','comparison','coverage','table']){
  const state=readMonitoringQuery('?monitorTab='+tab,[2025],[])
  assert.equal(state.tab,tab)
  assert.equal(readMonitoringQuery(writeMonitoringQuery(state,new URL('https://example.org/')).search,[2025],[]).tab,tab)
}
const view=readMonitoringQuery('?monitorNetwork=noaa&monitorElement=PRCP&monitorYear=2020&monitorTab=table&monitorBbox=98,26,103,31&monitorStation=noaa:TEST',[2020,2025],['测试'])
assert.deepEqual(readMonitoringQuery(writeMonitoringQuery(view,new URL('https://example.org/?scene=overview')).search,[2020,2025],['测试']),view)
assert.equal(readMonitoringQuery('?monitorBbox=999,0,1000,3&monitorYear=NaN&monitorZone=unknown',[2020,2025],['测试']).bbox,'')
assert.equal(readMonitoringQuery('?year=2020',[2020,2025],[]).year,2020)
assert.equal(readMonitoringQuery('?station=old&monitorStation=',[2025],[]).station,null,'清除选择后不能从旧评估站点恢复')
const modelView=readMonitoringQuery('?monitorModel=1&monitorLon=98.58051&monitorLat=31.20372&monitorZoom=15.52',[2025],[])
assert.equal(modelView.model,true)
assert.equal(modelView.zoom,'15.52')
assert.deepEqual(readMonitoringQuery(writeMonitoringQuery(modelView,new URL('https://example.org/')).search,[2025],[]),modelView)
assert.equal(readMonitoringQuery('?monitorLon=98.58&monitorLat=31.20&monitorZoom=100',[2025],[]).zoom,'')
console.log('Monitoring checks passed: variable freshness, zero/missing values, retained failure data, network identity and annual evidence.')
