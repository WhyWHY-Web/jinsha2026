let database
const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('jinsha-workspace') : null
if (changes) changes.onmessage = () => window.dispatchEvent(new Event('jinsha-workspace-change'))

function storageError(cause) {
  return Object.assign(new Error(cause?.name === 'QuotaExceededError'
    ? '浏览器存储空间不足，请先导出成果并释放空间，资料未保存。'
    : '浏览器资料库不可用，请允许此网站保存数据后重试。'), {status:503,cause})
}

function openDatabase() {
  if (!database) database = new Promise((resolve,reject) => {
    const request = indexedDB.open('jinsha-workspace-v1',1)
    request.onupgradeneeded = () => request.result.createObjectStore('records')
    request.onsuccess = () => {
      const db=request.result
      db.onversionchange=()=>{db.close();database=undefined}
      resolve(db)
    }
    request.onerror = () => reject(storageError(request.error))
    request.onblocked = () => reject(storageError(new Error('Database upgrade blocked')))
  }).catch(error=>{database=undefined;throw error})
  return database
}

async function transaction(key,initial,transform) {
  const db=await openDatabase().catch(error=>{throw error.status?error:storageError(error)})
  return new Promise((resolve,reject) => {
    let result,failure,tx
    try {
      tx=db.transaction('records',transform?'readwrite':'readonly')
      const records=tx.objectStore('records'),request=records.get(key)
      request.onsuccess=()=>{
        try {
          const current=request.result ?? structuredClone(initial)
          result=transform?transform(current):current
          if (transform) {
            if (result?.then) throw new Error('State updates must be synchronous')
            records.put(result,key)
          }
        } catch(error) {failure=error;tx.abort()}
      }
      tx.oncomplete=()=>{if(transform)changes?.postMessage(key);resolve(structuredClone(result))}
      tx.onabort=()=>reject(failure ?? storageError(tx.error))
      tx.onerror=()=>{}
    } catch(error) {reject(storageError(error))}
  })
}

export const readState = (key,initial) => transaction(key,initial)
export const updateState = (key,initial,transform) => transaction(key,initial,transform)
