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
  if(connection?.saveData||/2g/.test(connection?.effectiveType))return
  await worker.ready
  const warm=()=>registration.active?.postMessage(connection?.effectiveType==='3g'?'jinsha-warm':'jinsha-warm-map')
  window.addEventListener('online',warm)
  const afterLoad=()=>window.setTimeout(()=>{
    if(window.requestIdleCallback)window.requestIdleCallback(warm,{timeout:4500})
    else warm()
  },1200)
  if(document.readyState==='complete')afterLoad()
  else window.addEventListener('load',afterLoad,{once:true})
  // A saved link can fetch its year or grid before the first worker takes
  // control. Keep only the public files actually read by that view.
  if(firstVisit){
    const sent=new Set()
    return path=>{
      if(sent.has(path))return
      sent.add(path)
      registration.active?.postMessage({type:'jinsha-viewed',path:'snapshot/'+path})
    }
  }
}
