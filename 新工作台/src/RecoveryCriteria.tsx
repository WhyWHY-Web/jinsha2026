import {useEffect,useRef,useState} from 'react'
import {qaNames,rainRules} from '../server/recovery-common.ts'
import {referenceLabel,studyYears,studyWindow} from '../server/study-window.ts'
import type {AreaInfo,EventBook,StudySpec} from '../server/recovery-types.ts'
import {eventText,message,readRecovery,useRecovery,type Context,type JobError} from './recovery-data.ts'
import {Feedback,Modal} from './RecoveryEvidence'

export default function Criteria({cx,meta,close}:{cx:Context;meta:AreaInfo;close:()=>void}){
  const {catalog,info,change,view}=cx
  const [draft,setDraft]=useState(info.spec)
  const [boundary,setBoundary]=useState(view.filter.boundary??2500)
  const [error,setError]=useState<JobError>()
  const [busy,setBusy]=useState(false)
  const current=useRef<AbortController|null>(null)
  useEffect(()=>()=>current.current?.abort(),[])
  const book=useRecovery<EventBook>('/api/recovery/events?area='+draft.area+'&rain='+draft.rain+'&version='+draft.version)
  const events=book.value?.events??[]
  const active=events.find(e=>e.id===draft.eventId)??events.find(e=>e.start<=info.event.end&&info.event.start<=e.end)??events[0]
  const request={...draft,eventId:active?.id}
  const found=meta.choices.find(c=>Object.entries(request).every(([k,v])=>c.spec[k as keyof StudySpec]===v))
  const readOnly=catalog.mode==='snapshot'||!catalog.canReview
  async function apply(){
    setBusy(true);setError(undefined)
    current.current=new AbortController()
    try{
      const id=found?.runId??(await readRecovery<{runId:string}>('/api/recovery/runs',current.current.signal,request)).runId
      if(current.current.signal.aborted)return
      change({runId:id,filter:{...view.filter,boundary},frame:undefined,review:undefined,groupA:undefined,groupB:undefined},true)
      close()
    }catch(e){setError(message(e))}
    finally{setBusy(false)}
  }
  const update=<K extends keyof StudySpec>(k:K,value:StudySpec[K])=>setDraft({...draft,[k]:value})
  return <Modal title="偏干与恢复判据" close={close}>
    <p>{referenceLabel} 年为固定参照，{studyWindow.baselineEnd+1}—{studyWindow.to} 年识别事件。主试验采用 NDVI、P20、连续两月和事前林地。调整任一判据将切换试验。</p>
    <div className="rg-form">
      <label>降水判据<select value={draft.rain} onChange={e=>update('rain',e.target.value as StudySpec['rain'])}>
        {Object.entries(rainRules).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>偏干事件<select value={active?.id??''} onChange={e=>update('eventId',e.target.value)}>
        {events.map(e=><option key={e.id} value={e.id}>{eventText(e)} · {e.exposures.length} 雨格</option>)}</select></label>
      <label>植被指数<select value={draft.index} onChange={e=>update('index',e.target.value as StudySpec['index'])}><option>NDVI</option><option>EVI</option></select></label>
      <label>质量控制<select value={draft.qa} onChange={e=>update('qa',e.target.value as StudySpec['qa'])}>
        {Object.entries(qaNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>连续两期下降线<select value={draft.drop} onChange={e=>update('drop',+e.target.value as StudySpec['drop'])}>
        {[.02,.03,.04].map(n=><option key={n} value={n}>≤ −{n}</option>)}</select></label>
      <label>连续两期回升线<select value={draft.tolerance} onChange={e=>update('tolerance',+e.target.value as StudySpec['tolerance'])}>
        {[.01,.02,.03].map(n=><option key={n} value={n}>≥ −{n}</option>)}</select></label>
      <label>林地掩膜<select value={draft.mask} onChange={e=>update('mask',e.target.value as StudySpec['mask'])}>
        <option value="baseline">事前连续 5 年林地</option><option value="stable">稳定 {studyYears.length} 年 · 事后对照</option></select></label>
      <label>响应延迟<select value={draft.lag} onChange={e=>update('lag',+e.target.value as 0|1)}>
        <option value="0">不延迟</option><option value="1">后移 1 期</option></select></label>
      <label>海拔分界（分组显示）<select value={boundary} onChange={e=>setBoundary(+e.target.value as typeof boundary)}>
        {[2400,2500,2600].map(n=><option key={n} value={n}>{n} m</option>)}</select></label>
    </div>
    {book.error&&<Feedback error={book.error} retry={book.retry}/>}
    <p className="rg-explain">{readOnly?!found?'只读快照中没有这组判据，请恢复到已有试验。':'只读快照 · 选择预计算试验，不会执行新任务。':found?'该组合已有结果，将直接查看。':'将使用当前版本资料在本地计算独立试验。'}</p>
    {error&&<p role="alert">{error.message}</p>}
    <footer><button onClick={()=>{setDraft(meta.choices.find(c=>c.runId===meta.defaultRun)!.spec);setBoundary(2500)}}>恢复主试验</button>
      <button className="rg-primary" disabled={busy||!active||!found&&readOnly} onClick={()=>void apply()}>{busy?'计算中…':found?'查看试验':'运行判据'}</button></footer>
  </Modal>
}
