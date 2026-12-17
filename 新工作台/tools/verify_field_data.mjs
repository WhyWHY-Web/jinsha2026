import assert from 'node:assert/strict'
import {fieldWindow} from '../server/field-core.ts'
import {mkdtemp,rm,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {createFieldDataStore,fieldColumns,previewFieldCsv} from '../server/field-data.ts'

const header=fieldColumns.join(',')+'\n'
const date='2025-01-01T08:00:00+08:00'
const csv=header+['sensor','fixture-1','fixture',date,'100','28','','','','','precipitation','0','mm','fixture-source'].join(',')
const preview=previewFieldCsv(csv)
assert.equal(preview.records[0].value,0)
assert.equal(preview.records[0].quality,'manual_pending_review')
assert.equal(preview.records[0].observedAt,'2025-01-01T00:00:00.000Z')
assert.equal(previewFieldCsv(csv.replace(',0,mm,',',,mm,')).records[0].value,null)
assert.equal(previewFieldCsv(csv.replace(',0,mm,',',0,cm,')).errors.length,1)
assert.equal(previewFieldCsv(csv.replace(date,'2099-01-01T00:00:00Z')).errors.length,1)
for(const invalid of ['2014-12-31T10:00:00Z','2026-01-01T08:00:00+08:00','2015-01-01T01:00:00+08:00','2025-12-31T23:00:00-08:00','2025-02-29T08:00:00+08:00','2025-02-30T08:00:00+08:00','2025-04-31T08:00:00+08:00','2025-01-01T24:00:00Z']) {
 const rejected=previewFieldCsv(csv.replace(date,invalid))
 assert.equal(rejected.records.length,0,invalid+' must not roll into another date')
 assert.equal(rejected.errors[0].line,2)
 assert.match(rejected.errors[0].message,new RegExp(invalid.replace(/[+]/g,'\\+')))
}
for(const [valid,utc] of [['2024-02-29T08:00:00+08:00','2024-02-29T00:00:00.000Z'],['2025-01-01T00:30:00+14:00','2024-12-31T10:30:00.000Z'],['2025-01-01T23:30:00-12:00','2025-01-02T11:30:00.000Z']]) {
 assert.equal(previewFieldCsv(csv.replace(date,valid)).records[0].observedAt,utc)
}
const spaced=previewFieldCsv(header+'\n\n'+csv.split('\n')[1].replace(date,'2025-02-30T08:00:00+08:00'))
assert.equal(spaced.errors[0].line,4)
assert.match(spaced.errors[0].raw,/2025-02-30/)
const uav=header+['uav','flight-1','fixture-area',date,'','','99','26','100','27','ndvi','.6','1','fixture-flight'].join(',')
assert.deepEqual(previewFieldCsv(uav).records[0].bbox,[99,26,100,27])
assert.equal(previewFieldCsv(uav.replace(',99,26,100,27,',',,,,,' )).errors.length,1)
const scratch=await mkdtemp(join(tmpdir(),'jinsha-field-test-'))
try {
 const path=join(scratch,'imports.json'),store=createFieldDataStore(path)
 const initial=await store.preview(csv)
 const invalidCsv=csv+'\n'+csv.split('\n')[1].replace(date,'2025-02-30T08:00:00+08:00')
 const invalidPreview=await store.preview(invalidCsv)
 await assert.rejects(store.commit({csv:invalidCsv,previewHash:invalidPreview.previewHash,reason:'invalid date fixture'}),/有错误/)
 assert.equal((await store.list()).revision,0)
 await assert.rejects(store.commit({csv,previewHash:'tampered',reason:'test import'}),/预览/)
 await store.commit({csv,previewHash:initial.previewHash,reason:'test import'})
 assert.equal((await store.list()).imports[0].records[0].value,0)
 assert.equal((await store.preview(csv)).duplicates,1)
 assert.equal((await store.preview(csv.replace(',0,mm,',',1,mm,'))).errors.length,1)
 assert.equal((await createFieldDataStore(path).list()).revision,1)
 const legacy=join(scratch,'legacy.json')
 await rename(path,legacy)
 const userStore=createFieldDataStore(path,legacy)
 assert.deepEqual(await userStore.list(),await store.list())
 const flight=await userStore.preview(uav)
 await userStore.commit({csv:uav,previewHash:flight.previewHash,reason:'test flight'})
 assert.equal((await createFieldDataStore(path,legacy).list()).revision,2)
 assert.equal((await createFieldDataStore(legacy).list()).revision,1)
 console.log('Field import checks passed: units, timestamps, zero/missing, spatial support, bound previews, conflicts, deduplication, migration and restart.')
}finally {
 assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
 await rm(scratch,{recursive:true,force:true})
}
const historical={revision:2,imports:[
  {records:[{observedAt:'2014-12-31T23:30:00Z'},{observedAt:'2018-04-01T00:00:00Z'}]},
  {records:[{observedAt:'2026-01-01T00:00:00Z'}]}
]}
const visible=fieldWindow(historical)
assert.deepEqual(visible,{revision:2,imports:[{records:[{observedAt:'2018-04-01T00:00:00Z'}]}]})
assert.equal(historical.imports[0].records.length,2,'Filtering must not change the stored archive')
