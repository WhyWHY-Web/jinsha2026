import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp,rm } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWebAccess } from '../server/web-access.ts'

const publicOrigin='https://jinsha.example.org',secret='a'.repeat(64)
const online={JINSHA_WEB_ORIGIN:publicOrigin,JINSHA_WEB_PROXY_SECRET:secret}
const headers={host:'jinsha.example.org','x-forwarded-proto':'https','x-jinsha-proxy-token':secret}
const local=createWebAccess({},8732)
assert.equal(local.host,'127.0.0.1')
assert.equal(local.reject({headers:{host:'127.0.0.1:8732'},method:'GET'}),null)
assert.equal(local.reject({headers:{host:'localhost:8732',origin:'http://127.0.0.1:5173'},method:'POST'}),null)
assert.ok(local.reject({headers:{host:'evil.example'},method:'GET'}))
assert.ok(local.reject({headers:{host:'localhost:8732',origin:publicOrigin},method:'POST'}))
for(const origin of ['http://jinsha.example.org',publicOrigin+'/',publicOrigin+'/path',publicOrigin+'?query',publicOrigin+'#hash','https://name:pass@jinsha.example.org'])assert.throws(()=>createWebAccess({...online,JINSHA_WEB_ORIGIN:origin},8732))
assert.throws(()=>createWebAccess({JINSHA_WEB_PROXY_SECRET:secret},8732))
assert.throws(()=>createWebAccess({JINSHA_WEB_ORIGIN:publicOrigin},8732))
assert.throws(()=>createWebAccess({...online,JINSHA_WEB_PROXY_SECRET:'short'},8732))
const web=createWebAccess(online,8732)
assert.equal(web.host,'0.0.0.0')
assert.equal(web.reject({headers,method:'GET'}),null)
assert.equal(web.reject({headers:{...headers,origin:publicOrigin},method:'POST'}),null)
for(const changed of [{host:'evil.example'},{'x-forwarded-proto':'http'},{'x-jinsha-proxy-token':undefined},{'x-jinsha-proxy-token':'b'.repeat(64)},{'x-jinsha-proxy-token':'é'.repeat(64)},{origin:'https://evil.example'}])assert.ok(web.reject({headers:{...headers,...changed},method:'GET'}))
assert.ok(web.reject({headers,method:'POST'}))

const root=fileURLToPath(new URL('../',import.meta.url))
const scratch=await mkdtemp(join(tmpdir(),'jinsha-web-access-'))
const probe=createServer().listen(0,'127.0.0.1')
await once(probe,'listening')
const {port}=probe.address()
await new Promise(resolve=>probe.close(resolve))
const child=spawn(process.execPath,['server/index.ts'],{cwd:root,windowsHide:true,
  env:{...process.env,...online,JINSHA_WORKBENCH_PORT:String(port),JINSHA_WORKBENCH_STATE:join(scratch,'state.sqlite'),JINSHA_WORKBENCH_RUNTIME:join(scratch,'live'),JINSHA_LIVE_UPDATES:'off',JINSHA_AGENT_MODEL:'off'},stdio:['ignore','pipe','pipe']})
let output=''
child.stdout.on('data',value=>{output+=value})
child.stderr.on('data',value=>{output+=value})
const call=(path,body,extra={})=>new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port,path,method:body===undefined?'GET':'POST',headers:{...headers,...(body===undefined?{}:{origin:publicOrigin,'content-type':'application/json'}),...extra}},res=>{
    let text='';res.setEncoding('utf8');res.on('data',chunk=>{text+=chunk});res.on('end',()=>{try{resolve({status:res.statusCode,data:JSON.parse(text)})}catch(error){reject(error)}})
  })
  req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body))
})
try {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Online service startup timed out: '+output)),15000)
    const finish=()=>{if(output.includes('http://0.0.0.0:'+port)){clearTimeout(timer);resolve()}}
    child.stdout.on('data',finish)
    child.once('exit',code=>{clearTimeout(timer);reject(new Error('Online service exited '+code+': '+output))})
    finish()
  })
  assert.equal((await call('/api/health')).status,200)
  assert.equal((await call('/api/health',undefined,{'x-jinsha-proxy-token':''})).status,403)
  assert.equal((await call('/api/health',undefined,{host:'localhost:'+port})).status,403)
  const correction={stationIds:['gangtuo'],field:'temperature',year:2025,value:9.75,source:'web-access regression fixture',reason:'Temporary isolated regression; not a real data correction'}
  assert.equal((await call('/api/ecology/amendments/preview',correction,{origin:'https://evil.example'})).status,403)
  assert.equal((await call('/api/ecology/amendments/preview',correction,{origin:''})).status,403)
  const preview=await call('/api/ecology/amendments/preview',correction)
  assert.equal(preview.status,200)
  assert.equal((await call('/api/ecology/amendments',{...correction,revision:preview.data.revision})).status,201)
  assert.equal((await call('/api/ecology/assess?scope=station:gangtuo&year=2025')).data.stations[0].inputs.climate.temp.adopted,9.75)
  assert.equal((await call('/api/ecology/amendments',{...correction,revision:preview.data.revision})).status,409)
  console.log('Web access checks passed: local defaults, explicit HTTPS proxy, rejected bypass/foreign origins, isolated real amendment and conflict')
}finally {
  if(child.exitCode===null && child.signalCode===null){const exited=once(child,'exit');child.kill();await exited}
  await rm(scratch,{recursive:true,force:true})
}
