import assert from 'node:assert/strict'
import { cutElevation,mercator,modelBoundary,MODEL_FLOOR,tilePolygons } from '../src/basin-model.ts'
import { modelTile } from '../server/model-terrain.ts'
import { readViewQuery,writeViewQuery } from '../src/view-query.ts'
import { readMonitoringQuery,writeMonitoringQuery } from '../src/monitoring-data.ts'

assert.deepEqual(mercator(0,0),[.5,.5])
assert.ok(mercator(100,35)[1]<mercator(100,25)[1],'北侧像元必须位于上方')
const ring=[[97,26],[100,26],[100,30],[97,30],[97,26]],hole=[[98,27],[99,27],[99,28],[98,28],[98,27]]
const shape=modelBoundary({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'MultiPolygon',coordinates:[[ring,hole]]}}]})
assert.deepEqual(shape.bounds,[97,26,100,30])
assert.equal(shape.polygons[0].rings.length,2,'保留原始边界孔洞')
const [x,y]=mercator(98,27).map(value=>Math.floor(value*128))
assert.equal(tilePolygons(shape.polygons,7,x,y).length,1)
assert.equal(tilePolygons(shape.polygons,7,0,0).length,0)
assert.throws(()=>modelBoundary({features:[]}),/真实流域边界/)
const original=new Uint8ClampedArray([140,15,128,255,139,0,0,255,145,200,13,255])
const clipped=original.slice()
cutElevation(clipped,new Uint8ClampedArray([0,0,0,255,0,0,0,0,0,0,0,200]))
assert.deepEqual(clipped.slice(0,4),original.slice(0,4),'流域内高程每一位必须保持原值')
assert.deepEqual(clipped.slice(8),original.slice(8),'边界内样本不做高度混合')
assert.equal(clipped[4]*256+clipped[5]+clipped[6]/256-32768,MODEL_FLOOR,'仅流域外变成展示底座')
assert.deepEqual(modelTile(`/api/model-terrain/7/${x}/${y}.png`),{z:7,x,y})
for(const path of ['/api/model-terrain/15/1/1.png','/api/model-terrain/7/128/1.png','/api/model-terrain/7/0/0.png','/api/model-terrain/7/99/../1.png'])assert.equal(modelTile(path),null,'代理只允许流域内有效瓦片')
for(const query of ['', '?online=0', '?online=true', '?online=2']) {
  assert.equal(readViewQuery(query).online,false,'第三方图层需要明确开启')
}
assert.equal(readViewQuery('?online=1').online,true)
for(const model of [true,false]) {
  for(const flat of [true,false]) {
    for(const online of [true,false]) {
      const view={...readViewQuery(''),model,flat,online}
      const roundTrip=readViewQuery(writeViewQuery(view,new URL('https://example.org')).search)
      assert.deepEqual({model:roundTrip.model,flat:roundTrip.flat,online:roundTrip.online},{model,flat,online})
    }
  }
}
const monitoring=readMonitoringQuery('',[2025],[])
assert.equal(monitoring.online,false)
assert.equal(readMonitoringQuery('?monitorOnline=1',[2025],[]).online,true)
const monitoringLink=writeMonitoringQuery({...monitoring,online:true},new URL('https://example.org'))
assert.equal(readMonitoringQuery(monitoringLink.search,[2025],[]).online,true)
console.log('Verified basin extent/holes, tile selection, exact in-basin DEM preservation, bounded terrain proxy, explicit online tiles and 2D/3D URL round-trips.')
