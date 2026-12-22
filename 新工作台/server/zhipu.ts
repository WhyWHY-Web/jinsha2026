// Only server-side callers supply a credential. Keep this module out of the Vite graph.
export function requestZhipu(key:string,model:string,system:string,content:string,max_tokens:number,signal:AbortSignal){
  return fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions',{
    method:'POST',redirect:'error',signal,
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({model,stream:false,temperature:0.1,max_tokens,
      ...(model==='glm-4.7-flash'?{thinking:{type:'disabled'}}:{}),response_format:{type:'json_object'},
      messages:[{role:'system',content:system},{role:'user',content}]}),
  })
}
