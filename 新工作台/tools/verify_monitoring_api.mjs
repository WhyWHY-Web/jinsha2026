import assert from 'node:assert/strict'
import { projectMetrics } from '../src/monitoring-data.ts'
const origin=process.env.JINSHA_TEST_ORIGIN || 'http://127.0.0.1:8732'
async function read(path) {const response=await fetch(origin+path);assert.equal(response.status,200,path);return response.json()}
const [dashboard,report]=await Promise.all([read('/api/dashboard'),read('/api/ecology/assess?scope=basin&year=2025&scenario=baseline')])
for(const metric of Object.keys(projectMetrics)) {
  const layer=await read('/api/monitoring/annual?year=2025&metric='+metric)
  assert.equal(layer.metric,metric)
  assert.equal(Object.keys(layer.values).length,dashboard.stations.length)
  assert.ok(Object.values(layer.values).every(value=>value===null || Number.isFinite(value)))
  if(['eei','carbon','water','habitat','risk'].includes(metric))for(const station of report.stations)assert.equal(layer.values[station.id],station.metrics[metric])
  else if(metric==='forest')for(const station of dashboard.stations){const raw=station.cover?.林地;assert.equal(layer.values[station.id],typeof raw==='number'?raw<=1?raw*100:raw:null)}
  else {
    const series=await read('/api/series?station='+dashboard.stations[0].id+'&metric='+metric)
    assert.equal(layer.values[dashboard.stations[0].id],series.values.find(row=>row.year===2025)?.value ?? null)
  }
}
for(const query of ['year=NaN&metric=ndvi','year=2025&metric=unknown','year=1800&metric=eei'])assert.equal((await fetch(origin+'/api/monitoring/annual?'+query)).status,query==='year=2025&metric=unknown'?400:422)
console.log('Live API checks passed: all 10 annual layers match series, confirmed model values and cover data; invalid input rejected.')
