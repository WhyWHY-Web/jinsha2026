// "site" is generated with a digest for every permitted public resource.
const scope=self.registration.scope
const prefix='jinsha-ui:'+scope+':'
const name=prefix+site.version
const pending=new Map()
let warming

async function load(path,background){
  const url=new URL(path,scope).href
  const cache=await caches.open(name).catch(()=>null)
  const hit=await cache?.match(url,{ignoreVary:true}).catch(()=>null)
  if(hit)return hit
  // The browser verifies the bytes against this release before caching. The
  // ordinary HTTP cache may have an older snapshot under the same file name.
  const options={credentials:'omit',integrity:site.hashes[path],redirect:'error',
    priority:background?'low':'auto',signal:AbortSignal.timeout(30000)}
  const response=await fetch(url,{...options,cache:'force-cache'}).catch(error=>{
    if(error.name!=='TypeError')throw error
    return fetch(url,{...options,cache:'reload'})
  })
  if(!response.ok)throw Error('Public resource unavailable: '+path)
  await cache?.put(url,response.clone()).catch(()=>{})
  return response
}
function file(path,background=false){
  if(!pending.has(path)){
    const result=load(path,background).finally(()=>pending.delete(path))
    pending.set(path,result)
  }
  return pending.get(path).then(r=>r.clone())
}

self.addEventListener('install',event=>{
  event.waitUntil(Promise.all(['index.html',site.boot].map(path=>file(path))))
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
  event.respondWith(file(path).catch(()=>request.mode==='navigate'?fetch(request):
    new Response('请检查网络，或刷新页面以更新工作台',{status:503})))
})

async function warm(withMap){
  const missing=new Set(site.warm)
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
  if(event.data==='jinsha-update')event.waitUntil(self.skipWaiting())
  if(event.data?.type==='jinsha-viewed'){
    const path=event.data.path
    if(typeof path==='string'&&Object.hasOwn(site.hashes,path)&&
      (path.startsWith('snapshot/recovery/')||path.startsWith('snapshot/derived/ecology/years/'))){
      event.waitUntil(file(path,true).catch(()=>{}))
    }
  }
  if(event.data==='jinsha-warm'||event.data==='jinsha-warm-map'){
    warming??=warm(event.data==='jinsha-warm-map').finally(()=>{warming=undefined})
    event.waitUntil(warming)
  }
})
