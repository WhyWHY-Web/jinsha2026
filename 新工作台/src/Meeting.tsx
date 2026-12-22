import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {Download,FileText,Search,X,Layers,List,BookOpen,FilePenLine,Send,Trees} from 'lucide-react'
import {useNavGuide} from './Aurora'
import {deltaLabel,eventText,type Context} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {download,exportCells} from './RecoveryTable'
import MeetingEvidence,{outcome} from './MeetingEvidence'
import {canIssue,initialClaims,reviewedText} from './claim-review.ts'
import {ledgerReady,taskLabel} from './review-ledger.ts'
import {archives,canReplace,readBatch,ready,scoped,startMeeting,storeBatch,validateState,verifyHandoff,type MeetingState} from './meeting-state.ts'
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
    readBatch(key).then(saved=>{
      if(!active)return
      if(saved)validateState(batch,saved.state)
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

const stages=[['evidence','林格证据'],['list','复核清单'],['ledger','会审台账'],['claims','逐句审稿'],['delivery','签发交接']] as const
const stepInfo={
  evidence:[Layers,'点选地图上的林格，逐期查看绿度与往年同期的差值，也可以选另一格对比。'],
  list:[List,'对照每格的事件期偏差和随访结果。点击格号可在地图上定位。'],
  ledger:[BookOpen,'领取复核任务，逐格记录核查依据和独立复核意见。'],
  claims:[FilePenLine,'逐句核对报告中的数值和结论，标出证据不足的表述并记录修改理由。'],
  delivery:[Send,'复核通过后，填写负责人和接收人，签发并打包本批会审材料。'],
  patrol:[Trees,'出发前对照玉龙县样区的四期卫星影像，确定现场要核查的位置和变化。']
} as const
type Stage=(typeof stages)[number][0]
function Delivery({cx,state,update,locked,pending,resume}:{
  cx:Context;state:MeetingState;update:(s:MeetingState,archive?:boolean)=>Promise<boolean>
  locked:boolean;pending:string;resume:()=>void
}){
  const [feedback,note]=useState(''),[busy,wait]=useState(false)
  const [previewed,preview]=useState<{incoming:MeetingState;original:MeetingState}>()
  const incoming=previewed?.original===state?previewed.incoming:undefined
  useEffect(()=>{
    if(previewed&&previewed.original!==state){
      preview(undefined)
      note('本机记录已有更改，请重新选择文件并核对差异。')
    }
  },[previewed,state])
  const [history,list]=useState<MeetingState[]>([])
  const {claims,ledger,issued,signer,recipient}=state
  async function save(zip:boolean,version=state){
    note('');wait(true)
    try{
      const {exportMeeting}=await import('./meeting-export')
      await exportMeeting(cx,version,zip)
      note('已生成 V'+version.revision+(version.issued?' 签发版':' 待审稿')+' · '+cx.visible.length+' 格。请核对文件及脱敏情况。')
    }catch(e){note(e instanceof Error?e.message:'生成失败，请重试。')}
    finally{wait(false)}
  }
  async function load(file:File){
    preview(undefined);wait(true);note('')
    try{
      if(file.size>12_000_000)throw Error('文件过大，请选择包内的 meeting.json。')
      const {observations}=await import('./meeting-export')
      const imported=await verifyHandoff(cx,await file.text(),(await observations(cx)).digest)
      if(!canReplace(state,imported))throw Error('不能用同号或更早的交接文件覆盖已签发版，也不能回退版本。')
      preview({incoming:imported,original:state})
    }catch(e){note(e instanceof Error?e.message:'交接文件无法读取。')}
    finally{wait(false)}
  }
  const diff=incoming?.ledger.tasks.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(ledger.tasks[i]))
  return <section id="mt-delivery" className="mt-delivery rg-surface">
    <div className="mt-row"><h2>签发与交接</h2><strong>V{state.revision} · {issued?'已签发 '+issued.slice(0,10):'待审稿'}</strong></div>
    {pending&&<div role="status" className="mt-alert mt-row">
      <span>{pending}，处理完再导出、签发或导入。</span><button onClick={resume}>返回处理</button>
    </div>}
    <p>{reviewedText(claims)||'请逐句核对原文，保存人工意见后在这里查看修订稿。'}</p>
    <div className="mt-row">
      <label>负责人 <input disabled={!!issued} value={signer} maxLength={50} onChange={e=>update({...state,signer:e.target.value})}/></label>
      <label>接收人 <input disabled={!!issued} value={recipient} maxLength={50} onChange={e=>update({...state,recipient:e.target.value})}/></label>
      {!issued?<button disabled={busy||locked||!ready(cx,state)} onClick={()=>{
        if(window.confirm('确认已由第二人核查范围、措辞、证据及脱敏情况？签发后冻结本版。'))update({...state,issued:new Date().toISOString()})
      }}>确认签发</button>:<button disabled={locked||busy} onClick={()=>{
        if(!window.confirm('保留原签发版归档，新建一版并重新核对全部任务与原文？'))return
        const next=startMeeting(cx)
        update({...next,revision:state.revision+1,recipient,claims:{...initialClaims(cx),draft:reviewedText(claims).slice(0,600)},
          ledger:{...ledger,tasks:ledger.tasks.map(t=>({...t,stage:'草稿' as const,revision:0,decisions:[],updatedAt:''}))}},true)
      }}>另起修订版</button>}
    </div>
    <small>{ledgerReady(ledger)?'任务已通过':'待完成任务和独立复核'} · {canIssue(cx,claims)?'人工逐句意见齐全':'尚有待审或需补证的原句'}。本机保存，签发记录不能替代本人签字。</small>
    <div className="mt-row">
      <button disabled={busy||!!pending} onClick={()=>void save(false)}><FileText/>一页简报 PDF</button>
      <button disabled={busy||!!pending} className="rg-primary" onClick={()=>void save(true)}><Download/>下载{issued?'签发版':'待审稿'}交接包</button>
      <label>导入 meeting.json <input type="file" accept=".json" disabled={busy||locked} onChange={e=>{
        const file=e.target.files?.[0];if(file)void load(file);e.target.value=''
      }}/></label>
    </div>
    <small>交接包含整批简报、台账、17 列空模板、判据、复算数据、审稿与试用表。请先保存任务，导入时选择解压后的 meeting.json。</small>
    <div className="mt-row">
      <button disabled={busy} onClick={async()=>{
        try{const old=await archives(cx.selection);list(old);note('已归档 '+old.length+' 份。')}
        catch{note('无法读取浏览器归档。')}
      }}>查看历史归档</button>
      {history.map((s,i)=><button key={i} disabled={busy} onClick={()=>void save(true,s)}>
        下载 V{s.revision} · {s.issued?s.issued.slice(0,10)+' 签发':'待审'} · {s.recipient||'未填接收人'}
      </button>)}
    </div>
    {(busy||feedback)&&<p role="status">{busy?'正在核对文件…':feedback}</p>}
    {incoming&&<div className="mt-import">
      <p>已核对运行号、资料版本及 {cx.visible.length} 格的逐期观测和缺口。导入 V{incoming.revision} {incoming.issued?'签发版':'待审稿'} 将替换本页版本。</p>
      <p>任务差异 {diff?.map(t=>t.cellId+' V'+ledger.tasks.find(r=>r.key===t.key)?.revision+' → V'+t.revision).join('、')||'无'} ·
        {JSON.stringify(incoming.claims)===JSON.stringify(claims)?'审稿相同':'审稿有变化'} · 接收人 {incoming.recipient||'未填'}</p>
      <button disabled={locked||busy} onClick={async()=>{
        const ok=await update(incoming,true)
        preview(undefined)
        note(ok?'已重建交接版本，原有浏览器存档保留。':'未能写入，当前版本未替换。')
      }}>归档本地版并导入</button>
      <button onClick={()=>preview(undefined)}>取消</button>
    </div>}
  </section>
}

export default function Meeting({cx,navigation,onUnsaved}:{cx:Context;navigation:ReactNode;onUnsaved:(message:string)=>void}){
  const {info,catalog,visible,selected,view,change}=cx
  const batch=scoped(cx,{status:'drop'})
  const {state,update,notice,saving}=useMeeting(batch)
  const [stage,show]=useState<Stage>(()=>stages.find(([id])=>id===window.history.state?.meetingPanel)?.[0]??'evidence')
  const patrolAvailable=info.runId===patrolRun
  const panel=patrolAvailable&&view.patrol?'patrol':stage
  const [visited,visit]=useState({claims:panel==='claims',ledger:panel==='ledger'})
  const [pendingCell,setPendingCell]=useState<string>()
  const [pendingClaim,setPendingClaim]=useState('')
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
    if(patch.cell)focus(patch.cell,patch.frame)
    open('evidence')
  }}
  function open(next:Stage){
    if(next==='evidence')setMobileMap(false)
    if(next==='ledger'||next==='claims')visit(current=>({...current,[next]:true}))
    show(next)
    window.history.replaceState({...window.history.state,meetingPanel:next},'')
    requestAnimationFrame(()=>{
      const tab=document.getElementById('mt-stage-'+next)
      const target=tab?.offsetWidth?tab:document.getElementById('mt-stage-select')
      target?.focus({preventScroll:true})
      document.getElementById('mt-evidence')?.scrollIntoView({block:'start'})
    })
  }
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
        <div><dt>可判林格</dt><dd>{total.judged}<small> / {total.included}</small></dd></div>
        <div><dt>持续下降</dt><dd>{t.included}</dd></div>
        <div><dt>首次达线</dt><dd>{t.confirmed}</dd></div>
        <div><dt>缺测未定</dt><dd>{t.statuses.unknown}</dd></div>
      </dl>
      {navigation}
    </header>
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
        <div><h2>玉龙县巡林预查 · 先查 R16C10 北侧亮带</h2>
          <p>亮带在偏干前已有迹象。拟对接玉龙县林长办，核界后再查两格三处。</p></div>
        <button type="button" onClick={()=>change({patrol:undefined})}>收起样区</button>
      </div>
      <Suspense fallback={<p role="status">正在打开四景影像与核查单…</p>}>
        <Patrol cx={batch} locate={(cell,frame)=>{
          change({patrol:undefined,cell,frame,filter:{status:'drop'}})
          open('evidence')
        }}/>
      </Suspense>
    </section>}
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
        {visited.claims&&<div hidden={panel!=='claims'}><Suspense fallback={<p>正在打开审稿记录…</p>}>
          <fieldset disabled={!!state.issued}><ClaimReview key={epoch} cx={cited} state={state.claims} onPending={setPendingClaim} onChange={claims=>update({...state,claims})}/></fieldset>
        </Suspense></div>}
      </div>
      <div hidden={panel!=='delivery'}>
        <Delivery cx={batch} state={state} locked={saving||!!notice||!!pending} pending={pending} resume={resume} update={async(s,archive)=>{
          const ok=await update(s,archive)
          if(ok&&archive)reset(n=>n+1)
          return ok
        }}/>
      </div>
    </>}
  </div>
}
