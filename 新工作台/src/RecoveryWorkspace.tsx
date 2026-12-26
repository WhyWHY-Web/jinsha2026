import {Component,lazy,Suspense,useEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react'
import {Check,GripVertical} from 'lucide-react'
import {filterQuery,selectCells,summarize} from '../server/recovery-common.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import type {Catalog,RunInfo} from '../server/recovery-types.ts'
import {newStudy,patrolRun,type ChangeView,type StudyView} from './recovery-view.ts'
import {defaultMeeting,evidenceFrame,firstEvidenceCell} from './recovery-entry.ts'
import {root,useRecovery,type Context,type GridList} from './recovery-data.ts'
import {Feedback,RecoveryEvidence} from './RecoveryEvidence'
import './recovery.css'
import type {MapConfig} from './data'
const Years=lazy(()=>import('./YearExplorer'))
const Meeting=lazy(()=>import('./Meeting'))
const RecoveryReport=lazy(()=>import('./RecoveryReport'))
const RecoveryStudies=lazy(()=>import('./RecoveryStudies'))
const FieldReview=lazy(()=>import('./FieldReview'))
const RecoveryMap=lazy(()=>import('./RecoveryMap'))
const GridTable=lazy(()=>import('./RecoveryTable').then(m=>({default:m.GridTable})))

class MapFallback extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?<section className="rg-surface rg-empty">地图加载失败，仍可从明细表查阅逐格证据。
    <button type="button" onClick={()=>this.setState({failed:false})}>重试地图</button></section>:this.props.children}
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

type Props={view:StudyView;update:(next:StudyView)=>void;map?:MapConfig
  canLeaveMeeting:()=>boolean;onUnsaved:(message:string)=>void
  pendingClaimDraft?:{id:number;text:string}|null;onConsumeClaimDraft?:()=>void
  onExit:(view:'study'|'map'|'charts',study?:'overview'|'test')=>void
  onAssess:()=>void;onMonitor?:()=>void;onClimate?:()=>void
  onData?:(tab:'algorithms'|'sources')=>void;onAssistant?:()=>void}

export default function RecoveryWorkspace({view,update,onAssess,onExit,onData,map,canLeaveMeeting,onUnsaved,pendingClaimDraft,onConsumeClaimDraft}:Props){
  const years=view.page==='years'
  const meeting=view.page==='meeting'
  const [revision,refresh]=useState(0)
  const scroller=useRef<HTMLDivElement>(null)
  const retry=()=>refresh(n=>n+1)
  const catalogResponse=useRecovery<Catalog>('/api/recovery/catalog',undefined,revision)
  const catalog=catalogResponse.value
  const example=catalog&&defaultMeeting(catalog)
  const id=years?undefined:view.runId??example?.runId??catalog?.areas[0]?.defaultRun
  const infoResponse=useRecovery<RunInfo>(id?root(id):null,id,revision)
  const info=infoResponse.value
  const listResponse=useRecovery<GridList>(id?root(id)+'/cells?limit=500':null,id,revision)
  const rows=listResponse.value?.cells
  const visible=useMemo(()=>rows?selectCells(rows,view.filter):[],[rows,view.filter])
  const totals=useMemo(()=>summarize(visible),[visible])
  const selected=useMemo(()=>visible.find(c=>c.id===view.cell)??firstEvidenceCell(visible),[visible,view.cell])
  const frame=info?Math.max(0,Math.min(info.frames.length-1,view.frame??evidenceFrame(info,selected))):0
  const meta=catalog?.areas.find(a=>a.area===info?.spec.area)
  const stale=catalog&&info&&(meta?.version!==info.spec.version||catalog.algorithm!==info.algorithm||
    rows&&rows.length!==info.totals.included)
  const error=catalogResponse.error??infoResponse.error??listResponse.error??(stale?{message:'研究清单或分片已变更，请重新选择主试验。',status:409}:undefined)
  const loaded=!!(catalog&&meta&&info&&rows&&!error)
  const change:ChangeView=(patch,push=false)=>{
    if(patch.page&&patch.page!=='meeting'&&patch.page!=='years'&&!canLeaveMeeting())return
    if(push)window.history.pushState({forestChild:true},'')
    update({...view,...(patch.filter||patch.runId?{block:undefined,compareCells:undefined,linkVersion:undefined}:
      patch.cell?{compareCells:view.compareCells?.filter(cid=>cid!==patch.cell)}:{}),
      ...(patch.runId&&patch.runId!==view.runId?{rainMonth:undefined,rainGauge:undefined,version:undefined}:{}),...patch})
  }
  function switchRun(runId:string,page:StudyView['page']='meeting'){
    if(runId===view.runId){if(page!==view.page)change({page},true);return}
    const sameArea=meta?.choices.some(c=>c.runId===runId)
    change({runId,page,frame:undefined,cell:sameArea?view.cell:undefined,filter:sameArea?view.filter:{},
      review:undefined,groupA:undefined,groupB:undefined,...(sameArea?{}:{zoom:undefined,panX:undefined,panY:undefined})},true)
  }
  useEffect(()=>{
    if(!loaded||!info)return
    const warning=view.linkVersion&&view.linkVersion!==info.spec.version?'证据链接已过期，请核对当前试验的资料版本。':
      view.cell&&view.cell!==selected?.id?'原格号不在当前筛选中，请重新选择林格。':
      view.frame!==undefined&&view.frame!==frame?'原期次超出随访范围，请重新选择。':view.warning
    if(view.runId!==id||view.cell!==selected?.id||view.frame!==frame||view.version!==info.spec.version||warning!==view.warning)
      update({...view,runId:id,cell:selected?.id,frame,version:info.spec.version,linkVersion:warning?undefined:view.linkVersion,warning})
  },[loaded,id,info,selected?.id,frame,view])
  const context:Context|undefined=loaded?{view,change,catalog:catalog!,info:info!,rows:rows!,visible,selected,totals,frame,
    selection:info!.runId+'?'+filterQuery(view.filter),switchRun,choose:(cell:string)=>{
      if(cell!==view.cell)change({cell,review:undefined},true)
    },retry}:undefined
  const resetStudy=()=>{update(newStudy());retry()}
  return <section className="rg-shell" data-page={view.page} aria-label={years?'历年变化工作台':meeting?'森林会审工作台':'森林恢复研究台'}>
    <div className="rg-content" ref={scroller}>
      {view.warning&&<div role="alert" className="rg-explain">{view.warning}<button onClick={()=>change({warning:undefined})}>知道了</button></div>}
      {years?<Suspense fallback={<Feedback retry={retry}/>}>
        <Years view={view} change={change} map={map} onAssess={onAssess}
          areas={catalog?.areas} onSample={area=>{
            const targetRun=view.runId && area.choices.some(c=>c.runId===view.runId)?view.runId:area.defaultRun
            switchRun(targetRun,'meeting')
          }}/>
      </Suspense>:meeting?<Suspense fallback={<Feedback retry={retry}/>}>
        <Meeting key={id??patrolRun} cx={context} dataStatus={{loading:!loaded&&!error,error,onRetry:retry,reset:resetStudy}}
          navigation={null} onUnsaved={onUnsaved}
          onOpenYears={()=>change({page:'years',trendStation:'shigu',trendYear:studyWindow.to,trendBase:studyWindow.from,
            trendScope:'all',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)}
          pendingClaimDraft={pendingClaimDraft} onConsumeClaimDraft={onConsumeClaimDraft}/>
      </Suspense>:!context?<Feedback error={error} retry={retry} reset={resetStudy}/>:<Suspense fallback={<Feedback retry={retry}/>}>
        {view.page==='report'?<RecoveryReport cx={context} onData={onData??(()=>{})}/>:
         view.page==='events'||view.page==='groups'||view.page==='validation'?<RecoveryStudies cx={context} annual={()=>onExit('study','test')} algorithms={()=>onData?.('algorithms')}/>:
         view.page==='reviews'?<FieldReview key={info!.runId} cx={context}/>:
         <>
           {rows!.length>0?<Split cx={context}/>:<section className="rg-empty">该掩膜没有可纳入的林格，请切换试验。</section>}
           <GridTable cx={context}/>
         </>}
      </Suspense>}
    </div>
    {!years&&<footer className="rg-foot">
      <span className="rg-period"><Check/>{windowLabel} 年</span><span className="rg-source-mode">{catalog?.mode==='snapshot'?'公开只读快照':catalog?.canReview?'本机研究服务':'只读研究服务'}</span>
      {meta&&<span className="rg-scope">{meta.name} · {meta.periods} 期 · {meta.months} 个月</span>}
    </footer>}
  </section>
}
