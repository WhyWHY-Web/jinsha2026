const dataRoot = new URL(/* @vite-ignore */ '../snapshot/', import.meta.url)
const transport = window.fetch.bind(window)
const cached = new Map()
// Browsing many trials should not retain every raw cell and validation table.
const recoveryFiles = new Map()

export function abortable(request,signal){
  if(!signal)return request
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason)
    signal.addEventListener('abort',stop,{once:true})
    if(signal.aborted)stop()
    request.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop))
  })
}

export async function readFile(path) {
  const target = new URL(path, dataRoot)
  if (!target.href.startsWith(dataRoot.href)) throw new Error('Archive path unavailable')
  const cache = path.startsWith('recovery/') ? recoveryFiles : cached
  if (cache.has(path)) {
    const item = cache.get(path)
    cache.delete(path)
    cache.set(path,item)
  } else {
    if (cache === recoveryFiles && cache.size >= 40) cache.delete(cache.keys().next().value)
    // Independent deadline for the shared transport. Individual callers may
    // stop waiting without aborting another view's copy of the same request.
    const response = transport(target,{signal:AbortSignal.timeout(35000)}).then(async result => {
      if (!result.ok) throw Object.assign(new Error('读取档案失败'), {
        code:result.status===503&&result.headers.has('X-Jinsha-Missing')&&!navigator.onLine?'RECOVERY_MISSING':result.status===404?'ENOENT':'ARCHIVE_HTTP',status:result.status
      })
      const content=await result.text()
      if(/\.(geo)?json$/i.test(path)){
        try{JSON.parse(content.replace(/^\uFEFF/,''))}
        catch{throw Object.assign(new SyntaxError('资料分片不完整，请重新读取'),{status:503})}
      }
      return content
    }).catch(error=>{
      if(error.name==='TimeoutError')throw Object.assign(new Error('读取资料超时，请重试'),{status:408})
      throw error
    })
    cache.set(path, response)
    response.catch(() => { if (cache.get(path)===response) cache.delete(path) })
  }
  return await cache.get(path)
}

export async function stat() {
  return { mtimeMs:0, size:0 }
}
export async function readRainReference(){
  return JSON.parse(await readFile('source/rain-reference.json'))
}

export const join = (...segments) => segments.join('/')

export class WorkflowError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
