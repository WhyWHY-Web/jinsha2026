import assert from 'node:assert/strict'
import { spawn,spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWebAccess } from '../新工作台/server/web-access.ts'

const binary=process.argv[2]
if(!binary)throw new Error('Usage: node deploy/verify_proxy.mjs /path/to/caddy')
const hash=spawnSync(binary,['hash-password','--plaintext','temporary-regression-only'],{encoding:'utf8',windowsHide:true})
if(hash.status!==0)throw new Error('Caddy hash-password failed')
const scratch=await mkdtemp(join(tmpdir(),'jinsha-proxy-test-'))
const secret='a'.repeat(64)
const portProbe=createServer().listen(0,'127.0.0.1')
await once(portProbe,'listening')
const port=portProbe.address().port
await new Promise(resolve=>portProbe.close(resolve))
const origin='https://localhost:'+port
const guard=createWebAccess({JINSHA_WEB_ORIGIN:origin,JINSHA_WEB_PROXY_SECRET:secret},8732)
const backend=createServer((req,res)=>{
  const rejected=guard.reject(req)
  res.writeHead(rejected?403:200,{'content-type':'application/json'})
  res.end(JSON.stringify({error:rejected,authorizationForwarded:Boolean(req.headers.authorization)}))
}).listen(0,'127.0.0.1')
await once(backend,'listening')
const production=await readFile(new URL('./Caddyfile',import.meta.url),'utf8')
const storage=join(scratch,'storage').replaceAll('\\','/')
const config=`{\n debug\n admin off\n auto_https disable_redirects\n skip_install_trust\n storage file_system {\n root "${storage}"\n }\n}\n`+production.replace('{$JINSHA_WEB_ORIGIN} {','{$JINSHA_WEB_ORIGIN} {\n tls internal').replace('workbench:8732','127.0.0.1:'+backend.address().port)
const file=join(scratch,'Caddyfile')
await writeFile(file,config)
const proxy=spawn(binary,['run','--config',file,'--adapter','caddyfile'],{windowsHide:true,env:{...process.env,
  APPDATA:join(scratch,'config'),XDG_CONFIG_HOME:join(scratch,'config'),XDG_DATA_HOME:join(scratch,'data'),
  JINSHA_WEB_ORIGIN:origin,JINSHA_WEB_PROXY_SECRET:secret,JINSHA_BASIC_USER:'regression',JINSHA_BASIC_PASSWORD_HASH:hash.stdout.trim()},stdio:['ignore','pipe','pipe']})
let output=''
proxy.stdout.on('data',value=>{output+=value})
proxy.stderr.on('data',value=>{output+=value})
const auth='Basic '+Buffer.from('regression:temporary-regression-only').toString('base64')
const call=(headers={},method='GET')=>new Promise((resolve,reject)=>{
  // The test uses a temporary internal CA without installing it in the OS trust store.
  const req=request(origin,{method,rejectUnauthorized:false,headers},res=>{
    let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk});res.on('end',()=>resolve({status:res.statusCode,body}))
  })
  req.on('error',reject);req.end()
})
try {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Caddy startup timed out: '+output)),20000)
    const ready=()=>{if(output.includes('certificate obtained successfully')){clearTimeout(timer);resolve()}}
    proxy.stderr.on('data',ready);proxy.stdout.on('data',ready)
    proxy.once('exit',code=>{clearTimeout(timer);reject(new Error('Caddy exited '+code+': '+output))});ready()
  })
  let first
  for(let attempt=0;attempt<20;attempt++) {
    try {first=await call();break}catch(error){if(error.code!=='EPROTO' || attempt===19)throw error;await new Promise(resolve=>setTimeout(resolve,100))}
  }
  assert.equal(first.status,401)
  assert.equal((await call({authorization:'Basic '+Buffer.from('regression:wrong').toString('base64')})).status,401)
  const accepted=await call({authorization:auth,'x-jinsha-proxy-token':'forged'})
  assert.equal(accepted.status,200)
  assert.equal(JSON.parse(accepted.body).authorizationForwarded,false)
  assert.equal((await call({authorization:auth,origin},'POST')).status,200)
  assert.equal((await call({authorization:auth,origin:'https://evil.example'},'POST')).status,403)
  assert.equal((await call({authorization:auth},'POST')).status,403)
  console.log('Caddy proxy checks passed: TLS, login required, wrong password rejected, trusted headers, same-origin writes, credentials stripped')
}catch(error){console.error(output);throw error
}finally {
  if(proxy.exitCode===null && proxy.signalCode===null){const exited=once(proxy,'exit');proxy.kill();await exited}
  await new Promise(resolve=>backend.close(resolve))
  await rm(scratch,{recursive:true,force:true})
}
