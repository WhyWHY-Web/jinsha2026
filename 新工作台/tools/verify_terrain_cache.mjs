import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { createTerrainReader } from '../server/model-terrain.ts'

const scratch=await mkdtemp(join(tmpdir(),'jinsha-terrain-cache-'))
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const signal=new AbortController().signal,tile={z:12,x:3185,y:1728}
try {
  let calls=0
  const download=async()=>{calls++;return new Response(png)}
  const read=createTerrainReader(scratch,download)
  const [one,two]=await Promise.all([read(tile,signal),read(tile,signal)])
  assert.equal(calls,1,'Concurrent callers share one upstream request')
  assert.deepEqual(Buffer.from(await one.arrayBuffer()),png)
  assert.equal(two.size,png.length)
  await read(tile,signal);assert.equal(calls,1,'Warm memory never re-fetches')
  await createTerrainReader(scratch,download)(tile,signal);assert.equal(calls,1,'A new process reader reuses the versioned disk cache')
  const path=join(scratch,'mapzen-terrarium-v1','12-3185-1728.png')
  await writeFile(path,'corrupt')
  await createTerrainReader(scratch,download)(tile,signal);assert.equal(calls,2,'Invalid persisted content is replaced')
  let upstreamSignal
  const started=Promise.withResolvers()
  const slow=createTerrainReader(scratch,async(_url,init)=>{
    upstreamSignal=init.signal;started.resolve()
    return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}))
  })
  const a=new AbortController(),b=new AbortController(),other={...tile,x:3186}
  const first=slow(other,a.signal),second=slow(other,b.signal)
  await started.promise
  a.abort();await assert.rejects(first,{name:'AbortError'});assert.equal(upstreamSignal.aborted,false)
  b.abort();await assert.rejects(second,{name:'AbortError'});assert.equal(upstreamSignal.aborted,true,'The final disconnect cancels upstream work')
  const invalid=createTerrainReader(scratch,async()=>new Response('not-png'))
  await assert.rejects(invalid(other,signal),/格式无效/)
  const manifest=JSON.parse(await readFile(new URL('../public/nearby/v1/manifest.json',import.meta.url),'utf8'))
  assert.deepEqual(manifest.packages.map(row=>row.id).sort(),['gangtuo','shigu','xiluodu'])
  for(const item of manifest.packages) {
    for(const kind of ['imagery','elevation']) {
      const asset=item[kind],bytes=await readFile(new URL('../public/nearby/v1/'+asset.file,import.meta.url))
      assert.equal(bytes.length,asset.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256)
      assert.ok(item.center[0]>=asset.bounds[0] && item.center[0]<=asset.bounds[2] && item.center[1]>=asset.bounds[1] && item.center[1]<=asset.bounds[3])
      if(kind==='imagery')assert.ok(asset.bytes<=256*1024,'Each first-view imagery package stays within 256 KiB')
      else {assert.equal(bytes.readUInt32BE(16),asset.count*256);assert.equal(bytes.readUInt32BE(20),asset.count*256)}
    }
  }
  console.log('Verified terrain request deduplication, final-reader cancellation, memory/disk reuse, invalid-content recovery and all three first-view package hashes and coverage.')
} finally {await rm(scratch,{recursive:true,force:true})}
