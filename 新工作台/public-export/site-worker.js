// "site" is generated with a digest for every permitted public resource.
const scope=self.registration.scope
const prefix='jinsha-ui:'+scope+':'
const name=prefix+site.version
const pending=new Map()
const revalidating=new Map()
let warming,preparingMap=false
const stamp=new URL('evidence-ready',scope).href
let failure=''
async function status(){
  const {raw,required,results,runId}=site.evidence
  const cache=await caches.open(name)
  const stored=new Set((await cache.keys()).map(r=>r.url.slice(scope.length)))
  const missing=required.filter(path=>!stored.has(path))
  const ready=!missing.length
  let time=Number(await (await cache.match(stamp))?.text())||undefined
  if(!ready&&time){await cache.delete(stamp);time=undefined}
  if(ready&&!time){
    time=Date.now()
    await cache.put(stamp,new Response(String(time)))
  }
  return {type:'jinsha-status',runId,version:site.version,ready,summary:results.every(path=>stored.has(path)),
    count:raw.filter(path=>stored.has(path)).length,missing,time,error:ready?'':failure}
}
async function notifyStatus(){
  const result=await status().catch(()=>({type:'jinsha-status',missing:[],error:'缓存写入受限，请检查浏览器权限或可用空间。'}))
  for(const client of await self.clients.matchAll())client.postMessage(result)
}

function revalidate(path){
  if(revalidating.has(path)||navigator.onLine===false)return revalidating.get(path)??Promise.resolve()
  const url=new URL(path,scope).href
  const job=(async()=>{
    const cache=await caches.open(name).catch(()=>null)
    if(!cache)return
    const options={credentials:'omit',integrity:site.hashes[path],redirect:'error',
      priority:'low',cache:'no-cache',signal:AbortSignal.timeout(15000)}
    const response=await fetch(url,options).catch(()=>null)
    if(response?.ok)await cache.put(url,response).catch(()=>{})
  })().finally(()=>revalidating.delete(path))
  revalidating.set(path,job)
  return job
}

async function load(path,background,event){
  const url=new URL(path,scope).href
  const cache=await caches.open(name).catch(()=>null)
  const hit=await cache?.match(url,{ignoreVary:true}).catch(()=>null)
  if(hit){
    if(!background&&event)event.waitUntil(revalidate(path).catch(()=>{}))
    return hit
  }
  // The browser verifies the bytes against this release before caching. The
  // ordinary HTTP cache may have an older snapshot under the same file name.
  const options={credentials:'omit',integrity:site.hashes[path],redirect:'error',
    priority:background?'low':'auto',signal:AbortSignal.timeout(30000)}
  const response=await fetch(url,{...options,cache:'force-cache'}).catch(error=>{
    if(error.name!=='TypeError')throw error
    return fetch(url,{...options,cache:'reload'})
  })
  if(!response.ok)throw Error('Public resource unavailable: '+path)
  await cache?.put(url,response.clone()).catch(()=>{failure='缓存写入未完成，请检查可用空间后重试。'})
  return response
}
function file(path,background=false,event){
  if(!pending.has(path)){
    const result=load(path,background,event).finally(()=>pending.delete(path))
    pending.set(path,result)
  }
  return pending.get(path).then(r=>r.clone())
}

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    await Promise.all(['index.html',site.boot].map(path=>file(path).catch(()=>{})))
    // A waiting update may take over only after its own meeting is complete.
    if(self.registration.active){
      await warm(false)
      if(!(await status()).ready)throw Error('Incomplete evidence update')
    }
  })())
})
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const old=(await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==name)
    await Promise.all(old.map(k=>caches.delete(k)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch',event=>{
  const request=event.request
  if(request.method!=='GET'||!request.url.startsWith(scope)||request.cache==='no-store'||
    request.headers.has('Authorization')||request.headers.has('Range'))return
  const url=new URL(request.url)
  let path=url.pathname.slice(new URL(scope).pathname.length)
  if(request.mode==='navigate'){
    if(path!==''&&path!=='index.html')return
    path='index.html'
  }else if(url.search)return
  if(!Object.hasOwn(site.hashes,path))return
  // A navigation can recover by loading a new release. Never hand a previous
  // build data or modules from another release after a digest mismatch.
  event.respondWith((async()=>{
    if(request.mode==='navigate'){
      const cache=await caches.open(name).catch(()=>null)
      const cachedIndex=await cache?.match(new URL('index.html',scope).href,{ignoreVary:true}).catch(()=>null)
      if(cachedIndex){
        if(navigator.onLine!==false)event.waitUntil(revalidate('index.html').catch(()=>{}))
        return cachedIndex
      }
    }
    return file(path,false,event).catch(async()=>{
      if(request.mode==='navigate'){
        const cached=await caches.match(new URL('index.html',scope).href,{ignoreVary:true}).catch(()=>null)
        if(cached)return cached
        return fetch(request)
      }
      return new Response('请检查网络，或刷新页面以更新工作台',{status:503,headers:{'X-Jinsha-Missing':'1'}})
    })
  })())
})

async function warm(withMap){
  failure=''
  const missing=new Set([...site.evidence.required,...site.warm])
  if(withMap)for(const path of site.renderer)missing.add(path)
  for(const req of await (await caches.open(name)).keys())missing.delete(req.url.slice(scope.length))
  const queue=missing.values()
  async function next(){
    for(const path of queue)await file(path,true).catch(()=>{})
  }
  await Promise.all([next(),next(),next()])
}
self.addEventListener('message',event=>{
  if(!event.source?.url?.startsWith(scope))return
  if(event.data==='jinsha-status')event.waitUntil(notifyStatus())
  if(event.data==='jinsha-update')event.waitUntil(self.skipWaiting())
  if(event.data?.type==='jinsha-viewed'){
    const path=event.data.path
    if(typeof path==='string'&&Object.hasOwn(site.hashes,path)&&
      (path.startsWith('snapshot/recovery/')||path.startsWith('snapshot/derived/ecology/years/'))){
      event.waitUntil(file(path,true).catch(()=>{}))
    }
  }
  if(event.data==='jinsha-warm'||event.data==='jinsha-warm-map'){
    const withMap=event.data==='jinsha-warm-map'
    // A switch from 3G can arrive while core files are still in flight.
    if(!warming||withMap&&!preparingMap){
      preparingMap=withMap
      const job=Promise.resolve(warming).then(()=>warm(withMap)).then(notifyStatus,notifyStatus).finally(()=>{
        if(warming===job)warming=undefined
      })
      warming=job
    }
    event.waitUntil(warming)
  }
})
