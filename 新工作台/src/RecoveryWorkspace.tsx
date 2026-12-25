import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import {Check} from 'lucide-react'
import {filterQuery,selectCells,summarize} from '../server/recovery-common.ts'
import {windowLabel,studyWindow} from '../server/study-window.ts'
import type {Catalog,RunInfo} from '../server/recovery-types.ts'
import {meetingView,newStudy,type ChangeView,type StudyView} from './recovery-view.ts'
import {defaultMeeting,evidenceFrame,firstEvidenceCell} from './recovery-entry.ts'
import {root,useRecovery,type Context,type GridList} from './recovery-data.ts'
import {Feedback} from './RecoveryEvidence'
import './recovery.css'
import type {MapConfig} from './data'
const Years=lazy(()=>import('./YearExplorer'))
const Meeting=lazy(()=>import('./Meeting'))

type Props={view:StudyView;update:(next:StudyView)=>void;map?:MapConfig
  canLeaveMeeting:()=>boolean;onUnsaved:(message:string)=>void
  pendingClaimDraft?:{id:number;text:string}|null;onConsumeClaimDraft?:()=>void
  onExit:(view:'study'|'map'|'charts',study?:'overview'|'test')=>void
  onAssess:()=>void;onMonitor?:()=>void;onClimate?:()=>void
  onData?:(tab:'algorithms'|'sources')=>void;onAssistant?:()=>void}

export default function RecoveryWorkspace({view,update,onAssess,map,canLeaveMeeting,onUnsaved,pendingClaimDraft,onConsumeClaimDraft}:Props){
  const years=view.page==='years'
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
  return <section className="rg-shell" data-page={years?'years':'meeting'} aria-label={years?'历年变化工作台':'森林会审工作台'}>
    <div className="rg-content" ref={scroller}>
      {view.warning&&<div role="alert" className="rg-explain">{view.warning}<button onClick={()=>change({warning:undefined})}>知道了</button></div>}
      {years?<Suspense fallback={<Feedback retry={retry}/>}>
        <Years view={view} change={change} map={map} onAssess={onAssess}
          areas={catalog?.areas} onSample={area=>{
            const targetRun=view.runId && area.choices.some(c=>c.runId===view.runId)?view.runId:area.defaultRun
            switchRun(targetRun,'meeting')
          }}/>
      </Suspense>:!context?<Feedback error={error} retry={retry} reset={()=>{update(newStudy());retry()}}/>:
        <Suspense fallback={<Feedback retry={retry}/>}>
          <Meeting key={id} cx={context} navigation={null} onUnsaved={onUnsaved} pendingClaimDraft={pendingClaimDraft} onConsumeClaimDraft={onConsumeClaimDraft}/>
        </Suspense>}
    </div>
    {!years&&<footer className="rg-foot">
      <span className="rg-period"><Check/>{windowLabel} 年</span><span className="rg-source-mode">{catalog?.mode==='snapshot'?'公开只读快照':catalog?.canReview?'本机研究服务':'只读研究服务'}</span>
      {meta&&<span className="rg-scope">{meta.name} · {meta.periods} 期 · {meta.months} 个月</span>}
    </footer>}
  </section>
}
