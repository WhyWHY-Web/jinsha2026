import assert from 'node:assert/strict'
import { cutElevation,mercator,modelBoundary,modelFitPoints,MODEL_DETAIL_ZOOM,MODEL_FLOOR,tilePolygons,terrainZoomLevel } from '../src/basin-model.ts'
import { modelTile } from '../server/model-terrain.ts'
import { readViewQuery,writeViewQuery } from '../src/view-query.ts'
import { createTileCache } from '../src/basin-tile-cache.ts'

assert.deepEqual(mercator(0,0),[.5,.5])
assert.ok(mercator(100,35)[1]<mercator(100,25)[1],'北侧像元必须位于上方')
const ring=[[97,26],[100,26],[100,30],[97,30],[97,26]],hole=[[98,27],[99,27],[99,28],[98,28],[98,27]]
const shape=modelBoundary({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'MultiPolygon',coordinates:[[ring,hole]]}}]})
assert.deepEqual(shape.bounds,[97,26,100,30])
assert.equal(shape.polygons[0].rings.length,2,'保留原始边界孔洞')
assert.equal(MODEL_DETAIL_ZOOM,8,'全流域视角不请求在线细节')
assert.deepEqual([6.9,7,7.99,8,11.99,12,15].map(terrainZoomLevel),[0,7,7,8,8,12,12],'缩放仅跨图层阈值时触发 React 更新')
assert.equal(new Set(Array.from({length:601},(_,index)=>terrainZoomLevel(6+index/100))).size,4,'连续六百帧相机缩放只有四个显示阶段')
const denseShape=modelBoundary({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[[
  ...Array.from({length:1000},(_,i)=>[97+3*i/1000,26]),[100,26],[100,30],[97,30],[97,26]
]]}}]})
const fit=modelFitPoints(denseShape.polygons)
assert.equal(fit.length,4,'相机只投影凸包，密集边界不逐点重复投影')
assert.ok(fit.every(([lon,lat])=>[97,100].includes(lon) && Math.min(Math.abs(lat-26),Math.abs(lat-30))<1e-10))
assert.equal(denseShape.polygons[0].rings[0].length,1004,'相机优化不简化实际裁剪边界')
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
assert.equal(readViewQuery('').online,true,'在线增强默认开启')
assert.equal(readViewQuery('?online=0').online,false)
assert.equal(readViewQuery('',false).online,false,'保留手动关闭的浏览器偏好')
assert.equal(readViewQuery('?online=1',false).online,true,'分享链接可明确开启在线增强')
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
const readTile=createTileCache(2)
const first=new AbortController(),second=new AbortController()
let rendered=0,workSignal,finish
const delayed=signal=>{
  rendered++
  workSignal=signal
  return new Promise(resolve=>{finish=resolve})
}
const one=readTile('shared',first.signal,delayed)
const two=readTile('shared',second.signal,delayed)
await Promise.resolve()
assert.equal(rendered,1,'高程和晕渲同时请求同一瓦片只渲染一次')
first.abort()
await assert.rejects(one,{name:'AbortError'})
assert.equal(workSignal.aborted,false,'另一张图层仍在等待同一瓦片')
finish(new Blob(['a']))
assert.equal(await (await two).text(),'a')
assert.equal(await (await readTile('shared',second.signal,delayed)).text(),'a')
assert.equal(rendered,1,'重复导航复用已完成的瓦片')

const encode=async()=>new Blob(['b'])
await readTile('other',second.signal,encode)
await readTile('shared',second.signal,delayed)
await readTile('new',second.signal,encode)
assert.equal(await (await readTile('shared',second.signal,delayed)).text(),'a','保留最近访问的瓦片')
assert.equal(await (await readTile('other',second.signal,async()=>new Blob(['c']))).text(),'c','达到字节上限时淘汰旧瓦片')

const cancelled=new AbortController()
const abandoned=readTile('abandoned',cancelled.signal,delayed)
await Promise.resolve()
cancelled.abort()
await assert.rejects(abandoned,{name:'AbortError'})
assert.equal(workSignal.aborted,true,'最后一个等待者取消时停止底层请求')
finish(new Blob(['x']))
assert.equal(await (await readTile('abandoned',second.signal,encode)).text(),'b','取消结果不会写入缓存')
await assert.rejects(readTile('failed',second.signal,async()=>{throw new Error('offline')}),/offline/)
assert.equal(await (await readTile('failed',second.signal,encode)).text(),'b','下载失败后允许重试')
console.log('Verified basin geometry and DEM samples, map URLs, shared tile deduplication, cancellation and bounded cache eviction.')
