import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {Download,Search,X,Layers,List,BookOpen,FilePenLine,Send,Trees} from 'lucide-react'
import {useNavGuide} from './Aurora'
import {deltaLabel,eventText,type Context} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {download,exportCells} from './RecoveryTable'
import MeetingEvidence,{outcome} from './MeetingEvidence'
import {taskLabel} from './ledger-state.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {useCacheStatus} from './agent-session.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import './meeting.css'
const ReviewLedger=lazy(()=>import('./ReviewLedger'))
const ClaimReview=lazy(()=>import('./ClaimReview'))
const Patrol=lazy(()=>import('./patrol/Patrol'))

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

const stages=[['evidence','林格证据'],['list','复核清单'],['ledger','会审台账'],['claims','简报核查'],['delivery','签发交接']] as const
const stepInfo={
  evidence:[Layers,'点选地图上的森林小格，逐期查看绿度与往年同期的差值，也可以选另一格对比。'],
  list:[List,'对照每格的事件期偏差和随访结果。点击格号可在地图上定位。'],
  ledger:[BookOpen,'领取复核任务，逐格记录复核记录、核查依据和独立复核意见。'],
  claims:[FilePenLine,'逐句核对简报中的数值和结论，标出证据不足的表述并记录修改理由。'],
  delivery:[Send,'复核通过后，填写负责人和接收人，签发并打包本批会审材料。'],
  patrol:[Trees,'出发前对照样区的四期卫星影像，确定现场要核查的位置和变化。']
} as const
type Stage=(typeof stages)[number][0]
const Delivery=lazy(()=>import('./MeetingDelivery'))

export default function Meeting({cx,navigation,onUnsaved,pendingClaimDraft,onConsumeClaimDraft}:{cx:Context;navigation:ReactNode;onUnsaved:(message:string)=>void;pendingClaimDraft?:{id:number;text:string}|null;onConsumeClaimDraft?:()=>void}){
  const {info,catalog,visible,selected,view,change}=cx
  const batch=scoped(cx,{status:'drop'})
  const {state,update,notice,saving}=useMeeting(batch)
  const [stage,show]=useState<Stage>(()=>stages.find(([id])=>id===window.history.state?.meetingPanel)?.[0]??'evidence')
  const patrolAvailable=info.runId===patrolRun
  const panel=patrolAvailable&&view.patrol?'patrol':stage
  const [visited,visit]=useState({claims:panel==='claims',ledger:panel==='ledger',delivery:panel==='delivery'})
  const [pendingCell,setPendingCell]=useState<string>()
  const [pendingClaim,setPendingClaim]=useState('')
  const [quickDraft,setQuickDraft]=useState('')
  const [quickPending,setQuickPending]=useState<{id:number;text:string}|null>(null)
  const [candidateNotice,setCandidateNotice]=useState('')
  const cache=useCacheStatus(catalog.mode==='snapshot')
  const offlineReady=cache?.ready&&cache.runId===info.runId
  const pending=pendingCell?pendingCell+' 的任务尚未保存':pendingClaim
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
  const [epoch,reset]=useState(0)
  const [mobileMap,setMobileMap]=useState(false)
  const total=info.totals,t=batch.totals
  const focus=(cell:string,frame?:number)=>{
    const keep=visible.some(c=>c.id===cell)
    const compareCells=view.compareCells?.map(id=>id===cell&&selected?selected.id:id)
    change({cell,compareCells,filter:keep?view.filter:batch.view.filter,...(frame!=null?{frame}:{})})
  }
  const current={...cx,choose:(cell:string)=>focus(cell)}
  const ledgerContext={...current,selection:batch.selection,change:(patch:Partial<typeof view>)=>{
    if(patch.cell)focus(patch.cell,patch.frame)
    else change(patch)
  }}
  const cited={...batch,choose:(cell:string)=>focus(cell),change:(patch:Partial<typeof view>)=>{
    if(patch.patrol){change({patrol:patch.patrol});return}
    if(patch.cell)focus(patch.cell,patch.frame)
    open('evidence')
  }}
  function open(next:Stage){
    if(next==='evidence')setMobileMap(false)
    if(next==='ledger'||next==='claims'||next==='delivery')visit(current=>({...current,[next]:true}))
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
      else if(step==='patrol'&&patrolAvailable)change({patrol:'gaps'})
      else if(step==='delivery'){if(view.patrol)change({patrol:undefined});open('delivery')}
    }
    window.addEventListener('jinsha-demo-step',onDemo)
    return ()=>window.removeEventListener('jinsha-demo-step',onDemo)
  },[info.frames,patrolAvailable,view.patrol])
  function resume(){
    if(pendingCell)focus(pendingCell)
    open(pendingCell?'ledger':'claims')
  }
  const {explain,guide}=useNavGuide()
  function selectStage(next:Stage|'patrol',anchor:HTMLElement){
    const title=next==='patrol'?'巡林预查':stages.find(([id])=>id===next)![1]
    explain(anchor,title,stepInfo[next][1])
    if(next==='patrol'){
      if(!view.patrol)change({patrol:'site'})
      return
    }
    if(view.patrol)change({patrol:undefined})
    open(next)
  }
  function exportRows(scope:Context,label:string){
    download(label+'-'+scope.visible.length+'格-'+info.runId.slice(0,10)+'.csv',exportCells(scope),'text/csv')
  }
  return <div className="meeting" id="mt-evidence">
    {guide}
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
          <span>{info.spec.index} · {total.included} 格中 {total.judged} 格可判</span>
          <button data-return="mt-years" onClick={()=>change({page:'years',trendStation:info.spec.area,trendYear:studyWindow.to,trendBase:studyWindow.from,
            trendScope:'station',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)}>
            {windowLabel} 站点变化
          </button>
        </div>
      </div>
      <dl className="mt-stats">
        <div><dt>森林小格（约 463 m）</dt><dd>{total.judged}<small> / {total.included}</small></dd></div>
        <div><dt>持续下降</dt><dd>{t.included}</dd></div>
        <div><dt>{info.frames.filter(f=>f.phase==='after').length} 期内首次回升到线</dt><dd>{t.confirmed}<small> / {t.included}</small></dd></div>
        <div><dt>影像缺失，无法判断</dt><dd>{t.statuses.unknown}</dd></div>
      </dl>
      {navigation}
    </header>
    {t.included>0&&<div className="mt-summary">
      <div className="mt-summary-intro">
        <strong>旱后森林恢复了吗？核对你的简报有没有说过头</strong>
        <p>当前主例：{info.name} {t.included} 个持续下降森林小格（约 463 m），其中 {outcomeText(batch.visible)}。</p>
        <small>{catalog.mode==='snapshot'?(offlineReady?'本次离线复核已就绪 · 含原始证据、四景影像和交接工具':cache?.error||'离线材料准备中；请在完成后断网'):'本机资料可离线复核'} · 联网可主动启用智能核查</small>
      </div>
      <form className="mt-quick-check" onSubmit={e=>{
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
          <button type="button" onClick={()=>{if(view.patrol)change({patrol:undefined});open('claims')}}>核对一句简报</button>
          {catalog.mode==='snapshot'&&!offlineReady&&info.runId===patrolRun&&<button type="button" onClick={()=>{
            navigator.serviceWorker?.ready.then(r=>r.active?.postMessage('jinsha-warm'))
          }}>准备本次离线复核</button>}
        </div>
      </form>
    </div>}
    {t.included>0&&<div className="mt-toolbar">
      <nav className="mt-stages" aria-label="会审环节">
        <select id="mt-stage-select" aria-label="切换会审环节" value={panel} onChange={e=>selectStage(e.target.value as typeof panel,e.currentTarget)}>
          {stages.map(([id,label])=><option key={id} value={id}>{label}</option>)}
          {patrolAvailable&&<option value="patrol">巡林预查</option>}
        </select>
        {stages.map(([id,label])=>{
          const Icon=stepInfo[id][0]
          return <button key={id} type="button" id={'mt-stage-'+id} aria-pressed={panel===id}
            onClick={e=>selectStage(id,e.currentTarget)}><Icon/>{label}</button>
        })}
        {patrolAvailable&&<button type="button" aria-pressed={panel==='patrol'} title="打开玉龙县样区核查单"
          onClick={e=>selectStage('patrol',e.currentTarget)}><Trees/>巡林预查</button>}
      </nav>
      {panel==='patrol'?<span className="mt-scope">玉龙县 · 两格三处</span>:panel==='claims'||panel==='delivery'?<span className="mt-scope">整批 {t.included} 格 · 不受清单筛选影响</span>:
        <div className="mt-counts">
          {panel==='evidence'&&<button disabled={!visible.length} onClick={()=>exportRows(cx,'当前')}><Download/>导出清单</button>}
          <select aria-label="筛选持续下降的林格" value={view.filter.status??'drop'}
            onChange={e=>change({filter:{status:e.target.value as 'drop'|'confirmed'|'unknown'},cell:undefined})}>
            <option value="drop">本次复核 · {t.included} 格</option>
            <option value="confirmed">随访首达 · {t.confirmed} 格</option>
            <option value="unknown">未定 · {t.statuses.unknown} 格</option>
          </select>
          {panel==='evidence'&&selected&&<button type="button" className="mt-mobile-switch" onClick={()=>setMobileMap(!mobileMap)}>
            {mobileMap?'逐期读数':'林格地图'}
          </button>}
          {view.filter.search&&panel!=='list'&&<button aria-label="清除格号筛选" onClick={()=>change({filter:{...view.filter,search:undefined}})}>{view.filter.search}<X/></button>}
        </div>}
    </div>}
    {panel==='patrol'&&<section className="mt-patrol" aria-label="玉龙县巡林预查">
      <div className="mt-row">
        <div><h2>样区偏干前亮带核查 · 先查 R16C10 北侧亮带</h2>
          <p>亮带在偏干前已有迹象。先核对样区边界与历史背景，再逐一复核两格三处。</p></div>
        <button type="button" onClick={()=>change({patrol:undefined})}>收起样区</button>
      </div>
      <Suspense fallback={<p role="status">正在打开四景影像与核查单…</p>}>
        <Patrol cx={batch} disabled={!!state?.issued||!!pending||saving||!!notice} bring={async(id,step)=>{
          if(!state||state.issued||pending||notice)return
          try{
            const {bringCandidate}=await import('./review-ledger.ts')
            const ledger=bringCandidate(batch,state.ledger,id,step)
            if(ledger===state.ledger){setCandidateNotice('该候选已带入，未重复添加或覆盖记录。');return}
            if(!await update({...state,ledger})){setCandidateNotice('候选尚未保存，请先下载副本并核对浏览器记录。');return}
            const frame=info.frames.findIndex(f=>f.phase==='after'&&f.step===step)
            change({patrol:undefined,cell:id,frame,filter:{status:'drop'}})
            open('ledger');setCandidateNotice(id+' 第 '+step+' 期已带入，仍为候选待判。')
          }catch(e){setCandidateNotice(e instanceof Error?e.message:'候选未能带入，请核对版本。')}
        }} locate={(cell,frame)=>{
          change({patrol:undefined,cell,frame,filter:{status:'drop'}})
          open('evidence')
        }}/>
      </Suspense>
    </section>}
    {candidateNotice&&<p role="status" className="mt-alert">{candidateNotice}</p>}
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
        <MeetingEvidence mobileMap={mobileMap} cx={current} batch={batch} ledger={state.ledger} edit={()=>open('ledger')}/>
      </div>
      <section hidden={panel!=='list'} className="mt-list rg-surface">
        <div className="mt-row">
          <h3>待办与依据 · {visible.length} 格</h3>
          <label className="mt-search"><Search/>
            <input aria-label="筛选格号" placeholder="筛选格号" maxLength={6} value={view.filter.search??''}
            onChange={e=>change({cell:undefined,filter:{...view.filter,search:e.target.value.toUpperCase().replace(/[^RC0-9]/g,'')||undefined}})}/>
          </label>
          <button disabled={!visible.length} onClick={()=>exportRows(cx,'当前')}>导出当前 {visible.length} 格</button>
          <button disabled={!t.included} onClick={()=>exportRows(batch,'本次')}>导出本次 {t.included} 格</button>
          <button onClick={()=>exportRows(scoped(cx,{}),'全事件')}>导出全事件 {total.included} 格</button>
        </div>
        <div className="rg-scroll"><table><thead><tr><th>林格</th><th>事件期偏差</th><th>随访证据</th><th>责任与进度</th><th>操作</th></tr></thead>
          <tbody>{visible.map(c=><tr key={c.id} aria-selected={c.id===selected?.id}><th><button onClick={()=>{focus(c.id);open('evidence')}}>{c.id}</button></th>
            <td>{deltaLabel(c.impact,5)}</td><td>{outcome(cx,c)}</td><td>{taskLabel(state.ledger,c.id)}</td>
            <td><button onClick={()=>{focus(c.id);open('ledger')}}>记录依据</button></td></tr>)}</tbody></table></div>
        {!visible.length&&<p role="status">没有匹配的林格。<button onClick={()=>change({filter:batch.view.filter,cell:undefined})}>显示本次全部 {t.included} 格</button></p>}
        <p>本批共享 {t.rain} 个雨格、{t.soils} 个土点。连续两期偏差 ≤ −{info.spec.drop} 纳入本次复核。仅覆盖本样区，邻近格存在空间相关。林格不对应经营小班，绿度变化不能证明灾损。</p>
        <div className="mt-row"><button data-return="mt-map" onClick={()=>change({page:'map'},true)}>逐期原始证据</button>
          <button data-return="mt-reviews" onClick={()=>change({page:'reviews'},true)}>林格影像复核与原生回填</button>
          <small>运行 {info.runId} · {batch.selection.split('?')[1]}</small></div>
      </section>
      <div id="mt-work" hidden={panel!=='ledger'&&panel!=='claims'}>
        <small role="status">{pending||(notice?'未同步':saving?'保存中…':'会审记录保存在当前浏览器')}</small>
        {visited.ledger&&<div hidden={panel!=='ledger'}><Suspense fallback={<p>正在打开会审台账…</p>}>
          <ReviewLedger key={epoch} cx={ledgerContext} state={state.ledger} onPending={setPendingCell} disabled={!!state.issued} onChange={ledger=>update({...state,ledger})}/>
        </Suspense></div>}
        {visited.claims&&<div hidden={panel!=='claims'}><Suspense fallback={<p>正在打开简报核查…</p>}>
          <fieldset disabled={!!state.issued}><ClaimReview key={epoch} cx={cited} state={state.claims} onPending={setPendingClaim}
            revisionLocked={saving||!!notice||!!pending} onChange={claims=>update({...state,claims})}
            onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
            pendingDraft={quickPending??pendingClaimDraft} onConsumeDraft={()=>{setQuickPending(null);onConsumeClaimDraft?.()}}/></fieldset>
        </Suspense></div>}
      </div>
      <div hidden={panel!=='delivery'}>
        {visited.delivery&&<Suspense fallback={<p>正在核对审稿记录…</p>}>
          <Delivery cx={batch} state={state} viewingFilter={view.filter} locked={saving||!!notice||!!pending} pending={pending} resume={resume} update={async(s,archive)=>{
            const ok=await update(s,archive)
            if(ok&&archive)reset(n=>n+1)
            return ok
          }}/>
        </Suspense>}
      </div>
    </>}
  </div>
}
