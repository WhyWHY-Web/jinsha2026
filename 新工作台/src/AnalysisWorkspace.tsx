import { useRef,useState,type ReactNode } from 'react'
import { Download,Save,Settings2,X } from 'lucide-react'
import { useDialogFocus } from './dialog-focus'
import type { ViewQuery } from './view-query'
import type {AssessmentReport} from './ecology-types'
import './task-desk.css'
import './analysis-desk.css'

type AnalysisView=ViewQuery['workspaceView']
type CanvasView='chart'|'map'
export function AnalysisWorkspace({tasks,context,summary,stations,setup,results,map,mapControls,view,onView,onSave,onExport,pending,canSave,compact,stationEvidence,assessmentVisual,report,saved,onResults}: {
  tasks:ReactNode;context:ReactNode;summary:ReactNode;stations:ReactNode;setup:ReactNode;results:ReactNode;map:ReactNode;mapControls:ReactNode;
  view:AnalysisView;onView:(view:AnalysisView,evidence?:boolean)=>void;onSave:()=>void;onExport:(kind:'png'|'pdf')=>void;pending:boolean;canSave:boolean;compact:boolean
  stationEvidence?: { content:ReactNode; open:boolean }
  saved:boolean;onResults:()=>void;report:AssessmentReport|null
  assessmentVisual?:(inspect:()=>void)=>ReactNode
}) {
  const conditions=useRef<HTMLDialogElement>(null)
  const [lastCanvas,setLastCanvas]=useState<CanvasView>('chart')
  const panelTrigger=useRef<HTMLButtonElement|null>(null)
  const [inspector,setInspector]=useState<HTMLElement|null>(null)
  const panel=view==='stations'||view==='results'?view:null
  const background=view==='stations'?'map':view==='results'||view==='tools'?lastCanvas:view
  const canvas:CanvasView=background==='map'?'map':'chart'
  const evidenceOpen=panel==='results' && !!stationEvidence?.open
  const title=panel==='stations'?'研究站点':evidenceOpen?'本站依据':'结果与证据'
  const modal=compact && !!panel

  function closeInspector() {
    onView(canvas)
    // Wait for React to remove inert from the trigger on narrow screens.
    requestAnimationFrame(()=>panelTrigger.current?.focus({preventScroll:true}))
  }
  useDialogFocus(inspector,modal,closeInspector)

  function openPanel(next:'results'|'stations',evidence=false) {
    if(!modal && document.activeElement instanceof HTMLButtonElement)panelTrigger.current=document.activeElement
    setLastCanvas(canvas)
    onView(next,evidence)
    inspector?.querySelector('.inspector-content')?.scrollTo(0,0)
  }
  function panelButton(id:'results'|'stations',label:string,evidence=false) {
    const active=panel===id && evidence===evidenceOpen
    return <button type="button" aria-expanded={active} aria-controls="analysis-inspector"
      onClick={()=>active?closeInspector():openPanel(id,evidence)}>{label}</button>
  }

  return <section className="analysis-workspace" aria-label="生态评估工作区">
    <header className="desk-title" inert={modal}>
      <div className="analysis-task-rail">{tasks}</div>
      <div className="analysis-conditions">{context}</div>
      <div className="analysis-deliver">
        <button type="button" aria-label="高级条件" title="高级条件" onClick={()=>conditions.current?.showModal()}><Settings2 size={16}/><span>高级条件</span></button>
        <button type="button" aria-label="PDF 简报" title="下载 PDF 简报" disabled={pending || !canSave} onClick={()=>onExport('pdf')}><Download size={16}/><span>PDF 简报</span></button>
        {!saved?<button type="button" className="desk-primary" disabled={!canSave} onClick={onSave}><Save size={15}/>保存成果</button>:
          <button type="button" className="desk-primary" aria-label="查看已保存成果" onClick={onResults}>查看<span>已保存</span>成果</button>}
      </div>
    </header>
    <div className={'analysis-body'+(panel?'':' inspector-collapsed')}>
      <div className="analysis-main" inert={modal} data-view={canvas}>
        <nav className="output-navigation" aria-label="本次分析的结果视图">
          <div className="canvas-navigation">
            <button type="button" aria-pressed={canvas==='chart'} onClick={()=>onView('chart')}>评估图表</button>
            <button type="button" aria-pressed={canvas==='map'} onClick={()=>onView('map')}>地图与站点</button>
          </div>
          <div className="panel-navigation">
            {stationEvidence && panelButton('results','查看本站依据',true)}
            {panelButton('results','结果与证据')}
          </div>
        </nav>
        <div className="analysis-summary" aria-live="polite">{summary}</div>
        {canvas==='chart' && assessmentVisual?.(()=>openPanel('results',true))}
        {canvas==='map' && <div className="analysis-map-view">
          <div className="analysis-map-toolbar">{panelButton('stations','研究站点')}{mapControls}
            <button type="button" disabled={pending} onClick={()=>onExport('png')}>PNG</button>
          </div>
          <div className="analysis-map-canvas">{map}</div>
        </div>}
      </div>
      {modal && <button type="button" className="inspector-scrim" aria-label="关闭对象面板遮罩" onClick={closeInspector}/>}
      <aside id="analysis-inspector" ref={setInspector} hidden={!panel} className={'analysis-inspector'+(modal?' inspector-open':'')} aria-label={title}
        role={modal?'dialog':undefined} aria-modal={modal || undefined}>
        <header className="inspector-heading"><h2>{title}</h2>
          {evidenceOpen && panelButton('results','查看全部结果')}
          <button className="inspector-close" type="button" onClick={closeInspector} aria-label="收起右侧面板"><X size={17}/></button>
        </header>
        <div className="inspector-content">
          {evidenceOpen?<div className="station-evidence-detail" role="region" aria-label="本站评估依据">{stationEvidence.content}</div>:
            panel==='stations'?stations:panel==='results'?results:null}
        </div>
      </aside>
    </div>
    <dialog ref={conditions} className="analysis-settings" aria-label="完整分析条件">
      <form method="dialog" className="settings-heading"><h2>分析条件</h2><button type="submit" aria-label="关闭分析条件"><X size={18}/></button></form>
      {setup}<p className="settings-note">条件修改后自动重算。保存成果保留本次输入、方法和结果。</p>
    </dialog>
  </section>
}
