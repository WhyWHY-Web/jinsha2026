import {recoveryRoute} from './recovery-routes.js'
import {recoveryError} from './recovery-common.js'

// Abort only this consumer. A stale result must never replace a newer cell or batch.
export function snapshotRecovery(read,signal){
  const get=async path=>{
    signal?.throwIfAborted()
    const value=await read('recovery/'+path+'.json')
    signal?.throwIfAborted()
    return value
  }
  const catalog=()=>get('catalog')
  async function areaFile(area,key){
    const value=await get(area+'/'+key)
    if(!(await catalog()).areas.some(a=>a.area===area&&a.version===value.version))
      recoveryError('当前分片与数据版本不符，请刷新',409,'RECOVERY_VERSION')
    return value
  }
  async function batch(id,file){
    if(!(await catalog()).areas.some(a=>a.choices.some(c=>c.runId===id)))
      recoveryError('只读快照中没有该试验或版本已更新，请重新选择',409,'RECOVERY_VERSION')
    const value=await get('runs/'+id+'/'+file)
    if(value.runId!==id)recoveryError('试验版本不匹配，请重新载入',409,'RECOVERY_VERSION')
    return value
  }
  return {
    catalog,events:(area,rule)=>areaFile(area,rule),terrain:async area=>(await areaFile(area,'terrain')).terrain,
    info:id=>batch(id,'info'),cells:async id=>(await batch(id,'cells')).cells,
    source:async(area,id)=>(await areaFile(area,id)).cell,
    holdouts:()=>get('holdouts'),
    validation:async run=>(await batch(run.info.runId,'validation')).checks,
  }
}

export function recoverySnapshotRoute(read,signal,path,q,body){
  return recoveryRoute(snapshotRecovery(read,signal),path,q,body)
}
