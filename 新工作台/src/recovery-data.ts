import {useEffect,useState} from 'react'
import {forestNames} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {Catalog,Filter,ResultCell,RunInfo,Totals} from '../server/recovery-types.ts'
import type {ChangeView,StudyView} from './recovery-view.ts'

export type GridList={runId:string;cells:ResultCell[];totals:Totals;next:number|null}
export type Context={
  view:StudyView;change:ChangeView;catalog:Catalog;info:RunInfo;rows:ResultCell[];visible:ResultCell[]
  selected:ResultCell|undefined;totals:Totals;frame:number;selection:string
  switchRun:(runId:string,page?:StudyView['page'])=>void;choose:(id:string,scroll?:boolean)=>void;retry:()=>void
}
export const display=(n:number|null|undefined,precision=0)=>n==null?'—':n.toLocaleString('zh-CN',{minimumFractionDigits:precision,maximumFractionDigits:precision})
export const deltaLabel=(n:number|null|undefined,decimals=4)=>n==null?'缺测':(n>0?'+':'')+n.toFixed(decimals)
export const dateLabel=(p:{start:string;end:string})=>p.start+' 至 '+(p.end.startsWith(p.start.slice(0,4))?p.end.slice(5):p.end)
export const eventLabel=(e:{start:string;end:string})=>e.start.replace('-',' 年 ')+' 月至 '+(e.end.slice(0,4)===e.start.slice(0,4)?e.end.slice(5):e.end.replace('-',' 年 '))+' 月'
export const eventText=(e:{start:string;end:string})=>e.start+' → '+e.end
export const phaseName={event:'事件内',before:'参照期',cross:'跨界 · 不计入',after:'随访'}
export const soilLabel={clayLow:'黏粒 < 25%',clayHigh:'黏粒 ≥ 25%',unknown:'未匹配土点'}
export function filterLabel(f:Filter){
  return [f.altitude?(f.altitude==='low'?'< ':'≥ ')+(f.boundary??2500)+' m':'',f.face,f.soil?soilLabel[f.soil]:'',
    f.forestType?forestNames[f.forestType]:'',f.rainId!=null?'雨格 '+f.rainId:'',f.search,f.bbox?'地图框选':'',
    f.status?f.status==='drop'?'持续下降':f.status==='judged'?'可判':statusNames[f.status]:''].filter(Boolean).join(' · ')||'全部纳入格'
}
export const layerLabel={delta:'绿度偏差',progress:'回升进度',quality:'质量',altitude:'海拔',soil:'黏粒',pair:'同季对照'}
export const root=(id:string)=>'/api/recovery/runs/'+id
export const path=(id:string)=>root(id)+'/'
export const stageNote=(t:Totals)=>!t.included?'当前条件暂无候选林格':!t.judged?'资料不足，无法判断下降':
  !t.declined?'未检出持续下降，无法估计回升时间':t.declined<5?'下降格不足 5 个，仅列原数':
  t.statuses.unknown===t.declined?'随访均有缺测，无法判定恢复快慢':t.median===null?'确认未达一半，无法估计中位时间':
  '第 '+t.median+' 期累计确认达到一半，暂不排名'
export type JobError={message:string;status?:number}
export function message(e:unknown):JobError{
  if(e instanceof Error){
    const status=(e as Error&{status?:number}).status
    if(e.name==='TimeoutError')return {message:'读取超时，请检查网络后重试。'}
    if(e.name==='TypeError')return {message:'离线快照或连接中断，请检查网络或本地服务。'}
    return {status,message:e.message}
  }
  return {message:'研究资料补充中'}
}
export async function readRecovery<T>(url:string,signal?:AbortSignal,body?:unknown):Promise<T>{
  // A public read may wait on shared snapshot downloads. Keep mutations and
  // local API calls on their original deadline and retain per-view cancellation.
  const publicRead=!body&&document.documentElement.dataset.jinshaMode==='public'
  const timeout=AbortSignal.timeout(publicRead?45000:15000)
  const response=await fetch(url,{signal:signal?AbortSignal.any([signal,timeout]):timeout,
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
  const data=await response.json().catch(()=>null)
  if(!response.ok||!data)throw Object.assign(new Error(data?.error??'研究数据补充中，请稍后重试。'),{status:response.status})
  return data
}
export function useRecovery<T>(url:string|null,expected?:string,revision=0){
  const [retry,setRetry]=useState(0)
  const key=JSON.stringify([url,expected,retry,revision])
  const [result,setResult]=useState<{key:string;value?:T;error?:JobError}>()
  useEffect(()=>{
    if(!url)return
    const stop=new AbortController()
    readRecovery<T&{runId?:string}>(url,stop.signal).then(value=>{
      if(stop.signal.aborted)return
      if(expected&&value.runId!==expected)throw Object.assign(new Error('收到其他运行的结果，已停止显示。'),{status:409})
      setResult({key,value})
    }).catch(e=>{if(!stop.signal.aborted)setResult({key,error:message(e)})})
    return ()=>stop.abort()
  },[key,url,expected])
  return {value:result?.key===key?result.value:undefined,error:result?.key===key?result.error:undefined,retry:()=>setRetry(n=>n+1)}
}
