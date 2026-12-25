import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {BookOpen,Download,FilePenLine,Layers,X} from 'lucide-react'
import {eventText,type Context} from './recovery-data.ts'
import {meetingView} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {download,exportCells} from './RecoveryTable'
import MeetingEvidence from './MeetingEvidence'
import {outcomeText} from '../server/brief-facts.ts'
import {useCacheStatus} from './agent-session.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import {GlossaryModal} from './GlossaryModal'
import './meeting.css'
const ClaimReview=lazy(()=>import('./ClaimReview'))

function useMeeting(batch:Context){
  const key=batch.selection
  const [state,set]=useState<MeetingState>()
  const [notice,warn]=useState(''),[saving,wait]=useState(false)
  const queue=useRef(Promise.resolve<string|undefined>(undefined))
  const stopped=useRef(false)
  useEffect(()=>{
    let active=true
    stopped.current=false
    set(undefined)
    readBatch(key).then(async saved=>{
      if(!active)return
      if(saved)(await import('./meeting-state.ts')).validateState(batch,saved.state,true)
      if(!active)return
      queue.current=Promise.resolve(saved?.token)
      set(saved?.state??startMeeting(batch))
    }).catch(()=>{
      if(!active)return
      stopped.current=true
      warn('未能验证浏览器原有记录，已暂停写入。当前操作仅在本页有效，请下载副本。')
      set(startMeeting(batch))
    })
    return ()=>{active=false}
  },[key])
  const changing=useRef(false)
  async function update(s:MeetingState,archive=false){
    if(!state||changing.current||!canReplace(state,s))return false
    const transition=archive||!!s.issued
    if(!transition)set(s)
    if(stopped.current)return false
    changing.current=transition
    wait(true)
    const job=queue.current.then(token=>{
      if(stopped.current)return
      return storeBatch(key,token,s,archive)
    }).catch(err=>{
      stopped.current=true
      warn(err instanceof Error?err.message:'保存失败，请在离开前下载副本。')
      return undefined
    })
    queue.current=job
    const token=await job
    if(job===queue.current)wait(false)
    if(transition){
      changing.current=false
      if(token)set(s)
    }
    return !!token
  }
  return {state,update,notice,saving}
}

const stages=[['claims','简报核查'],['evidence','林格证据']] as const
const stepInfo={
  claims:[FilePenLine,'逐句核对简报中的数值和结论，标出证据不足的表述并记录修改理由。'],
  evidence:[Layers,'点选地图上的森林小格（约 463 m），逐期查看绿度与往年同期的差值。']
} as const
type Stage=(typeof stages)[number][0]

export default function Meeting({cx,navigation,onUnsaved,pendingClaimDraft,onConsumeClaimDraft}:{cx:Context;navigation:ReactNode;onUnsaved:(message:string)=>void;pendingClaimDraft?:{id:number;text:string}|null;onConsumeClaimDraft?:()=>void}){
  const {info,catalog,visible,selected,view,change}=cx
  const batch=scoped(cx,{status:'drop'})
  const {state,update,notice,saving}=useMeeting(batch)
  const [stage,show]=useState<Stage>(()=>stages.find(([id])=>id===window.history.state?.meetingPanel)?.[0]??'claims')
  const panel=stage
  const [glossaryOpen,setGlossaryOpen]=useState(false)
  const [visited,visit]=useState({claims:true})
  const [pendingClaim,setPendingClaim]=useState('')
  const [quickDraft,setQuickDraft]=useState('')
  const [quickPending,setQuickPending]=useState<{id:number;text:string}|null>(null)
  const cache=useCacheStatus(catalog.mode==='snapshot')
  const offlineReady=cache?.ready&&cache.runId===info.runId
  const pending=pendingClaim
  const unsaved=pending||(notice?'本页的会审记录未同步':'')
  useEffect(()=>{
    if(!unsaved)return
    onUnsaved(unsaved)
    return ()=>onUnsaved('')
  },[onUnsaved,unsaved])
  useEffect(()=>{
    if(!unsaved&&!saving)return
    const confirmExit=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener('beforeunload',confirmExit)
    return ()=>window.removeEventListener('beforeunload',confirmExit)
  },[unsaved,saving])
  const [mobileMap,setMobileMap]=useState(false)
  const total=info.totals,t=batch.totals
  const focus=(cell:string,frame?:number)=>{
    const keep=visible.some(c=>c.id===cell)
    const compareCells=view.compareCells?.map(id=>id===cell&&selected?selected.id:id)
    change({cell,compareCells,filter:keep?view.filter:batch.view.filter,...(frame!=null?{frame}:{})})
  }
  const current={...cx,choose:(cell:string)=>focus(cell)}
  const cited={...batch,choose:(cell:string)=>focus(cell),change:(patch:Partial<typeof view>)=>{
    if(patch.patrol){change({patrol:patch.patrol});return}
    if(patch.cell)focus(patch.cell,patch.frame)
    open('evidence')
  }}
  function open(next:Stage){
    if(next==='evidence')setMobileMap(false)
    if(next==='claims')visit(current=>({...current,claims:true}))
    show(next)
    window.history.replaceState({...window.history.state,meetingPanel:next},'')
    requestAnimationFrame(()=>{
      const tab=document.getElementById('mt-stage-'+next)
      const target=tab?.offsetWidth?tab:document.getElementById('mt-stage-select')
      target?.focus({preventScroll:true})
      document.getElementById('mt-evidence')?.scrollIntoView({block:'start'})
    })
  }
  useEffect(()=>{
    if(!pendingClaimDraft)return
    if(view.patrol)change({patrol:undefined})
    open('claims')
  },[pendingClaimDraft?.id])
  useEffect(()=>{
    const onDemo=(event:Event)=>{
      const step=(event as CustomEvent<string>).detail
      if(step==='baseline'){if(view.patrol)change({patrol:undefined});open('evidence')}
      else if(step==='relapse'){const idx=info.frames.findIndex(f=>f.phase==='after'&&f.step===3);change({patrol:undefined,cell:'R16C11',...(idx>=0?{frame:idx}:{})});open('evidence')}
      else if(step==='claims'){if(view.patrol)change({patrol:undefined});open('claims')}
    }
    window.addEventListener('jinsha-demo-step',onDemo)
    return ()=>window.removeEventListener('jinsha-demo-step',onDemo)
  },[info.frames,view.patrol])
  function selectStage(next:Stage){
    if(view.patrol)change({patrol:undefined})
    open(next)
  }
  function exportRows(scope:Context,label:string){
    download(label+'-'+scope.visible.length+'格-'+info.runId.slice(0,10)+'.csv',exportCells(scope),'text/csv')
  }
  return <div className="meeting" id="mt-evidence">
    <GlossaryModal open={glossaryOpen} onClose={()=>setGlossaryOpen(false)}/>
    <header className="mt-head">
      <div>
        <h2>本次会审</h2>
        <select aria-label="切换会审事件" value={info.runId} onChange={e=>{
          const target=catalog.primary.find(p=>p.runId===e.target.value)
          if(target&&window.confirm(info.name+' '+eventText(info.event)+' → '+target.name+' '+eventText(target)+'。保留已保存的会审和筛选，浏览器返回可恢复。未保存表单将关闭。')){
            change({...meetingView(target.runId),patrol:undefined,cell:undefined,frame:undefined,zoom:undefined,panX:undefined,panY:undefined,review:undefined},true)
          }
        }}>
          {!catalog.primary.some(p=>p.runId===info.runId)&&<option value={info.runId}>{info.name} · {eventText(info.event)}</option>}
          {catalog.primary.map(p=><option key={p.runId} value={p.runId}>{p.name} · {eventText(p)}</option>)}
        </select>
        <div className="mt-context">
          <span>{info.spec.index} · {total.included} 格中 {total.judged} 格可判（{total.included-total.judged} 格缺测排除） · 数据截至 {studyWindow.to} 年（MOD13Q1 年度合成）</span>
          <button type="button" onClick={()=>setGlossaryOpen(true)}><BookOpen size={14}/> 术语表</button>
          <button data-return="mt-years" onClick={()=>change({page:'years',trendStation:info.spec.area,trendYear:studyWindow.to,trendBase:studyWindow.from,
            trendScope:'station',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)}>
            {windowLabel} 站点变化
          </button>
        </div>
      </div>
      <dl className="mt-stats">
        <div title="事件期间拥有足够有效观测的 463 m 森林小格数"><dt>可判林格</dt><dd>{total.judged}<small> / {total.included}</small></dd></div>
        <div title="事件期间 NDVI 同季偏差连续两期 ≤ −0.03"><dt>持续下降批</dt><dd>{t.included}</dd></div>
        <div title="随访期间连续两期偏差 ≥ −0.02 首次回到参考线附近"><dt>首次达线</dt><dd>{t.confirmed}<small> / {t.included}</small></dd></div>
        <div title="随访期因云雪质量掩膜缺测暂无法判定"><dt>缺测未定</dt><dd>{t.statuses.unknown}</dd></div>
      </dl>
      {navigation}
    </header>
    {t.included>0&&<div className="mt-summary">
      <div className="mt-summary-intro">
        <strong>{panel==='claims'?'三步核查生态简报：① 粘贴或点选示例句 → ② 点击「逐句核查」比对证据 → ③ 查看判定与改写建议':'贴一句话，对照森林小格绿度证据核查有没有说过头'}</strong>
        <p>{info.name} 持续下降批共 {t.included} 个森林小格（约 463 m），其中 {outcomeText(batch.visible)}。</p>
      </div>
      {panel==='claims'?<div className="mt-quick-actions">
        <button type="button" onClick={()=>selectStage('evidence')}><Layers size={15}/> 查看林格地图</button>
      </div>:<form className="mt-quick-check" onSubmit={e=>{
        e.preventDefault()
        const text=quickDraft.trim()||'5格已经完全恢复，4格仍在退化。'
        setQuickPending({id:Date.now(),text})
        if(view.patrol)change({patrol:undefined})
        open('claims')
      }}>
        <textarea aria-label="快速简报输入" rows={2} maxLength={600} value={quickDraft} onChange={e=>setQuickDraft(e.target.value)}
          placeholder="贴一句要核对的生态简报，例如：5格已经完全恢复，4格仍在退化。"/>
        <div className="mt-quick-actions">
          <button type="submit" className="rg-primary">立即核查</button>
          <button type="button" onClick={()=>{setQuickDraft('5格已经完全恢复，4格仍在退化。')}}>填入示例句</button>
        </div>
      </form>}
    </div>}
    {t.included>0&&<div className="mt-toolbar">
      <nav className="mt-stages" aria-label="会审环节">
        <select id="mt-stage-select" aria-label="切换会审环节" value={panel} onChange={e=>selectStage(e.target.value as Stage)}>
          {stages.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        {stages.map(([id,label])=>{
          const Icon=stepInfo[id][0]
          return <button key={id} type="button" id={'mt-stage-'+id} aria-pressed={panel===id}
            onClick={()=>selectStage(id)}><Icon/>{label}</button>
        })}
      </nav>
      {panel==='claims'?<span className="mt-scope">整批 {t.included} 格 · 不受清单筛选影响</span>:
        <div className="mt-counts">
          <button disabled={!visible.length} onClick={()=>exportRows(cx,'当前')}><Download/>导出清单</button>
          <select aria-label="筛选持续下降的林格" value={view.filter.status??'drop'}
            onChange={e=>change({filter:{status:e.target.value as 'drop'|'confirmed'|'unknown'},cell:undefined})}>
            <option value="drop">本次复核 · {t.included} 格</option>
            <option value="confirmed">随访首达 · {t.confirmed} 格</option>
            <option value="unknown">未定 · {t.statuses.unknown} 格</option>
          </select>
          {selected&&<button type="button" className="mt-mobile-switch" onClick={()=>setMobileMap(!mobileMap)}>
            {mobileMap?'逐期读数':'林格地图'}
          </button>}
          {view.filter.search&&<button aria-label="清除格号筛选" onClick={()=>change({filter:{...view.filter,search:undefined}})}>{view.filter.search}<X/></button>}
        </div>}
    </div>}
    {notice&&<p className="mt-alert" role="alert">{notice}</p>}
    {!t.included?<section className="rg-empty rg-surface">
      <h3>{total.judged?'本次事件未检出持续下降林格':'本次事件缺少可判断持续下降的林格'}</h3>
      <p>{total.judged?total.judged+' 个可判林格中，无一符合连续两期偏差 ≤ −'+info.spec.drop+' 的条件。':'当前样区的有效观测不足。'}
        未生成复核任务，不能据此判断森林没有受到影响。</p>
      <div className="mt-row">
        <button className="rg-primary" onClick={()=>change({page:'map',filter:{},cell:undefined,compareCells:undefined,
          layer:'delta',frame:undefined,review:undefined},true)}>查看全事件证据</button>
        <button disabled={!total.included} onClick={()=>exportRows(scoped(cx,{}),'全事件')}>导出全事件 {total.included} 格</button>
      </div>
    </section>:state&&<>
      <div hidden={panel!=='evidence'} className="mt-observations">
        <MeetingEvidence mobileMap={mobileMap} cx={current} batch={batch} ledger={state.ledger} edit={()=>open('claims')}/>
      </div>
      <div id="mt-work" hidden={panel!=='claims'}>
        <small role="status">{pending||(notice?'未同步':saving?'保存中…':'会审记录保存在当前浏览器')}</small>
        {visited.claims&&<div hidden={panel!=='claims'}><Suspense fallback={<p>正在打开简报核查…</p>}>
          <fieldset disabled={!!state.issued}><ClaimReview cx={cited} state={state.claims} onPending={setPendingClaim}
            revisionLocked={saving||!!notice||!!pending} onChange={claims=>update({...state,claims})}
            onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
            pendingDraft={quickPending??pendingClaimDraft} onConsumeDraft={()=>{setQuickPending(null);onConsumeClaimDraft?.()}}/></fieldset>
        </Suspense></div>}
      </div>
    </>}
  </div>
}
