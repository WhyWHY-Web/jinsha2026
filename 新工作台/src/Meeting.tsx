import {lazy,Suspense,useEffect,useRef,useState,type ComponentProps,type ComponentType,type ReactNode} from 'react'
import {BookOpen,Download,FilePenLine,Layers,X} from 'lucide-react'
import {eventText,type Context,type JobError} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import {GlossaryModal} from './GlossaryModal'
import './meeting.css'
const MeetingEvidence=lazy(()=>import('./MeetingEvidence'))
const ClaimReview=lazy(()=>import('./ClaimReview')) as unknown as ComponentType<
  ComponentProps<typeof import('./ClaimReview')['default']> & {onExportPdf?:()=>void;pdfPending?:boolean}
>

function useMeeting(batch?:Context){
  const key=batch?.selection
  const [state,set]=useState<MeetingState>()
  const [notice,warn]=useState(''),[saving,wait]=useState(false)
  const queue=useRef(Promise.resolve<string|undefined>(undefined))
  const stopped=useRef(false)
  useEffect(()=>{
    let active=true
    stopped.current=false
    set(undefined)
    if(!batch||!key)return ()=>{active=false}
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
    if(!batch||!key||!state||changing.current||!canReplace(state,s))return false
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
      warn(err instanceof Error?err.message:'未能同步保存，请在离开前下载副本。')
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

const staticMeta='石鼓南侧（165 个可判 463 m 森林小格 · 9 格持续下降）'
const staticS1='石鼓南侧的九处受灾林地中，五处已经完全恢复，四处仍在退化，说明本次干旱造成了持续性林损。'
const staticS2='5格首次达线，4格缺测未定。R16C11 已完全恢复。缺数据的四格肯定越来越糟。'
const staticS3='R16C10 的林地退化完全由本次干旱造成。'

export type MeetingDataStatus={loading:boolean;error?:JobError;onRetry:()=>void;reset?:()=>void}
export type MeetingProps={
  cx?:Context;dataStatus?:MeetingDataStatus;navigation:ReactNode
  onUnsaved:(message:string)=>void;onOpenYears?:()=>void
  pendingClaimDraft?:{id:number;text:string}|null;onConsumeClaimDraft?:()=>void
}

export default function Meeting({cx,dataStatus,navigation,onUnsaved,onOpenYears,pendingClaimDraft,onConsumeClaimDraft}:MeetingProps){
  const batch=cx?scoped(cx,{status:'drop'}):undefined
  const {state,update,notice,saving}=useMeeting(batch)
  const [stage,show]=useState<Stage>(()=>stages.find(([id])=>id===window.history.state?.meetingPanel)?.[0]??'claims')
  const panel=stage
  const [glossaryOpen,setGlossaryOpen]=useState(false)
  const [claimsStarted,setClaimsStarted]=useState(()=>Boolean(window.history.state?.claimsStarted))
  const [landingDraft,setLandingDraft]=useState('')
  const [pendingClaim,setPendingClaim]=useState('')
  const [quickDraft,setQuickDraft]=useState('')
  const [quickPending,setQuickPending]=useState<{id:number;text:string}|null>(null)
  const [pendingStaticAction,setPendingStaticAction]=useState<{text:string;submit:boolean}|null>(null)
  const [pdfPending,setPdfPending]=useState(false)
  const [pdfNotice,setPdfNotice]=useState('')
  const showClaimReview=claimsStarted||Boolean(state?.claims.rows.length)
  const hasBatch=Boolean(cx&&batch&&state)
  const landingMode=panel==='claims'&&(!hasBatch||(tIncluded(batch!.totals.included)&&!showClaimReview))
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
  const info=cx?.info
  const catalog=cx?.catalog
  const visible=cx?.visible??[]
  const selected=cx?.selected
  const view=cx?.view
  const total=info?.totals
  const t=batch?.totals
  const confirmedCount=visible.filter(cell=>cell.confirm!==null).length
  const unknownCount=visible.filter(cell=>cell.status==='unknown').length
  const isShigu=!info||info.runId===patrolRun
  const s1=isShigu?staticS1:(confirmedCount?`${confirmedCount}格已经完全恢复。`:'本批林格已经完全恢复。')
  const s2=isShigu?staticS2:(unknownCount?`缺测的${unknownCount}格肯定持续退化。`:'缺数据的林格肯定越来越糟。')
  const s3=isShigu?staticS3:`${unknownCount}格首次达线，${confirmedCount}格缺测未定。`
  const landingMeta=cx&&info&&total&&t?`${info.name}（${total.judged} 个可判 463 m 森林小格 · ${t.included} 格持续下降）`:staticMeta
  const focus=(cell:string,frame?:number)=>{
    if(!cx||!batch||!view)return
    const keep=visible.some(c=>c.id===cell)
    const compareCells=view.compareCells?.map(id=>id===cell&&selected?selected.id:id)
    cx.change({cell,compareCells,filter:keep?view.filter:batch.view.filter,...(frame!=null?{frame}:{})})
  }
  const current=cx?{...cx,choose:(cell:string)=>focus(cell)}:undefined
  const cited=cx&&batch&&view?{...batch,choose:(cell:string)=>focus(cell),change:(patch:Partial<typeof view>)=>{
    if(patch.patrol){cx.change({patrol:patch.patrol});return}
    if(patch.cell)focus(patch.cell,patch.frame)
    open('evidence')
  }}:undefined
  const warmedUp=useRef(false)
  useEffect(()=>{
    if(warmedUp.current||!cx||!batch||cx.info.runId!==patrolRun)return
    if(typeof navigator!=='undefined'&&navigator.onLine===false)return
    warmedUp.current=true
    let cancelled=false
    Promise.all([import('./ai-client.ts'),import('./claim-review.ts')]).then(([{isAiConfigured,warmupBriefExample},{checkClaims,demoDraft,sentenceEvidence}])=>{
      if(cancelled||!isAiConfigured())return
      const rows=checkClaims(batch,demoDraft)
      const ev=sentenceEvidence(batch,rows)
      const warmupSentence=rows.length?demoDraft.slice(rows[0].start,rows.at(-1)!.end):demoDraft
      void warmupBriefExample(warmupSentence,ev,cx.info.runId)
    }).catch(()=>{})
    return ()=>{cancelled=true}
  },[cx?.info.runId,Boolean(batch)])
  useEffect(()=>{
    if(!cx||!state||!pendingStaticAction)return
    const {text,submit}=pendingStaticAction
    setPendingStaticAction(null)
    if(submit){
      setQuickPending({id:Date.now(),text})
      setClaimsStarted(true)
      window.history.replaceState({...window.history.state,meetingPanel:'claims',claimsStarted:true},'')
    }
  },[cx,state,pendingStaticAction])
  function open(next:Stage){
    if(next==='evidence')setMobileMap(false)
    show(next)
    window.history.replaceState({...window.history.state,meetingPanel:next},'')
    requestAnimationFrame(()=>{
      const tab=document.getElementById('mt-stage-'+next)
      const target=tab?.offsetWidth?tab:document.getElementById('mt-stage-select')
      target?.focus({preventScroll:true})
      document.getElementById('mt-evidence')?.scrollIntoView({block:'start'})
    })
  }
  function startClaimsCheck(text:string){
    const chosen=text.trim()||s1
    setLandingDraft(chosen)
    if(!cx||!state){
      setPendingStaticAction({text:chosen,submit:true})
      return
    }
    setPendingStaticAction(null)
    setQuickPending({id:Date.now(),text:chosen})
    setClaimsStarted(true)
    window.history.replaceState({...window.history.state,meetingPanel:'claims',claimsStarted:true},'')
  }
  const canExportPdf=Boolean(cx&&cx.rows.length>0&&state&&batch)
  async function handleExportPdf(){
    if(!cx||!cx.rows.length||!state||!batch||pdfPending)return
    setPdfPending(true)
    setPdfNotice('')
    try{
      const [{downloadMeetingPdf},{reviewedText}]=await Promise.all([
        import('./meeting-pdf'),
        import('./claim-review'),
      ])
      const claims=state.claims
      const prior=claims.rows.flatMap(row=>row.external??[]).find(entry=>entry.id==='prior/R16C10')
      const priorDate=prior?.text.match(/与 (\d{4}-\d{2}-\d{2}) 两景/)?.[1]
      const review={
        done:claims.rows.filter(r=>r.decidedAt).length,
        total:claims.rows.length,
        pending:claims.rows.filter(r=>r.decision==='待审').length,
        needsEvidence:claims.rows.filter(r=>r.decision==='要求补证').length,
        adopted:new Set(claims.rows.filter(r=>r.ai?.accepted).map(r=>r.sentence)).size,
        calls:claims.attempts?.length??0,
        fallbacks:claims.attempts?.filter(a=>a.status==='回退').length??0,
        counter:prior
          ?prior.text.split('。')[0]+(priorDate?'（影像 '+priorDate+'）':'')+'。请核历史地表用途及巡护记录。'
          :'',
      }
      const filename=await downloadMeetingPdf(batch,{
        ...state,
        text:reviewedText(claims),
        review,
      })
      setPdfNotice('已导出文字层 PDF：'+filename)
    }catch(err){
      setPdfNotice(err instanceof Error?err.message:'PDF 导出失败，请重试。')
    }finally{
      setPdfPending(false)
    }
  }
  useEffect(()=>{
    if(!pendingClaimDraft)return
    if(view?.patrol)cx?.change({patrol:undefined})
    setClaimsStarted(true)
    open('claims')
  },[pendingClaimDraft?.id])
  useEffect(()=>{
    if(!cx||!info||!view)return
    const onDemo=(event:Event)=>{
      const step=(event as CustomEvent<string>).detail
      if(step==='baseline'){if(view.patrol)cx.change({patrol:undefined});open('evidence')}
      else if(step==='relapse'){const idx=info.frames.findIndex(f=>f.phase==='after'&&f.step===3);cx.change({patrol:undefined,cell:'R16C11',...(idx>=0?{frame:idx}:{})});open('evidence')}
      else if(step==='claims'){if(view.patrol)cx.change({patrol:undefined});setClaimsStarted(true);open('claims')}
    }
    window.addEventListener('jinsha-demo-step',onDemo)
    return ()=>window.removeEventListener('jinsha-demo-step',onDemo)
  },[cx,info?.frames,view?.patrol])
  function selectStage(next:Stage){
    if(view?.patrol)cx?.change({patrol:undefined})
    open(next)
  }
  function exportRows(scope:Context,label:string){
    if(!info)return
    void import('./RecoveryTable').then(({download,exportCells})=>{
      download(label+'-'+scope.visible.length+'格-'+info.runId.slice(0,10)+'.csv',exportCells(scope),'text/csv')
    })
  }
  const stageNav=<nav className="mt-stages" aria-label="会审环节">
    <select id="mt-stage-select" aria-label="切换会审环节" value={panel} onChange={e=>selectStage(e.target.value as Stage)}>
      {stages.map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select>
    {stages.map(([id,label])=>{
      const Icon=stepInfo[id][0]
      return <button key={id} type="button" id={'mt-stage-'+id} aria-pressed={panel===id}
        onClick={()=>selectStage(id)}><Icon/>{label}</button>
    })}
  </nav>
  return <div className="meeting" id="mt-evidence" data-landing={landingMode||undefined}>
    <GlossaryModal open={glossaryOpen} onClose={()=>setGlossaryOpen(false)}/>
    <header className="mt-head">
      <div>
        <h2>森林会审</h2>
        {!landingMode&&cx&&info&&catalog&&total&&t&&<>
          <select aria-label="切换会审事件" value={info.runId} onChange={e=>{
            const target=catalog.primary.find(p=>p.runId===e.target.value)
            if(target&&window.confirm(info.name+' '+eventText(info.event)+' → '+target.name+' '+eventText(target)+'。保留已保存的会审和筛选，浏览器返回可恢复。未保存表单将关闭。')){
              cx.change({...meetingView(target.runId),patrol:undefined,cell:undefined,frame:undefined,zoom:undefined,panX:undefined,panY:undefined,review:undefined},true)
            }
          }}>
            {!catalog.primary.some(p=>p.runId===info.runId)&&<option value={info.runId}>{info.name} · {eventText(info.event)}</option>}
            {catalog.primary.map(p=><option key={p.runId} value={p.runId}>{p.name} · {eventText(p)}</option>)}
          </select>
          <div className="mt-context">
            <span>{total.judged} / {total.included} 个森林小格可判（{total.included-total.judged} 格缺测排除） · 数据截至 {studyWindow.to} 年</span>
            <button type="button" onClick={()=>setGlossaryOpen(true)}><BookOpen size={14}/> 术语表</button>
            <button data-return="mt-years" onClick={()=>cx.change({page:'years',trendStation:info.spec.area,trendYear:studyWindow.to,trendBase:studyWindow.from,
              trendScope:'station',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)}>
              {windowLabel} 站点变化
            </button>
          </div>
        </>}
      </div>
      {(landingMode||!cx||!total||!t)?stageNav:<>
        <dl className="mt-stats">
          <div title="事件期间拥有足够有效观测的 463 m 森林小格数"><dt>可判林格</dt><dd>{total.judged}<small> / {total.included}</small></dd></div>
          <div title="事件期间 NDVI 同季偏差连续两期 ≤ −0.03"><dt>持续下降批</dt><dd>{t.included}</dd></div>
          <div title="随访期间连续两期偏差 ≥ −0.02 首次回到参考线附近"><dt>首次达线</dt><dd>{t.confirmed}<small> / {t.included}</small></dd></div>
          <div title="随访期因云雪质量掩膜缺测暂无法判定"><dt>缺测未定</dt><dd>{t.statuses.unknown}</dd></div>
        </dl>
        {navigation}
      </>}
    </header>
    {dataStatus?.error&&<div className="mt-alert mt-data-alert" role="alert">
      <div className="mt-row">
        <strong>{dataStatus.error.status===409?'版本不一致':dataStatus.error.status===403?'访问权限受限':'暂时无法读取'}</strong>
        <span>{dataStatus.error.message}</span>
      </div>
      <div className="mt-row">
        <button type="button" onClick={dataStatus.onRetry}>重新载入</button>
        <button type="button" onClick={dataStatus.onRetry}>重试</button>
        {dataStatus.reset&&<button type="button" onClick={dataStatus.reset}>恢复主试验</button>}
      </div>
    </div>}
    {!landingMode&&cx&&info&&batch&&t&&t.included>0&&panel!=='claims'&&<div className="mt-summary">
      <div className="mt-summary-intro">
        <strong>贴一句话，对照森林小格绿度证据核查有没有说过头</strong>
        <p>{info.name} 持续下降批共 {t.included} 个森林小格（约 463 m），其中 {outcomeText(batch.visible)}。</p>
      </div>
      <form className="mt-quick-check" onSubmit={e=>{
        e.preventDefault()
        startClaimsCheck(quickDraft.trim()||'5格已经完全恢复，4格仍在退化。')
        open('claims')
      }}>
        <textarea aria-label="快速简报输入" rows={2} maxLength={600} value={quickDraft} onChange={e=>setQuickDraft(e.target.value)}
          placeholder="贴一句要核对的生态简报，例如：5格已经完全恢复，4格仍在退化。"/>
        <div className="mt-quick-actions">
          <button type="submit" className="rg-primary">立即核查</button>
          <button type="button" onClick={()=>{setQuickDraft('5格已经完全恢复，4格仍在退化。')}}>填入示例句</button>
        </div>
      </form>
    </div>}
    {!landingMode&&cx&&view&&t&&t.included>0&&<div className="mt-toolbar">
      {stageNav}
      {panel==='claims'?<div className="mt-counts">
        <span className="mt-scope">整批 {t.included} 格 · 不受清单筛选影响</span>
        {pdfNotice&&<small className="mt-pdf-status" role="status">{pdfNotice}</small>}
        {showClaimReview&&<button type="button" disabled={!canExportPdf||pdfPending}
          title={!cx.rows.length?'正在载入事件资料…':'导出带文字层的 4–5 页会审简报 PDF'}
          onClick={()=>void handleExportPdf()}>
          <Download size={15}/> {pdfPending?'正在生成 PDF…':'导出 PDF'}
        </button>}
        <button type="button" onClick={()=>selectStage('evidence')}><Layers size={15}/> 查看林格地图</button>
      </div>:
        <div className="mt-counts">
          <button disabled={!visible.length} onClick={()=>exportRows(cx,'当前')}><Download/>导出清单</button>
          <select aria-label="筛选持续下降的林格" value={view.filter.status??'drop'}
            onChange={e=>cx.change({filter:{status:e.target.value as 'drop'|'confirmed'|'unknown'},cell:undefined})}>
            <option value="drop">本次复核 · {t.included} 格</option>
            <option value="confirmed">随访首达 · {t.confirmed} 格</option>
            <option value="unknown">未定 · {t.statuses.unknown} 格</option>
          </select>
          {selected&&<button type="button" className="mt-mobile-switch" onClick={()=>setMobileMap(!mobileMap)}>
            {mobileMap?'逐期读数':'林格地图'}
          </button>}
          {view.filter.search&&<button aria-label="清除格号筛选" onClick={()=>cx.change({filter:{...view.filter,search:undefined}})}>{view.filter.search}<X/></button>}
        </div>}
    </div>}
    {notice&&<p className="mt-alert" role="status">{notice}</p>}
    {cx&&total&&t&&!t.included?<section className="rg-empty rg-surface">
      <h3>{total.judged?'本次事件未检出持续下降林格':'本次事件缺少可判断持续下降的林格'}</h3>
      <p>{total.judged?total.judged+' 个可判林格中，无一符合连续两期偏差 ≤ −'+info!.spec.drop+' 的条件。':'当前样区的有效观测不足。'}
        未生成复核任务，不能据此判断森林没有受到影响。</p>
      <div className="mt-row">
        <button disabled={!total.included} onClick={()=>exportRows(scoped(cx,{}),'全事件')}>导出全事件 {total.included} 格</button>
      </div>
    </section>:<>
      {landingMode&&<section className="mt-landing rg-surface" aria-label="简报核查入口">
        <section className="mt-decade-strip" aria-label="2015至2025年流域十年结论">
          <div className="mt-decade-head">
            <div>
              <strong>2015—2025 金沙江流域这十年怎么样？</strong>
              <span>20 站档案、三期遥感与石鼓偏干样本同屏摘要（不同尺度分开统计，不混同）</span>
            </div>
            <button type="button" className="mt-decade-link" onClick={()=>{
              if(onOpenYears)onOpenYears()
              else cx?.change({page:'years',trendStation:info?.spec.area??'shigu',trendYear:studyWindow.to,trendBase:studyWindow.from,
                trendScope:'all',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)
            }}>查看 20 站历年地图 →</button>
          </div>
          <div className="mt-decade-cards">
            <article>
              <small>20 站植被绿度 NDVI（7/27 子流域）</small>
              <b>0.541 → 0.536</b>
              <span>十年首尾 −0.0055 · 后三年较前三年 −0.0128（同向略降）</span>
            </article>
            <article>
              <small>全流域遥感 RSEI（共同覆盖 75.0%）</small>
              <b>0.501 → 0.538 → 0.500</b>
              <span>2015→2020 升、2020→2025 回落（十年首尾近持平 −0.0001）</span>
            </article>
            <article>
              <small>气候与石鼓偏干样本（463 m 林格）</small>
              <b>均温阶段 +0.60 ℃ · 9 格持续降绿</b>
              <span>降水/EEI 首尾与阶段反向；石鼓 165/173 可判（5 首达线 / 4 未定）</span>
            </article>
          </div>
        </section>
        <div className="mt-landing-head">
          <p className="mt-landing-prop">贴一段生态简报，30 秒查出哪句没证据</p>
          <p className="mt-landing-meta">当前样区：{landingMeta}· 本地规则 0 Token 断网即用</p>
        </div>
        <form className="mt-landing-form" onSubmit={e=>{
          e.preventDefault()
          startClaimsCheck(landingDraft)
        }}>
          <textarea aria-label="待审原文" rows={4} maxLength={600} value={landingDraft} onChange={e=>setLandingDraft(e.target.value)}
            onKeyDown={e=>{
              if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){
                e.preventDefault()
                startClaimsCheck(landingDraft)
              }
            }}
            placeholder="贴一段脱敏生态简报，或点击下方示例直接核查…"/>
          <div className="mt-landing-actions">
            <span className="mt-landing-counter">{landingDraft.length} / 600 字</span>
            <span className="mt-shortcut-hint" aria-hidden="true"><kbd className="obs-kbd">Ctrl</kbd><span>+</span><kbd className="obs-kbd">Enter</kbd><span>快速核查</span></span>
            <button type="submit" className="rg-primary">逐句核查</button>
          </div>
        </form>
        {pendingStaticAction?.submit&&<p className="mt-landing-pending" role="status">已暂存待审原文，正在载入石鼓林格资料，完成后自动展开逐句核查结果…</p>}
        <div className="mt-landing-samples" role="group" aria-label="示例简报">
          <button type="button" aria-label="示例 1 · 夸大恢复" onClick={()=>startClaimsCheck(s1)}><strong>示例 1 · 夸大恢复</strong><span className="mt-sample-preview" aria-hidden="true">{s1}</span></button>
          <button type="button" aria-label="示例 2 · 缺测臆断" onClick={()=>startClaimsCheck(s2)}><strong>示例 2 · 缺测臆断</strong><span className="mt-sample-preview" aria-hidden="true">{s2}</span></button>
          <button type="button" aria-label={isShigu?'示例 3 · 单因归因':'示例 3 · 数量写反'} onClick={()=>startClaimsCheck(s3)}><strong>{isShigu?'示例 3 · 单因归因':'示例 3 · 数量写反'}</strong><span className="mt-sample-preview" aria-hidden="true">{s3}</span></button>
        </div>
      </section>}
      {panel==='evidence'&&!hasBatch&&!dataStatus?.error&&<section className="rg-surface mt-evidence-loading" role="status">
        <p>正在载入林格地图与逐期绿度读数…</p>
      </section>}
      {state&&current&&batch&&cited&&<>
        <div hidden={panel!=='evidence'} className="mt-observations">
          {panel==='evidence'&&<Suspense fallback={<section className="rg-surface mt-evidence-loading" role="status"><p>正在载入林格地图与逐期绿度读数…</p></section>}>
            <MeetingEvidence mobileMap={mobileMap} cx={current} batch={batch} ledger={state.ledger} edit={()=>open('claims')}/>
          </Suspense>}
        </div>
        {showClaimReview&&<div id="mt-work" hidden={panel!=='claims'}>
          <small role="status">{pending||(notice?'未同步':saving?'保存中…':'会审记录保存在当前浏览器，换设备或清缓存会丢，留档请导出 PDF')}</small>
          <Suspense fallback={<p>正在打开简报核查…</p>}>
            <fieldset disabled={!!state.issued}><ClaimReview cx={cited} state={state.claims} onPending={setPendingClaim}
              revisionLocked={saving||!!notice||!!pending} onChange={claims=>update({...state,claims})}
              onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
              pendingDraft={quickPending??pendingClaimDraft} onConsumeDraft={()=>{setQuickPending(null);onConsumeClaimDraft?.()}}
              onExportPdf={canExportPdf?()=>void handleExportPdf():undefined} pdfPending={pdfPending}/></fieldset>
          </Suspense>
        </div>}
      </>}
    </>}
  </div>
}
function tIncluded(count:number){return count>0}
