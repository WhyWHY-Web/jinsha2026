import assert from 'node:assert/strict'
import {mkdtemp,rm,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {createFieldDataStore,fieldColumns,previewFieldCsv} from '../server/field-data.ts'

const header=fieldColumns.join(',')+'\n'
const date='2026-01-01T08:00:00+08:00'
const csv=header+['sensor','fixture-1','fixture',date,'100','28','','','','','precipitation','0','mm','fixture-source'].join(',')
const preview=previewFieldCsv(csv)
assert.equal(preview.records[0].value,0)
assert.equal(preview.records[0].quality,'manual_pending_review')
assert.equal(preview.records[0].observedAt,'2026-01-01T00:00:00.000Z')
assert.equal(previewFieldCsv(csv.replace(',0,mm,',',,mm,')).records[0].value,null)
assert.equal(previewFieldCsv(csv.replace(',0,mm,',',0,cm,')).errors.length,1)
assert.equal(previewFieldCsv(csv.replace(date,'2099-01-01T00:00:00Z')).errors.length,1)
const uav=header+['uav','flight-1','fixture-area',date,'','','99','26','100','27','ndvi','.6','1','fixture-flight'].join(',')
assert.deepEqual(previewFieldCsv(uav).records[0].bbox,[99,26,100,27])
assert.equal(previewFieldCsv(uav.replace(',99,26,100,27,',',,,,,' )).errors.length,1)
const scratch=await mkdtemp(join(tmpdir(),'jinsha-field-test-'))
try {
 const path=join(scratch,'imports.json'),store=createFieldDataStore(path)
 const initial=await store.preview(csv)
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
