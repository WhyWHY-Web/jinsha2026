import {Component,lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react'
import {BookOpen,CalendarRange,ChartNoAxesCombined,Check,ChevronDown,ChevronRight,CircleHelp,ClipboardCheck,Download,GripVertical,Layers,MapPin,MapPinned,PanelTop,RotateCcw,Settings2,SlidersHorizontal,Sparkles,Trees,X} from 'lucide-react'
import {faces,filterQuery,forestNames,qaNames,rainRules,selectCells,statusNames,summarize} from '../server/recovery-common.ts'
import {referenceLabel,studyYears,studyWindow,windowLabel} from '../server/study-window.ts'
import type {AreaInfo,Catalog,EventBook,Filter,ResultCell,RunInfo,StudySpec} from '../server/recovery-types.ts'
import {newStudy,type ChangeView,type StudyView} from './recovery-view.ts'
import {eventText,filterLabel,message,readRecovery,root,soilLabel,stageNote,useRecovery,type Context,type GridList,type JobError} from './recovery-data.ts'
import {RecoveryMap} from './RecoveryMap'
import {Feedback,Modal,RecoveryEvidence} from './RecoveryEvidence'
import {GridTable} from './RecoveryTable'
import './recovery.css'
import {Orbit} from 'lucide-react'
import type {MapConfig} from './data'
const Years=lazy(()=>import('./YearExplorer'))
const Studies=lazy(()=>import('./RecoveryStudies'))
const Reviews=lazy(()=>import('./FieldReview'))
const Report=lazy(()=>import('./RecoveryReport'))

type Props={view:StudyView;update:(next:StudyView)=>void;map?:MapConfig
  onExit:(view:'study'|'map'|'charts',study?:'overview'|'test')=>void
  onAssess:()=>void;onMonitor:()=>void;onClimate:()=>void
  onData:(tab:'algorithms'|'sources')=>void;onAssistant:()=>void}
const tabs=[
  ['map','空间证据',MapPinned],['years','历年变化',Orbit],['events','事件库',CalendarRange],['groups','分组对照',Layers],
  ['validation','历史验证',ChartNoAxesCombined],['reviews','复核清单',ClipboardCheck],['report','方法与导出',BookOpen],
] as const

class MapFallback extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?<section className="rg-surface rg-empty">地图加载失败，仍可从明细表查阅逐格证据。
    <button onClick={()=>this.setState({failed:false})}>重试地图</button></section>:this.props.children}
}
function Split({cx}:{cx:Context}){
  const [width,set]=useState(58)
  const [playing,play]=useState(false)
  const box=useRef<HTMLDivElement>(null)
  const adjust=(n:number)=>set(Math.min(67,Math.max(42,n)))
  return <div ref={box} className="rg-split" style={{'--ratio':width+'%'} as CSSProperties}>
    <MapFallback><RecoveryMap cx={cx} playing={playing} play={play}/></MapFallback>
    <div className="rg-divider" role="separator" aria-label="调整地图宽度" aria-orientation="vertical" aria-valuemin={42} aria-valuemax={67} aria-valuenow={width}
      tabIndex={0} onDoubleClick={()=>set(58)}
      onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e=>{
        if(!e.currentTarget.hasPointerCapture(e.pointerId))return
        const {left,width}=box.current!.getBoundingClientRect()
        adjust(Math.round(100*(e.clientX-left)/width))
      }} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
        e.preventDefault();adjust(e.key==='Home'?42:e.key==='End'?67:width+(e.key==='ArrowRight'?2:-2))
      }}}><GripVertical/></div>
    <RecoveryEvidence cx={cx} pause={()=>play(false)}/>
  </div>
}

function Criteria({cx,meta,close}:{cx:Context;meta:AreaInfo;close:()=>void}){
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

function briefPeriod(id:string){
  const [start,end]=id.split('_')
  return start.slice(0,4)===end.slice(0,4)
    ?start.slice(0,4)+' 年 '+Number(start.slice(5))+'–'+Number(end.slice(5))+' 月'
    :start.replace('-','.')+' – '+end.replace('-','.')
}
function Filters({cx,criteria}:{cx:Context;criteria:()=>void}){
  const {catalog,info,change,view,switchRun}=cx
  const {spec}=info,meta=catalog.areas.find(a=>a.area===spec.area)!
  const [expanded,expand]=useState(false)
  const f=view.filter,b=f.boundary??2500
  const changed=!!filterQuery(f).size
  const ready=meta.choices.filter(c=>c.spec.rain===spec.rain&&c.spec.index==='NDVI'&&c.spec.qa==='standard'&&c.spec.drop===.03&&
    c.spec.tolerance===.02&&!c.spec.lag&&c.spec.mask==='baseline')
  const select=(values:Partial<Filter>)=>change({filter:{...f,...values},cell:undefined,review:undefined})
  const alternatives=meta.choices.filter(c=>c.spec.eventId===spec.eventId&&c.spec.rain===spec.rain&&
    Object.entries(spec).every(([k,v])=>k==='index'||c.spec[k as keyof StudySpec]===v))
  const advanced=spec.rain!=='p20'||spec.mask!=='baseline'||spec.drop!==.03||spec.tolerance!==.02||spec.qa!=='standard'||spec.lag===1
  return <>
    <div className={'rg-filters'+(expanded?' expanded':'')}>
      <label className="rg-place"><MapPin aria-hidden="true"/><select aria-label="研究样区" value={spec.area} onChange={e=>switchRun(catalog.areas.find(a=>a.area===e.target.value)!.defaultRun)}>
        {catalog.areas.map(a=><option key={a.area} value={a.area}>{a.name}</option>)}</select></label>
      <label className="rg-period"><CalendarRange aria-hidden="true"/><select aria-label="相对偏干事件" value={spec.eventId} onChange={e=>{
        const selected=ready.find(c=>c.spec.eventId===e.target.value)!
        const same=meta.choices.find(c=>c.spec.eventId===e.target.value&&Object.entries(spec).every(([k,v])=>k==='eventId'||c.spec[k as keyof StudySpec]===v))
        switchRun(same?.runId??selected.runId)
      }}>{ready.map(c=><option key={c.runId} value={c.spec.eventId}>{briefPeriod(c.spec.eventId)}</option>)}</select></label>
      <button className="rg-mobile-filter" onClick={()=>expand(!expanded)} aria-expanded={expanded}><SlidersHorizontal/>{expanded?'收起':'筛选'}{changed?' · 已选':''}</button>
      <label data-filtered={spec.index!=='NDVI'}><select aria-label="植被指数" value={info.runId} onChange={e=>switchRun(e.target.value)}>
        {!alternatives.some(c=>c.runId===info.runId)&&<option value={info.runId}>{spec.index}</option>}
        {alternatives.map(c=><option key={c.runId} value={c.runId}>{c.spec.index}</option>)}</select></label>
      <label data-filtered={!!f.altitude}><select aria-label="海拔" value={f.altitude??''} onChange={e=>select({altitude:e.target.value as Filter['altitude']||undefined})}>
        <option value="">全部海拔</option><option value="low">&lt; {b} m</option><option value="high">≥ {b} m</option></select></label>
      <label data-filtered={!!f.face}><select aria-label="坡向" value={f.face??''} onChange={e=>select({face:e.target.value as Filter['face']||undefined})}>
        <option value="">全部坡向</option>{faces.map(f=><option key={f} value={f}>{f==='东西'?'偏东或偏西':f}</option>)}</select></label>
      <label data-filtered={!!f.soil}><select aria-label="表土黏粒" value={f.soil??''} onChange={e=>select({soil:e.target.value as Filter['soil']||undefined})}>
        <option value="">表土黏粒</option>{Object.entries(soilLabel).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label data-filtered={!!f.status}><select aria-label="结局" value={f.status??''} onChange={e=>select({status:e.target.value as Filter['status']||undefined})}>
        <option value="">全部结局</option><option value="judged">事件可判</option><option value="drop">持续下降</option>
        {Object.entries(statusNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <button onClick={criteria} className={'rg-rules'+(advanced?' rg-on':'')}><Settings2/>{advanced?'对照判据':'高级判据'}</button>
      <button aria-label="重置筛选" title="重置筛选" disabled={!changed} onClick={()=>change({filter:{},cell:undefined})}><RotateCcw/></button>
    </div>
    {(advanced||f.bbox||f.forestType||f.rainId!=null||f.search)&&<div className="rg-filter-tags">
      {advanced?<button onClick={criteria}>{rainRules[spec.rain]} · {qaNames[spec.qa]} · {spec.mask==='stable'?'稳定林地':'事前林地'} · 下降 −{spec.drop} / 回升 −{spec.tolerance} · 延迟 {spec.lag} 期</button>:null}
      {f.bbox&&<button onClick={()=>select({bbox:undefined})}>地图框选 <X/></button>}
      {f.rainId!=null&&<button onClick={()=>select({rainId:undefined})}>雨格 {f.rainId}<X/></button>}
      {f.forestType&&<button onClick={()=>select({forestType:undefined})}>{forestNames[f.forestType]}<X/></button>}
      {f.search&&<button onClick={()=>select({search:undefined})}>{f.search}<X/></button>}
    </div>}
  </>
}

function StudyCounts({cx}:{cx:Context}){
  const {totals:t,view,info,change}=cx
  const [open,setOpen]=useState(false)
  const stages=[['纳入',t.included],['可判',t.judged],['持续下降',t.declined],['确认回升',t.confirmed]] as const
  return <>
    <div className="rg-kpis" aria-label="当前筛选统计">
      <div>{stages.map(([label,n],i)=><span key={label}>{i>0&&<ChevronRight aria-hidden="true"/>}{label}<b>{n}</b>格</span>)}</div>
      <span>{t.rain} 个雨量格 · {t.soils} 个土点</span>
      <button className="rg-reason" onClick={()=>setOpen(true)} title="查看分母与判定依据" aria-haspopup="dialog">
        <CircleHelp/>{stageNote(t)}<ChevronRight/>
      </button>
    </div>
    {open&&<Modal title="这些林格如何判定" close={()=>setOpen(false)}>
      <p>{info.name} · {eventText(info.event)} · {info.spec.index} · {filterLabel(view.filter)}</p>
      <div className="rg-funnel">{stages.map(([label,n],i)=><div key={label}>
        <span>{label}</span><div><i style={{width:(t.included?100*n/t.included:0)+'%'}}/></div>
        <strong>{n} 格</strong>
        <small>{i===0?'当前筛选范围':i===1?'事件资料足够':i===2?'连续两期 ≤ −'+info.spec.drop:'连续两期 ≥ −'+info.spec.tolerance}</small>
      </div>)}</div>
      <p className="rg-explain">{stageNote(t)}。{t.declined>0?'回升以持续下降的 '+t.declined+' 格为分母，其中 '+t.statuses.unknown+' 格因随访缺测无法判定。':'没有回升时间的估计分母。'}</p>
      <h3>结局明细</h3>
      <div className="rg-outcomes">{Object.entries(statusNames).map(([key,label])=>{
        const status=key as keyof typeof statusNames,n=t.statuses[status]
        return <button key={status} disabled={!n} onClick={()=>{
          setOpen(false);change({page:'map',filter:{...view.filter,status},cell:undefined,review:undefined},true)
        }}>{label}<strong>{n} 格</strong><ChevronRight/></button>
      })}</div>
      <p className="rg-muted">点选有样本的结局可定位到地图。共享雨量格的林格不能当作独立的降水观测。</p>
    </Modal>}
  </>
}

function chooseFirst(cells:ResultCell[]){
  return cells.find(c=>c.confirm!==null)??cells.filter(c=>c.decline!==null).sort((a,b)=>b.valid-a.valid||a.id.localeCompare(b.id))[0]??
    cells.find(c=>c.impact!==null)??cells[0]
}

export default function RecoveryWorkspace({view,update,onExit,onData,onAssistant,onAssess,onMonitor,onClimate,map}:Props){
  const years=view.page==='years'
  const [revision,refresh]=useState(0)
  const [advanced,toggle]=useState(false)
  const scroller=useRef<HTMLDivElement>(null)
  const retry=()=>refresh(n=>n+1)
  const catalogResponse=useRecovery<Catalog>('/api/recovery/catalog',undefined,revision)
  const catalog=catalogResponse.value
  const id=years?undefined:view.runId??catalog?.areas[0]?.defaultRun
  const infoResponse=useRecovery<RunInfo>(id?root(id):null,id,revision)
  const info=infoResponse.value
  const listResponse=useRecovery<GridList>(id&&view.runId?root(id)+'/cells?limit=500':info?root(info.runId)+'/cells?limit=500':null,id,revision)
  const rows=listResponse.value?.cells
  const visible=useMemo(()=>rows?selectCells(rows,view.filter):[],[rows,view.filter])
  const totals=useMemo(()=>summarize(visible),[visible])
  const selected=useMemo(()=>visible.find(c=>c.id===view.cell)??chooseFirst(visible),[visible,view.cell])
  const frame=info?Math.max(0,Math.min(info.frames.length-1,view.frame??info.frames.map(p=>p.phase).lastIndexOf('event'))):0
  const meta=catalog?.areas.find(a=>a.area===info?.spec.area)
  const stale=catalog&&info&&(meta?.version!==info.spec.version||catalog.algorithm!==info.algorithm||
    rows&&rows.length!==info.totals.included)
  const error=catalogResponse.error??infoResponse.error??listResponse.error??(stale?{message:'研究清单或分片已变更，请重新选择主试验。',status:409}:undefined)
  const loaded=!!(catalog&&meta&&info&&rows&&!error)
  function remember(){
    window.history.replaceState({...window.history.state,forestScroll:scroller.current?.scrollTop??0,
      forestFocus:document.activeElement?.getAttribute('data-return')},'')
    window.history.pushState({forestChild:true},'')
  }
  const change:ChangeView=(patch,push=false)=>{
    if(push)remember()
    update({...view,...(patch.filter||patch.runId?{block:undefined}:{}),
      ...(patch.runId&&patch.runId!==view.runId?{rainMonth:undefined,rainGauge:undefined}:{}),...patch})
  }
  function switchRun(runId:string,page=view.page){
    if(runId===view.runId){if(page!==view.page)change({page},true);return}
    const sameArea=meta?.choices.some(c=>c.runId===runId)
    change({runId,page,frame:undefined,cell:sameArea?view.cell:undefined,filter:sameArea?view.filter:{},
      review:undefined,groupA:undefined,groupB:undefined,...(sameArea?{}:{zoom:undefined,panX:undefined,panY:undefined})},true)
  }
  useEffect(()=>{
    if(loaded&&(view.runId!==id||view.cell!==selected?.id||view.frame!==frame))
      update({...view,runId:id,cell:selected?.id,frame})
  },[loaded,id,selected?.id,frame,view])
  useLayoutEffect(()=>{
    if((!loaded&&!years)||!scroller.current)return
    const el=scroller.current,old=window.history.state?.forestScroll,key=window.history.state?.forestFocus
    if(typeof old!=='number'){el.scrollTop=0;return}
    // Lazy tabs can still be suspended when the history entry arrives.
    const restore=()=>{
      el.scrollTop=old
      if(typeof key!=='string')return el.scrollTop>=old-1
      const target=el.querySelector<HTMLElement>('[data-return="'+CSS.escape(key)+'"]')
      target?.focus({preventScroll:true})
      target?.scrollIntoView({block:'nearest',inline:'nearest'})
      return !!target
    }
    if(restore())return
    const observer=new MutationObserver(()=>{if(restore())observer.disconnect()})
    observer.observe(el,{childList:true,subtree:true})
    const stop=setTimeout(()=>observer.disconnect(),3000)
    return ()=>{observer.disconnect();clearTimeout(stop)}
  },[loaded,view.page,id,view.eventSet])
  const choose=(cell:string,scroll=false)=>{
    if(cell!==view.cell||view.page!=='map')change({cell,page:'map',review:undefined},true)
    if(scroll)requestAnimationFrame(()=>{
      const small=window.matchMedia('(max-width:959px)').matches
      const section=scroller.current?.querySelector<HTMLElement>(small?'#grid-evidence':'.rg-split')
      section?.scrollIntoView({block:'nearest'})
      if(small)section?.focus({preventScroll:true})
    })
  }
  const destination=useRef<HTMLDetailsElement>(null)
  const jump=(page:StudyView['page'])=>{
    if(page==='years'&&!years&&meta)change({page,trendStation:view.trendStation??meta.area},true)
    else if(page!==view.page)change({page,review:undefined},true)
    else scroller.current?.scrollTo(0,0)
  }
  const annual=()=>onExit('study','overview')
  const across=view.page==='events'&&view.eventSet&&catalog?.primary
  const context:Context|undefined=loaded?{view,change,catalog:catalog!,info:info!,rows:rows!,visible,selected,totals,frame,
    selection:info!.runId+'?'+filterQuery(view.filter),switchRun,choose,retry}:undefined
  return <section className="rg-shell" data-page={view.page} aria-label="森林恢复研究台">
    <nav aria-label="森林研究导航" className="rg-nav">
      <details ref={destination} onKeyDown={e=>{if(e.key==='Escape'){destination.current!.open=false;destination.current?.querySelector('summary')?.focus()}}}
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}>
        <summary><Trees/>{years?'生态研究':'干旱与恢复'}<ChevronDown/></summary>
        <div><button onClick={annual}>年度选站研究</button><button onClick={()=>onExit('map')}>站点地图</button>
          <button onClick={()=>onExit('charts')}>图表大屏</button><button onClick={()=>onData('algorithms')}>算法与模型</button></div>
      </details>
      <select className="rg-tab-select" aria-label="研究页面" value={view.page} onChange={e=>jump(e.target.value as StudyView['page'])}>
        {tabs.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
      <div className="rg-tabs">{tabs.map(([page,label,Icon])=><button key={page} aria-current={view.page===page?'page':undefined} onClick={()=>jump(page)}>
        <Icon/>{label}</button>)}</div>
      <button className="rg-annual" onClick={annual} title={years?'在全流域选站，保留关注站点和年份':'年度选站研究'}><PanelTop/>年度选站</button>
    </nav>
    <div className="rg-content" ref={scroller}>
      {view.warning&&<div role="alert" className="rg-explain">{view.warning}<button onClick={()=>change({warning:undefined})}>知道了</button></div>}
      {years?<Suspense fallback={<Feedback retry={retry}/>}>
        <Years view={view} change={change} map={map} onAssess={onAssess} onMonitor={onMonitor} onClimate={onClimate}
          areas={catalog?.areas} onSample={area=>{
            if(area.choices.some(c=>c.runId===view.runId))change({page:'map'},true)
            else switchRun(area.defaultRun,'map')
          }}/>
      </Suspense>:!context?<Feedback error={error} retry={retry} reset={()=>{update(newStudy());retry()}}/>:<>
        {!across&&<>
          <Filters cx={context} criteria={()=>toggle(true)}/>
          <StudyCounts cx={context}/>
        </>}
        <Suspense fallback={<Feedback retry={retry}/>}>
          {view.page==='map'?<>
            {rows!.length>0?<Split cx={context}/>:<section className="rg-empty">该掩膜没有可纳入的林格，请切换试验。</section>}
            <GridTable cx={context}/>
          </>:view.page==='reviews'?<Reviews key={info!.runId} cx={context}/>:view.page==='report'?<Report cx={context} onData={onData}/>:
          <Studies cx={context} annual={()=>onExit('study','test')} algorithms={()=>onData('algorithms')}/>}
        </Suspense>
        {advanced&&<Criteria cx={context} meta={meta!} close={()=>toggle(false)}/>}
      </>}
    </div>
    <footer className="rg-foot">
      <span><Check/>{windowLabel} 年</span><span>{catalog?.mode==='snapshot'?'公开只读快照':catalog?.canReview?'本机研究服务':'只读研究服务'}</span>
      {across?<span>跨区对照 · P20 · NDVI 主试验</span>:meta&&<span>{meta.name} · {meta.periods} 期 · {meta.months} 个月</span>}
      {!across&&info&&<button onClick={()=>jump('report')} title={info.runId}><Download/>运行 {info.runId.slice(0,10)}</button>}
      <button onClick={onAssistant}><Sparkles/>核对证据</button>
    </footer>
  </section>
}
