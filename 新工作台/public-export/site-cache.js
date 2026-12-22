// Keep an active analysis intact when a new release becomes available.
export async function enableSiteCache(address) {
  if(!('serviceWorker' in navigator)||!window.isSecureContext)return
  const worker=navigator.serviceWorker
  const firstVisit=!worker.controller
  const registration=await worker.register(new URL('site-worker.js',address),{
    scope:address.href,updateViaCache:'none',
  }).catch(()=>worker.getRegistration(address.href))
  if(!registration)return
  const prompt=()=>{
    if(!worker.controller||!registration.waiting||document.querySelector('.site-update'))return
    const notice=document.createElement('aside')
    notice.className='site-update'
    notice.setAttribute('role','status')
    notice.innerHTML='<span>新版已就绪，请先保存当前工作</span><button>更新并刷新</button><button>稍后</button>'
    const [apply,later]=notice.querySelectorAll('button')
    apply.onclick=()=>{
      if(!registration.waiting){location.reload();return}
      worker.addEventListener('controllerchange',()=>location.reload(),{once:true})
      registration.waiting.postMessage('jinsha-update')
    }
    later.onclick=()=>notice.remove()
    document.body.append(notice)
  }
  function watch(){
    const installing=registration.installing
    installing?.addEventListener('statechange',()=>{
      if(installing.state==='installed')prompt()
    })
  }
  registration.addEventListener('updatefound',watch)
  watch()
  prompt()
  const connection=navigator.connection
  await worker.ready
  const canPrepare=()=>navigator.onLine!==false&&!connection?.saveData&&!/2g/.test(connection?.effectiveType)
  let requested=0
  const warm=()=>{
    if(!canPrepare()||!registration.active)return
    const tier=connection?.effectiveType==='3g'?1:2
    if(tier<=requested)return
    requested=tier
    registration.active.postMessage(tier===1?'jinsha-warm':'jinsha-warm-map')
  }
  const afterLoad=()=>window.setTimeout(()=>{
    if(window.requestIdleCallback)window.requestIdleCallback(warm,{timeout:4500})
    else warm()
  },1200)
  if(document.readyState==='complete')afterLoad()
  else window.addEventListener('load',afterLoad,{once:true})
  // Connectivity estimates can change during a cold start. Fill in missing
  // map and export resources on an upgrade without requiring a new visit.
  connection?.addEventListener?.('change',afterLoad)
  window.addEventListener('offline',()=>{requested=0})
  window.addEventListener('online',afterLoad)
  // A saved link can fetch its year or grid before the first worker takes
  // control. Keep only the public files actually read by that view.
  if(firstVisit){
    const sent=new Set()
    return path=>{
      if(!canPrepare()||sent.has(path))return
      sent.add(path)
      registration.active?.postMessage({type:'jinsha-viewed',path:'snapshot/'+path})
    }
  }
}
