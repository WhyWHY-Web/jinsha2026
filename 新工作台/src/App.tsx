import {filterQuery} from '../server/recovery-common.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {newStudy,meetingView,patrolRun,yearContext,type StudyView} from './recovery-view'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, ChartNoAxesCombined, Copy, Database, LayoutDashboard, MapPin, Search, Sparkles, X } from 'lucide-react'
import RecoveryWorkspace from './RecoveryWorkspace'
import type { AgentAction } from './ecology-types'
import { ecologyMarks, useEcology } from './ecology-state'
import type { Dashboard, RseiLayer, Scene, Station } from './data'
import { readViewQuery, writeViewQuery, type CameraView } from './view-query'
import { useLiveStatus } from './live-state'
import './styles.css'
import './workbench.css'
import './workspace-frame.css'
import './observatory-fx.css'
import { useObservatoryFx } from './observatory-fx'

const TerrainMap = lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
const EcologyPane = lazy(()=>import('./EcologyPane').then(module=>({default:module.EcologyPane})))
const ResearchCenter = lazy(()=>import('./ResearchCenter').then(module=>({default:module.ResearchCenter})))
const AnalysisWorkspace = lazy(()=>import('./AnalysisWorkspace').then(module=>({default:module.AnalysisWorkspace})))
const EcologicalDashboard = lazy(()=>import('./EcologicalDashboard').then(module=>({default:module.EcologicalDashboard})))
const AssessmentVisual = lazy(()=>import('./AssessmentVisual').then(module=>({default:module.AssessmentVisual})))
const GlossaryModal = lazy(()=>import('./GlossaryModal').then(module=>({default:module.GlossaryModal})))
const PrintBriefPage = lazy(()=>import('./PrintBrief').then(module=>({default:module.PrintBriefPage})))

type NavGroup='森林会审'|'流域总览'|'数据与复核'
const sceneGroup=(value:Scene,board?:{view:'charts'|'map'|'study';recovery?:StudyView}):NavGroup=>{
  if(value==='methods'||value==='results'||value==='data')return '数据与复核'
  if(value==='dashboard'&&board?.view==='study'&&board.recovery&&board.recovery.page!=='years')return '森林会审'
  return '流域总览'
}
const navScenes=[
  {id:'meeting',name:'森林会审',purpose:'贴一句简报立即核查，对照森林小格（约 463 m）逐期绿度证据。',icon:LayoutDashboard},
  {id:'dashboard',name:'流域总览',purpose:'查看 2015—2025 年流域 20 站历年变化、全流域/单站生态评估与态势图表。',icon:ChartNoAxesCombined},
  {id:'methods',name:'数据与复核',purpose:'核对数据来源、EEI 公开数据对照、复核提示、单模型回测与成果归档。',icon:Database},
] as const
type NavId=(typeof navScenes)[number]['id']
const format = (value: number | null | undefined, digits = 0) => value == null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('zh-CN',{ minimumFractionDigits:digits, maximumFractionDigits:digits }).format(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function useJson<T>(endpoint: string | null, retry=0) {
  const [result, setResult] = useState<{ endpoint: string, data: T | null, error: boolean,detail?:string } | null>(null)
  useEffect(() => {
    if (!endpoint) return
    const controller = new AbortController()
    fetch(endpoint, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('离线快照或等待本机服务连接（状态 '+response.status+'）')
      return response.json() as Promise<T>
    }).then(data => setResult({ endpoint, data, error:false })).catch(error => {
      if (!controller.signal.aborted) setResult({ endpoint, data:null, error:true,detail:String(error.message ?? error) })
    })
    return () => controller.abort()
  }, [endpoint,retry])
  return result?.endpoint === endpoint ? result : null
}

function coverFor(station: Station | null) {
  const raw = station?.cover?.['林地']
  return !isNumber(raw) ? null : raw <= 1 ? raw * 100 : raw
}

function StationInformation({ station }: { station: Station }) {
  const eei = station.assessment?.eei
  const grade = station.assessment?.grade
  const rows = [
    ['海拔', format(station.elevation), 'm'],
    ['林地占比', format(coverFor(station),1), '%'],
    [windowLabel+' 年 EEI 均值', isNumber(eei) ? format(eei,1) : '—', typeof grade === 'string' ? grade+'级' : ''],
    ['坐标', format(station.lon,3) + ' E', format(station.lat,3) + ' N']
  ]
  return <div className="station-detail">
    <span className="detail-type">{station.type} · {station.zone}</span>
    <dl>{rows.map(([label,value,unit]) => <div key={label}><dt>{label}</dt><dd>{value} <small>{unit}</small></dd></div>)}</dl>
    <p>可在历年变化查看 2015—2025 年逐年 NDVI。</p>
  </div>
}

const onlineMapPreference='jinsha-online-map'

function TimedFallback({label}:{label:string}){
  const [slow,setSlow]=useState(false)
  useEffect(()=>{
    const timer=window.setTimeout(()=>setSlow(true),8000)
    return ()=>window.clearTimeout(timer)
  },[])
  return <div className="stage-message" role="status">
    <span>{slow?label+'耗时较长，请检查网络或重新加载':label}</span>
    {slow&&<button type="button" onClick={()=>location.reload()}>重新加载</button>}
  </div>
}

export default function App() {
  if(new URLSearchParams(window.location.search).get('print')==='brief'){
    return <Suspense fallback={<TimedFallback label="正在整理打印简报…"/>}><PrintBriefPage/></Suspense>
  }
  return <WorkbenchApp/>
}

function WorkbenchApp() {
  const frameRef=useRef<HTMLDivElement|null>(null)
  useObservatoryFx(frameRef)
  const [initialQuery] = useState(()=>{
    let onlineDefault=true
    try {onlineDefault=localStorage.getItem(onlineMapPreference)!=='0'} catch { /* Storage can be restricted. */ }
    const q=readViewQuery(window.location.search,onlineDefault)
    if(q.scene==='overview' || !['dashboard','ecology','methods','results'].includes(q.scene)){
      q.scene='dashboard'
      q.dashboard={...(q.dashboard??{view:'study',metric:'risk',level:'全部'}),view:'study',recovery:meetingView(patrolRun)}
    }else if(q.scene==='dashboard'&&q.dashboard?.view!=='charts'&&!q.dashboard?.recovery){
      q.dashboard={...(q.dashboard??{view:'charts',metric:'risk',level:'全部'}),view:'charts'}
    }
    return q
  })
  const [dataRetry,setDataRetry]=useState(0)
  useEffect(()=>{
    const changed=()=>setDataRetry(value=>value+1)
    window.addEventListener('jinsha-workspace-change',changed)
    return ()=>window.removeEventListener('jinsha-workspace-change',changed)
  },[])
  const response = useJson<Dashboard>('/api/dashboard',dataRetry)
  const data = response?.data
  const [scene,setScene] = useState<Scene>(initialQuery.scene)
  const live=useLiveStatus()
  const dashboard=scene==='dashboard'
  const sheet=scene==='methods' || scene==='results'
  const [analysis,setAnalysis]=useState<'current'|'change'>(initialQuery.analysis==='change'?'change':'current')
  const [workspaceView,setWorkspaceView]=useState(initialQuery.workspaceView)
  const [expectedRun,setExpectedRun]=useState(initialQuery.run)
  const [onlineImagery,setOnlineImageryState]=useState(initialQuery.online)
  function setOnlineImagery(value:boolean) {
    setOnlineImageryState(value)
    try {localStorage.setItem(onlineMapPreference,value?'1':'0')} catch { /* The URL still retains the setting. */ }
  }
  const [flatMap,setFlatMap]=useState(initialQuery.flat)
  const [basinModel,setBasinModel]=useState(initialQuery.model)
  const [glossaryOpen,setGlossaryOpen]=useState(false)
  const [agentOpen,setAgentOpen]=useState(()=>new URLSearchParams(window.location.search).get('assistant')==='1')
  const [pendingClaimDraft,setPendingClaimDraft]=useState<{id:number;text:string}|null>(null)
  const [managementTab,setManagementTab]=useState<AgentAction['tab']>(()=>{
    const tab=new URLSearchParams(window.location.search).get('dataTab') as AgentAction['tab']
    return tab==='methods'||tab==='algorithms'?tab:'sources'
  })
  const [agentModule,setAgentModule]=useState<typeof import('./AgentWindow')>()
  const [agentFailed,setAgentFailed]=useState(false)
  const agentTrigger=useRef<HTMLElement|null>(null)
  const [pairMetric,setPairMetric]=useState(()=>new URLSearchParams(window.location.search).get('pairMetric')||'eei')
  const [savedId,setSavedId]=useState('')
  const [boardView,setBoardView]=useState(initialQuery.dashboard!)
  const recoveryOpen=dashboard && boardView.view==='study' && !!boardView.recovery
  const yearsOpen=recoveryOpen && boardView.recovery?.page==='years'
  const lastForest=useRef<StudyView|undefined>(undefined)
  const [unsavedMeeting,setUnsavedMeeting]=useState('')
  const canLeaveMeeting=()=>!unsavedMeeting||window.confirm(unsavedMeeting+'。离开将丢失未保存的内容。仍要离开吗？')
  const [openStationEvidence,setOpenStationEvidence]=useState(Boolean(initialQuery.stationEvidence))
  const [returnToDashboard,setReturnToDashboard]=useState(false)
  const [agentElement,setAgentElement]=useState<HTMLElement|null>(null)
  function openAgent(){
    agentTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setAgentOpen(true)
  }
  useEffect(()=>{
    if(!agentOpen && agentTrigger.current){
      agentTrigger.current.focus({preventScroll:true})
      agentTrigger.current=null
    }
  },[agentOpen])
  const [selectedId,setSelectedId] = useState<string | null>(initialQuery.station ?? (initialQuery.scope.startsWith('station:')?initialQuery.scope.slice(8):null))
  const selected = data?.stations.find(station=>station.id===selectedId) ?? null
  const setSelected = (station:Station | null) => setSelectedId(station?.id ?? null)
  const [search,setSearch] = useState('')
  const [yearOverride,setYear] = useState<number | null>(initialQuery.year)
  const [relief,setRelief] = useState(initialQuery.relief)
  const [rivers,setRivers] = useState(initialQuery.rivers)
  const [border,setBorder] = useState(initialQuery.border)
  const [expanded,setExpanded] = useState(initialQuery.expanded)
  const [entire,setEntire] = useState(initialQuery.entire)
  const [mapView,setMapView] = useState<CameraView | null>(initialQuery.camera)
  const [compact,setCompact] = useState(() => window.innerWidth < 1100)
  const [focusTick,setFocusTick] = useState(0)
  const [exporting,setExporting] = useState(false)
  const [exportMessage,setExportMessage] = useState(initialQuery.windowReset?'链接年份超出 '+windowLabel+' 年，已恢复为最近两年。':'')
  useEffect(()=>{
    if(!exportMessage || exporting)return
    const timer=window.setTimeout(()=>setExportMessage(''),5000)
    return ()=>window.clearTimeout(timer)
  },[exportMessage,exporting])
  const eco = scene === 'ecology'
  const ecology = useEcology(eco || sheet || agentOpen,selected?.id,initialQuery)
  const trend=yearsOpen?yearContext(boardView.recovery!):null
  const trendId=trend&&data?(data.stations.some(s=>s.id===trend.id)?trend.id:'shigu'):null
  const previousContext=useRef('')
  useEffect(()=>{
    const context=JSON.stringify([ecology.activeScope,ecology.bbox,ecology.stationIds,ecology.region,ecology.year,ecology.compareYear,ecology.scenario])
    if(previousContext.current && previousContext.current!==context)setExpectedRun('')
    previousContext.current=context
  },[ecology.activeScope,ecology.bbox,ecology.stationIds,ecology.region,ecology.year,ecology.compareYear,ecology.scenario])
  useEffect(() => {
    if (initialQuery.rsei) ecology.setRseiLayer(true)
    if (initialQuery.rseiYear) ecology.setRseiYear(initialQuery.rseiYear)
  },[])
  const ecologicalLayer = useJson<RseiLayer>(eco && ecology.rseiLayer && ecology.rseiYear
    ? '/api/layers/rsei?year='+encodeURIComponent(ecology.rseiYear)+'&mask='+ecology.rseiMask : null)
  const regionalId = eco && ecology.activeScope.startsWith('subbasin:') ? ecology.activeScope.slice(9) : undefined
  const readOnly = document.documentElement.dataset.jinshaMode === 'public'
  const stationIds = useMemo(() => {
    if (eco && analysis==='change' && ecology.report?.comparison) return ecology.report.comparison.stations?.map(station=>station.id)
    if (eco && ecology.activeScope==='stations') return ecology.stationIds.split(',').filter(Boolean)
    if (eco && ecology.report && ecology.activeScope !== 'basin') return ecology.report.stations.map(station=>station.id)
  },[eco,analysis,ecology.report,ecology.activeScope,ecology.stationIds])
  const years = useMemo(() => {
    if (!data) return []
    return Array.from(new Set([...data.climate,...data.ndvi].map(point => point.year))).sort((a,b)=>a-b)
  },[data])
  const year = eco && ecology.year ? Number(ecology.year) : yearOverride ?? years.at(-1) ?? 2025
  useEffect(() => {
    if (!data) return
    const viewYear = yearsOpen && trend ? trend.year : eco || sheet ? ecology.year ? Number(ecology.year) : null : year
    const viewCompareYear = yearsOpen && trend ? (trend.before == null ? '' : ecology.compareYear) : ecology.compareYear
    const view = {scene,station:selectedId,year:viewYear,metric:'ndvi' as const,relief,rivers,border,expanded,entire,
      mapIndicator:'precipitation' as const,rsei:ecology.rseiLayer,rseiYear:ecology.rseiYear,camera:mapView,scope:ecology.scope,bbox:ecology.bbox,
      scenario:ecology.scenario,compareYear:viewCompareYear,analysis,forecastBatch:'',forecastDay:'',forecastStation:'',run:expectedRun,online:onlineImagery,flat:flatMap,model:basinModel,rseiMask:ecology.rseiMask,workspaceView,
      stationIds:ecology.stationIds,region:ecology.region,rseiCompareYear:ecology.rseiCompareYear,dashboard:boardView,stationEvidence:eco && openStationEvidence}
    const url = writeViewQuery(view)
    if(eco&&analysis==='change')url.searchParams.set('pairMetric',pairMetric)
    else url.searchParams.delete('pairMetric')
    if (url.href !== window.location.href) window.history.replaceState(window.history.state,'',url)
  },[data,scene,selectedId,year,pairMetric,relief,rivers,border,expanded,entire,ecology.year,ecology.rseiLayer,ecology.rseiYear,mapView,
    ecology.scope,ecology.bbox,ecology.scenario,ecology.compareYear,analysis,expectedRun,onlineImagery,flatMap,basinModel,ecology.rseiMask,workspaceView,
    ecology.stationIds,ecology.region,ecology.rseiCompareYear,boardView,openStationEvidence])
  const filtered = data?.stations.filter(st => (!(eco && ecology.activeScope==='stations') || stationIds?.includes(st.id))
    && [st.name,st.en,st.type,st.zone].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))) ?? []
  const marks = useMemo(() => eco ? ecologyMarks(ecology.report) : undefined,[eco,ecology.report])

  useEffect(() => {
    const resize = () => setCompact(window.innerWidth < 1100)
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  const shortcutRef=useRef<(event:KeyboardEvent)=>void>(()=>{})
  shortcutRef.current=(event:KeyboardEvent)=>{
    const target=event.target as HTMLElement|null
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||target?.closest('input, textarea, select, dialog:modal, [role="dialog"], [contenteditable="true"]'))return
    const index=Number(event.key)-1
    if(index>=0&&index<navScenes.length&&String(index+1)===event.key&&!glossaryOpen&&!agentOpen){
      event.preventDefault()
      openPrimary(navScenes[index].id)
    }
  }
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>shortcutRef.current(event)
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[])

  const overviewTab=eco?'ecology'
    :dashboard&&!recoveryOpen?'charts'
    :yearsOpen?'years':null
  const lastOverviewTab=useRef<'years'|'ecology'|'charts'>('years')
  useEffect(()=>{if(overviewTab)lastOverviewTab.current=overviewTab},[overviewTab])

  function openOverviewTab(tab:'years'|'ecology'|'charts'){
    if(tab==='ecology'){
      if(yearsOpen){
        ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('')
        setSelectedId(null);ecology.setYear(String(trend?.year??studyWindow.to))
        ecology.setCompareYear(String(trend?.before??studyWindow.from))
        setAnalysis('change');setOpenStationEvidence(false);setWorkspaceView('chart')
      }else{
        ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('')
        setSelectedId(null);if(!ecology.compareYear)ecology.setCompareYear(String(studyWindow.from))
        setAnalysis(ecology.compareYear?'change':'current')
      }
      changeScene('ecology');return
    }
    if(tab==='years'){
      const base=boardView.recovery??lastForest.current??newStudy()
      const nextRecovery:StudyView={...base,page:'years',trendStation:selectedId??base.trendStation??'shigu',
        trendYear:base.trendYear??studyWindow.to,trendBase:base.trendBase??studyWindow.from,
        trendMode:base.trendMode??'difference',trendScope:base.trendScope??'all'}
      if(!changeScene('dashboard'))return
      if(dashboard)window.history.pushState(null,'')
      setBoardView({...boardView,view:'study',recovery:nextRecovery})
      return
    }
    if(yearsOpen)lastForest.current=boardView.recovery
    if(!changeScene('dashboard'))return
    if(dashboard)window.history.pushState(null,'')
    setBoardView({...boardView,view:'charts',recovery:undefined})
  }

  function openPrimary(value:NavId) {
    if(value==='dashboard'){
      if(sceneGroup(scene,boardView)==='流域总览'){openOverviewTab('years');return}
      openOverviewTab(lastOverviewTab.current)
      return
    }
    if(value==='meeting'){
      const saved=boardView.recovery?.page&&boardView.recovery.page!=='years'?boardView.recovery
        :lastForest.current?.page&&lastForest.current.page!=='years'?lastForest.current:meetingView()
      if(!changeScene('dashboard'))return
      if(dashboard)window.history.pushState(null,'')
      setBoardView({...boardView,view:'study',recovery:saved})
      return
    }
    if(value==='methods'){
      if(!ecology.compareYear)ecology.setCompareYear(String(studyWindow.from))
      if(!ecology.year)ecology.setYear(String(studyWindow.to))
    }
    changeScene(value)
  }

  function changeScene(value: Scene, updateRoute = true) {
    if(value!==scene&&!canLeaveMeeting())return false
    if (updateRoute && value !== scene) window.history.pushState(null,'',writeViewQuery({...readViewQuery(),scene:value}))
    setScene(value)
    return true
  }

  const popHandlerRef=useRef<()=>void>(()=>{})
  const lastUrlRef=useRef({href:window.location.href,state:window.history.state})
  useEffect(()=>{
    lastUrlRef.current={href:window.location.href,state:window.history.state}
  })
  popHandlerRef.current=()=>{
    const next=readViewQuery()
    const leavingMeeting=scene==='dashboard'&&boardView.recovery?.page==='meeting'
    const enteringSameMeeting=next.scene==='dashboard'&&next.dashboard?.recovery?.page==='meeting'&&next.dashboard.recovery.runId===boardView.recovery?.runId
    if(leavingMeeting&&!enteringSameMeeting&&!canLeaveMeeting()){
      window.history.pushState(lastUrlRef.current.state,'',lastUrlRef.current.href)
      return
    }
    setScene(next.scene)
    if(next.dashboard)setBoardView(next.dashboard)
    setSelectedId(next.station)
    setYear(next.year)
    setAnalysis(next.analysis==='change'?'change':'current')
    setWorkspaceView(next.workspaceView)
    setOpenStationEvidence(Boolean(next.stationEvidence))
    ecology.setYear(next.year!==null?String(next.year):'')
    ecology.setCompareYear(next.compareYear)
    ecology.setScope(next.scope)
    ecology.setBbox(next.bbox)
    ecology.setScenario(next.scenario)
    ecology.setStationIds(next.stationIds ?? '')
    ecology.setRegion(next.region ?? '')
    const dataTab=new URLSearchParams(window.location.search).get('dataTab') as AgentAction['tab']
    if(dataTab)setManagementTab(dataTab==='methods'||dataTab==='algorithms'?dataTab:'sources')
  }
  useEffect(()=>{
    const onRoute=()=>popHandlerRef.current()
    window.addEventListener('popstate',onRoute)
    return ()=>window.removeEventListener('popstate',onRoute)
  },[])

  function focusStation(station: Station) {
    setSelected(station)
    setFocusTick(tick=>tick+1)
  }

  function focusById(id: string) {
    const item = data?.stations.find(station => station.id === id)
    if (item) focusStation(item)
  }

  function assessFromDashboard(id:string|null,selectedYear:number) {
    const targetId=id??(yearsOpen?trendId:null)
    const targetYear=yearsOpen?(trend?.year??selectedYear):selectedYear
    const compare=yearsOpen?(trend?.before!=null?String(trend.before):''):ecology.compareYear || (targetYear>studyWindow.from?String(targetYear-1):'')
    if(targetId) {
      setSelectedId(targetId);ecology.setScope('station:'+targetId);ecology.setBbox('');ecology.setStationIds('');ecology.setRegion('')
      ecology.setYear(String(targetYear));setYear(targetYear);setOpenStationEvidence(true);setReturnToDashboard(scene==='dashboard')
      ecology.setScenario('baseline');ecology.setCompareYear(compare);setExpectedRun('');setAnalysis(compare?'change':'current')
      changeScene('ecology');setWorkspaceView('results')
    } else {
      ecology.setYear(String(targetYear))
      ecology.setScenario('baseline')
      setAnalysis(ecology.compareYear?'change':'current')
      changeScene('ecology')
      setOpenStationEvidence(false);setWorkspaceView('chart')
    }
  }
  function openData(target:AgentAction['tab']|'ledger'='sources') {
    const tab=target==='methods'||target==='algorithms'?target:'sources'
    if(!changeScene('methods'))return
    setManagementTab(tab)
    const url=new URL(window.location.href)
    url.searchParams.set('dataTab',tab)
    url.searchParams.delete('sourceView')
    url.searchParams.delete('climateAudit')
    window.history.replaceState(window.history.state,'',url)
  }
  function agentViewCommand(action:AgentAction) {
    if(action.type==='switchScope'&&action.switchTarget){
      const target=action.switchTarget
      if(target.target==='forest'){
        if(changeScene('dashboard')){
          setBoardView(current=>({...current,view:'study',recovery:{...meetingView(target.runId??patrolRun),
            ...(target.cell?{cell:target.cell}:{}),...(target.frame!=null?{frame:target.frame}:{})}}))
        }
      }else{
        openOverviewTab('years')
      }
      return
    }
    if(action.type==='sendToReview'&&action.draft){
      setPendingClaimDraft({id:Date.now(),text:action.draft})
      setAgentOpen(false)
      if(changeScene('dashboard'))setBoardView(current=>({...current,view:'study',recovery:meetingView(patrolRun)}))
      setExportMessage('已将助手草稿送至简报核查并完成规则初查')
      return
    }
    if(action.type==='showGrid'&&action.grid&&recoveryOpen){
      const {cell,frame,selection}=action.grid
      const grid=boardView.recovery!
      if(grid.runId+'?'+filterQuery(grid.filter)!==selection||!/^R\d\dC\d\d$/.test(cell)||!Number.isInteger(frame)||frame<0)return
      setBoardView({...boardView,recovery:{...grid,cell,frame,compareCells:grid.compareCells?.filter(id=>id!==cell)}})
      if(!action.grid.preview)setAgentOpen(false)
      return
    }
    if(action.type==='navigate' && action.scene){
      if(action.scene==='results'||action.scene==='ecology')changeScene(action.scene)
      else openOverviewTab('years')
      return
    }
    if(action.type!=='setMapView')return
    const enabled=action.enabled!==false
    if(action.view==='flat'){setFlatMap(enabled);setBasinModel(!enabled)}
    if(action.view==='model'){setBasinModel(enabled);setFlatMap(!enabled)}
    if(action.view==='rivers')setRivers(enabled)
    if(action.view==='border')setBorder(enabled)
    if(action.view==='online')setOnlineImagery(enabled)
    if(action.view==='relief')setRelief(enabled)
    setExportMessage('已更新地图显示设置')
  }
  async function saveCurrent() {
    try {
      const {saveRun,assessmentEvidence}=await import('./saved-runs')
      if(eco && ecology.report) {await saveRun(assessmentEvidence(ecology.report,window.location.href));setExpectedRun(ecology.report.run.sha256);setSavedId(ecology.report.run.sha256)}
      else throw new Error('请先在生态评估页面生成可用结果')
      setExportMessage('成果已保存，可在成果归档导出完整证据包')
    }catch(error){setExportMessage(error instanceof Error?error.message:String(error))}
  }

  function selectBasin(id: string) {
    setSelected(null)
    ecology.setScope('subbasin:'+id)
  }

  function selectYear(value: number) {
    setYear(value)
    ecology.setYear(String(value))
  }

  async function runExport(kind:'png'|'pdf') {
    let element = document.querySelector<HTMLElement>('.workbench')
    if (!element || !data || exporting) return
    if(eco && !ecology.report){setExportMessage('请等待本次评估完成后导出');return}
    const mapSurface=element.querySelector('.map-surface')
    const mapUnavailable=Boolean(mapSurface && mapSurface.getAttribute('data-map-status') !== 'ready')
    if (mapUnavailable && kind==='png') {setExportMessage('地图尚未加载完成，请稍后导出');return}
    if (mapUnavailable && kind==='pdf') {
      const summary=element.querySelector<HTMLElement>('.analysis-summary')
      if (!summary) {setExportMessage('地图尚未加载完成，请稍后导出');return}
      element=summary
    }
    setExporting(true);setExportMessage('正在生成'+(kind==='png'?'图片':'简报')+'…')
    try {
      const {exportPng,exportPdf} = await import('./export-view')
      const {assessmentRows}=await import('./assessment-export')
      const reportYear = eco ? ecology.report?.year ?? year : year
      const rows = eco && ecology.report ? assessmentRows(ecology.report) : []
      const view = {element,topic:'生态评估',station:ecology.report?.scope.name ?? '当前范围',year:eco && ecology.report?.year == null ? '台账基准' : reportYear,metric:'EEI 生态筛查指数 · '+ecology.report?.scenario.name,
        rows,method:mapUnavailable?'地图未能捕获；本简报保留评估摘要、指标与来源。'+(ecology.report?.method ?? ''):ecology.report?.method ?? '站点生态评估档案',
        source:'生态评估输入快照；'+(ecology.report?.modelCard.eeiRange ?? ''),
        url:window.location.href,run:eco ? ecology.report ?? undefined : undefined}
      await (kind==='png'?exportPng(view):exportPdf(view))
      setExportMessage(kind==='png'?'PNG 已下载':'PDF 简报已下载')
    } catch (error) {setExportMessage('导出未完成：'+(error instanceof Error ? error.message : String(error)))}
    finally {setExporting(false)}
  }

  async function copyLink() {
    const share=new URL(window.location.href)
    if(recoveryOpen)share.searchParams.delete('review')
    try {await navigator.clipboard.writeText(share.href);setExportMessage('链接已复制')}
    catch {setExportMessage('请从地址栏复制链接')}
  }
  const mapCanvas=data && <Suspense fallback={<TimedFallback label="正在加载地图"/>}><TerrainMap config={data.map} stations={data.stations} selected={selected} scene={scene} relief={relief} rivers={rivers}
    border={border} expanded={expanded} entire={entire} onSelect={focusStation}
    marks={marks} stationIds={stationIds} basinId={regionalId} onBasin={eco ? selectBasin : undefined} focusTick={focusTick}
    rsei={ecologicalLayer?.data ?? undefined}
    initialView={mapView} onViewChange={setMapView} initialModel={basinModel} onModelChange={setBasinModel} online={onlineImagery} flat={flatMap} onFlatChange={setFlatMap}
    drawing={false} onBounds={()=>{}}/></Suspense>
  const ecologyPane=(side:'setup'|'results'|'right'|'summary'|'station-evidence'|'assistant')=><EcologyPane key={side} side={side} ecology={ecology} stations={data?.stations}
    onSelectStation={id=>{id?focusById(id):setSelected(null)}} onOpenData={openData} onViewCommand={agentViewCommand} onDataChanged={()=>setDataRetry(value=>value+1)}
    agentView={{active:agentOpen,scene,camera:mapView,layers:{online:onlineImagery,relief,rivers,border,model:basinModel,flat:flatMap},
      period:yearsOpen?{scope:boardView.recovery?.trendScope??'station'}:undefined,
      study:boardView.recovery&&!yearsOpen?{year,base:ecology.compareYear?+ecology.compareYear:Math.max(studyWindow.from,year-1),plan:'decline',
        budget:3,drop:.02,source:'annual',
        recovery:{runId:boardView.recovery.runId,frame:boardView.recovery.frame,cell:boardView.recovery.cell,
          version:boardView.recovery.version,metric:boardView.recovery.metric,
          compareCells:boardView.recovery.page==='meeting'?boardView.recovery.compareCells:undefined,
          page:boardView.recovery.page,layer:boardView.recovery.layer,
          selection:boardView.recovery.runId+'?'+filterQuery(boardView.recovery.filter),where:String(filterQuery(boardView.recovery.filter))}}:undefined}}
    onShowAssessment={action=>{
      if(action.type==='showAssessment'){
        setAnalysis(action.compareYear?'change':'current')
        setPairMetric(action.metric??'eei')
        setOpenStationEvidence(false)
      }
      if(side==='assistant'){changeScene('ecology');setOpenStationEvidence(false);setWorkspaceView('map')}
    }}/>
  const ecologicalTasks=<div className="ecology-tasks">
    <span className="ecology-scope-pills" role="group" aria-label="快速切换分析范围">
      <button type="button" aria-pressed={ecology.activeScope==='basin'} onClick={()=>{ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('');setSelected(null)}}>全流域（{data?.stations.length??20} 站）</button>
      <button type="button" aria-pressed={ecology.activeScope.startsWith('station:')} onClick={()=>{const id=selectedId??'shigu';ecology.setScope('station:'+id);focusById(id)}}>单站（{selected?.name??'石鼓'}）</button>
    </span>
    <select aria-label="分析任务" value={analysis} onChange={event=>{
      const task=event.target.value as 'current'|'change'
      changeScene('ecology');setAnalysis(task)
      if(task==='change'){ecology.setScenario('baseline');if(!ecology.compareYear||ecology.compareYear===ecology.year)ecology.setCompareYear(String(Number(ecology.year)>studyWindow.from?Number(ecology.year)-1:ecology.year?studyWindow.to:studyWindow.to-1));if(!ecology.year)ecology.setYear('2025')}
      if(task==='current'){ecology.setCompareYear('');ecology.setScenario('baseline')}
      setOpenStationEvidence(false);setWorkspaceView('chart')
    }}>
      <option value="current">年度状态</option>
      <option value="change">两期变化</option>
    </select>
    {eco && expectedRun && ecology.report && ecology.report.run.sha256!==expectedRun && <p className="run-mismatch" role="alert">原运行与当前输入不一致，请导入原证据 JSON 核对。当前结果保留独立运行号。</p>}
  </div>

  useEffect(()=>{
    if(!data)return
    const prefetch=()=>{void import('./ResearchCenter');void import('./YearExplorer')}
    const w=window as Window & {requestIdleCallback?:(cb:()=>void)=>number;cancelIdleCallback?:(id:number)=>void}
    if(w.requestIdleCallback){
      const id=w.requestIdleCallback(prefetch)
      return ()=>w.cancelIdleCallback?.(id)
    }
    const timer=window.setTimeout(prefetch,1200)
    return ()=>window.clearTimeout(timer)
  },[Boolean(data)])
  const AgentWindow=agentModule?.AgentWindow
  useEffect(()=>{
    if(AgentWindow || !agentOpen)return
    let active=true
    setAgentFailed(false)
    import('./AgentWindow').then(module=>{if(active)setAgentModule(module)},()=>{if(active)setAgentFailed(true)})
    return ()=>{active=false}
  },[agentOpen,AgentWindow])
  return <div ref={frameRef} className="screen-frame research-workbench">
  <div className="observatory-topo" aria-hidden="true">
    <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
      <g stroke="rgba(130, 196, 184, 0.08)" strokeWidth="1">
        <path d="M-80 180 C 180 120, 340 260, 560 190 C 780 120, 980 280, 1240 160 C 1360 105, 1460 140, 1540 190"/>
        <path d="M-80 245 C 160 190, 350 325, 580 250 C 810 175, 990 335, 1260 220 C 1380 168, 1460 205, 1540 250"/>
        <path d="M-80 315 C 150 265, 360 390, 610 310 C 840 235, 1020 390, 1290 285 C 1400 242, 1470 270, 1540 310"/>
        <path d="M-80 395 C 170 350, 390 455, 650 378 C 880 310, 1060 445, 1310 355 C 1415 316, 1480 340, 1540 375"/>
        <path d="M-60 510 C 190 460, 420 565, 680 485 C 920 412, 1100 535, 1350 458 C 1435 432, 1495 450, 1540 480"/>
        <path d="M-60 610 C 210 565, 450 655, 720 582 C 950 520, 1130 625, 1370 555 C 1450 532, 1505 552, 1540 578"/>
        <path d="M-60 725 C 220 685, 460 755, 750 695 C 980 645, 1160 730, 1400 668 C 1470 650, 1510 668, 1540 692"/>
        <path d="M980 -40 C 920 90, 1090 190, 1220 130 C 1340 75, 1380 -10, 1320 -50"/>
        <path d="M1045 -40 C 995 70, 1110 148, 1210 100 C 1295 60, 1320 0, 1270 -45"/>
        <path d="M115 890 C 235 770, 395 790, 450 865 C 485 912, 430 960, 330 960"/>
      </g>
      <g stroke="rgba(46, 196, 151, 0.055)" strokeWidth="1.2">
        <path d="M840 920 C 890 760, 1040 700, 1210 745 C 1350 782, 1450 720, 1520 630"/>
        <path d="M-40 110 C 130 55, 290 165, 480 105 C 660 48, 820 155, 1020 82"/>
      </g>
    </svg>
  </div>
  <main className="workbench workbench-status" data-scene={scene} data-desk="true" data-board={dashboard?boardView.view:undefined} inert={false}>
    <header className="desk-rail">
      <div className="desk-brand"><svg width="40" height="36" viewBox="0 0 48 42" aria-hidden="true">
      <defs><linearGradient id="ice" x2=".92" y2="1"><stop stopColor="#2b8a74"/><stop offset=".55" stopColor="#186a58"/><stop offset="1" stopColor="#1f6e78"/></linearGradient></defs>
      <path fill="url(#ice)" d="M1 29 16 7l5 6L28 2l19 28-14-12 1 6L23 14l-5 9-1-7Z"/>
      <path fill="url(#ice)" d="M25 20c-7 6-21 7-20 12 2 4 28 0 18 10 22-13-13-9-9-12 2-2 10-5 11-10Z"/>
      <path fill="#31947c" d="M22 27q14-2 22 6-12-5-18-2Z"/>
    </svg><div><h1>金沙江<span>流域森林生态智能评估</span></h1></div></div>
      <nav className="desk-nav" aria-label="主导航">{navScenes.map(({id,name,purpose,icon:Icon},index)=><button type="button" key={id} data-scene-target={id}
      title={purpose} aria-keyshortcuts={String(index+1)} aria-current={sceneGroup(scene,boardView)===name?'page':undefined} aria-pressed={sceneGroup(scene,boardView)===name}
      onPointerEnter={()=>{if(id==='methods')void import('./ResearchCenter');if(id==='dashboard')void import('./YearExplorer')}}
      onClick={()=>openPrimary(id)}><Icon size={18} aria-hidden="true"/><span>{name}</span><kbd className="obs-kbd" aria-hidden="true">{index+1}</kbd></button>)}
      <button type="button" className="nav-assistant-btn assistant-launch" title="基于当前界面和研究数据直接提问与核对依据" onClick={()=>openAgent()}><Sparkles size={18} aria-hidden="true"/><span>证据助手</span></button></nav>
      <div className="desk-utilities">
        {(live.offlineSnapshot || !live.online) && <span className="desk-snapshot-badge" role="status">{!live.online ? '离线可用（本地规则核查就绪）' : '离线快照'}</span>}
        <div className="desk-actions">
          <button type="button" onClick={()=>setGlossaryOpen(true)} title="查看常见生态指标与术语通俗说明" aria-label="术语速查"><BookOpen size={16}/><span>术语速查</span></button>
          <button type="button" onClick={copyLink} title="复制当前视图链接" aria-label="复制链接"><Copy size={16}/><span>复制链接</span></button>
        </div>
        {exportMessage && <span className="export-message" role="status"><span>{exportMessage}</span><button type="button" aria-label="关闭提示" onClick={()=>setExportMessage('')}><X size={15}/></button></span>}
      </div>
    </header>
    {overviewTab && <nav className="overview-subnav" aria-label="流域总览视图">
      <button type="button" title="20 站近十年变化地图与年度趋势曲线" aria-pressed={overviewTab==='years'} onClick={()=>openOverviewTab('years')}>历年变化</button>
      <button type="button" title="三维地形与全流域/单站综合生态评估" aria-pressed={overviewTab==='ecology'} onClick={()=>openOverviewTab('ecology')}>生态评估</button>
      <button type="button" title="全流域指标分布、画像雷达与风险排行" aria-pressed={overviewTab==='charts'} onClick={()=>openOverviewTab('charts')}>态势图表</button>
    </nav>}

    <div className="stage">
      {recoveryOpen && <RecoveryWorkspace view={boardView.recovery!} map={data?.map} update={next=>setBoardView(v=>({...v,recovery:next}))}
          onAssess={()=>assessFromDashboard(selectedId,year)}
          onData={openData}
          canLeaveMeeting={canLeaveMeeting} onUnsaved={setUnsavedMeeting}
          pendingClaimDraft={pendingClaimDraft} onConsumeClaimDraft={()=>setPendingClaimDraft(null)}
          onExit={(view,study)=>{
            if(!canLeaveMeeting())return
            lastForest.current=boardView.recovery
            window.history.pushState(null,'')
            if(yearsOpen){ecology.setScope('basin');ecology.setBbox('');ecology.setStationIds('');ecology.setRegion('')}
            setBoardView({...boardView,view,...(study?{study}:{}),recovery:undefined})
          }}/>}
      {dashboard && data && !recoveryOpen && <Suspense fallback={<TimedFallback label="正在加载态势图表大屏"/>}><EcologicalDashboard data={data} live={live} year={year} onYear={selectYear} onStationCount={()=>{}} selected={selected} onSelect={setSelected}
        board={boardView} onBoard={setBoardView} dataVersion={dataRetry}
        scope={ecology.scope} onScope={ecology.setScope} compareYear={ecology.compareYear} onCompareYear={ecology.setCompareYear} bbox={ecology.bbox}
        stationIds={ecology.stationIds} regionId={ecology.region} expectedRun={expectedRun} onRun={setExpectedRun}
        onAssess={assessFromDashboard}
        onManage={()=>changeScene('methods')}/></Suspense>}
      {eco && <Suspense fallback={<TimedFallback label="正在加载生态评估工作区"/>}><AnalysisWorkspace compact={compact} tasks={ecologicalTasks}
        context={<>
          {returnToDashboard && <button type="button" onClick={()=>window.history.back()}>返回上级视图</button>}
          <label>范围<select aria-label="工作区分析范围" value={ecology.activeScope==='bbox'?'basin':ecology.activeScope} onChange={event=>{const value=event.target.value;ecology.setScope(value);if(value.startsWith('station:'))focusById(value.slice(8));else setSelected(null)}}>
            <option value="basin">全流域研究站点</option>
            <optgroup label="项目研究站">{data?.stations.map(station=><option key={station.id} value={'station:'+station.id}>{station.name} · {station.zone}</option>)}</optgroup>
            <optgroup label="项目分区">{ecology.options?.regions.filter(region=>region.kind==='zone' || region.kind==='section').map(region=><option key={region.id} value={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
            <optgroup label="水文子流域">{ecology.options?.regions.filter(region=>region.kind==='subbasin').map(region=><option key={region.id} value={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
            {ecology.activeScope==='stations' && <option value="stations">{ecology.report?.scope.name ?? (ecology.region.replace(/^zone:/,'') || '筛选集合')} · {ecology.stationIds.split(',').filter(Boolean).length} 站</option>}
          </select></label>
          <label>年份<select aria-label="工作区分析年份" value={ecology.year} onChange={event=>{ecology.setYear(event.target.value);setYear(event.target.value?Number(event.target.value):null)}}><option value="">台账基准</option>{ecology.options?.years.slice().reverse().map(value=><option key={value} value={value}>{value}</option>)}</select></label>
          {analysis==='change' && <label>对照<select aria-label="工作区对照年份" value={ecology.compareYear} onChange={event=>ecology.setCompareYear(event.target.value)}><option value="">关闭</option>{ecology.options?.years.slice().reverse().map(value=><option key={value} value={value}>{value}</option>)}</select></label>}
        </>}
        summary={ecologyPane('summary')}
        stationEvidence={selected?{content:ecologyPane('station-evidence'),open:openStationEvidence}:undefined}
        report={ecology.report} onResults={()=>changeScene('results')} saved={!!savedId&&savedId===ecology.report?.run.sha256}
        assessmentVisual={inspect=>ecology.report && <AssessmentVisual task={analysis} report={ecology.report} selected={selectedId}
          metric={pairMetric} onMetric={setPairMetric} onSelect={id=>{focusById(id);inspect()}}/>}
        stations={<>
          {selected && <section className="workspace-selection"><b>{selected.name}</b><button type="button" onClick={()=>{if(ecology.activeScope.startsWith('station:'))ecology.setScope('basin');setSelected(null)}}>清除站点选择</button><StationInformation station={selected}/></section>}
          <label className="station-search"><Search size={15}/><input aria-label="搜索研究站点" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索站名或分区"/></label>
          <div className="station-list">{filtered.map(station=><button key={station.id} type="button" className={'station-row'+(station.id===selectedId?' selected':'')} aria-pressed={station.id===selectedId} onClick={()=>focusStation(station)}><MapPin size={15}/><span><b>{station.name}</b><small>{station.zone}</small></span><ArrowUpRight size={14}/></button>)}{!filtered.length && <p>没有匹配的站点</p>}</div>
        </>}
        setup={ecologyPane('setup')} results={ecologyPane('results')}
        map={mapCanvas} view={workspaceView} onView={(next,evidence=false)=>{
          setWorkspaceView(next);setOpenStationEvidence(evidence)
        }} onSave={()=>void saveCurrent()} onExport={kind=>void runExport(kind)} pending={exporting}
        canSave={Boolean(ecology.report)}
        mapControls={<><button type="button" aria-pressed={ecology.rseiLayer} onClick={()=>{if(!ecology.rseiYear)ecology.setRseiYear('2025');ecology.setRseiLayer(!ecology.rseiLayer)}}>RSEI · {ecology.rseiMask==='common'?'三期共同覆盖':'当期覆盖'}</button>
          {ecology.rseiLayer && <span role="status">{ecology.rseiYear} 年 · {ecologicalLayer?.data ? '全流域有效面积 '+format(ecologicalLayer.data.coverageKm2)+' km²' : ecologicalLayer?.error ? '图层补充中' : '读取图层中'}</span>}
          <label><input type="checkbox" checked={onlineImagery} onChange={event=>setOnlineImagery(event.target.checked)}/>在线增强</label>
          <button type="button" onClick={()=>{setEntire(!entire);if(!entire){setExpanded(true);setBorder(true)}}}>{entire?'研究窗口':'查看全流域'}</button>
          <details className="workspace-layers"><summary>图层</summary><div>{([['地形影像',relief,setRelief],['河网',rivers,setRivers],['子流域边界',border,setBorder],['扩展河网',expanded,setExpanded]] as const).map(([label,checked,control])=><label key={label}><input type="checkbox" checked={checked} onChange={event=>control(event.target.checked)}/>{label}</label>)}</div></details>
          </>}/></Suspense>}
      {sheet && <Suspense fallback={<section className="workspace-skeleton" aria-label="正在载入数据与复核" role="status">
        <div className="sk-head"><span className="sk-bar sk-title"/><div className="sk-tabs"><span className="sk-bar sk-pill"/><span className="sk-bar sk-pill"/></div></div>
        <div className="sk-grid"><div className="sk-card"><span className="sk-bar"/><span className="sk-bar sk-short"/><span className="sk-bar"/></div><div className="sk-card"><span className="sk-bar"/><span className="sk-bar sk-short"/><span className="sk-bar"/></div></div>
        <p className="sk-caption">正在载入数据来源与逐站复核清单…</p>
      </section>}><ResearchCenter key={scene} mode={scene} error={live.error} report={ecology.report}
        researchScope={ecology.scope} selectedStation={selectedId} onBacktestPreview={()=>{}} onTestSelect={focusById}
        savedId={savedId} assessmentError={ecology.error} onRetry={ecology.refresh}
        onAssessment={task=>{
          if(task){
            ecology.setScenario('baseline')
            const end=Number(ecology.year)||studyWindow.to
            ecology.setYear(String(end))
            ecology.setCompareYear(task==='change'?String(end>studyWindow.from?end-1:studyWindow.to):'')
            setAnalysis(task)
          }
          changeScene('ecology');setOpenStationEvidence(false);setWorkspaceView('chart')
        }}
        selectedTab={managementTab} onTab={setManagementTab} data={data ?? null} onNavigate={changeScene}/></Suspense>}
      {!data && !recoveryOpen && <div className="stage-message data-connection-message" role="status"><b>{response?.error ? (!live.online ? '离线可用 · 待联网同步档案' : '离线快照待连接') : '正在加载流域档案'}</b>{response?.error && <><p>{response.detail}</p><button type="button" onClick={()=>{setDataRetry(value=>value+1);live.refresh()}}>重试 · 重新连接</button></>}</div>}
    </div>
  </main>
  {AgentWindow ? <AgentWindow open={agentOpen} hidden={!agentOpen} modal={false} onElement={setAgentElement}
    onOpen={()=>openAgent()} onClose={()=>setAgentOpen(false)} title="证据助手"
    context={<>{recoveryOpen&&!yearsOpen?'森林恢复 · '+(boardView.recovery?.cell ?? '样区'):selected?.name ?? ecology.report?.scope.name ?? '全流域研究站点'} · {recoveryOpen&&!yearsOpen?windowLabel:ecology.year || '台账基准'} · {readOnly?'浏览器工作台':'研究数据服务'}</>}>
    <Suspense fallback={<p role="status">正在加载研究工具…</p>}>{ecologyPane('assistant')}</Suspense>
  </AgentWindow> : agentOpen && <section ref={setAgentElement} className="agent-loading" role="dialog"
    aria-label="证据助手" onKeyDown={event=>{if(event.key==='Escape')setAgentOpen(false)}}>
    <span role="status">{agentFailed?'研究工具未能加载。请检查网络后重新打开。':'正在加载研究工具…'}</span>
    <button type="button" autoFocus onClick={()=>setAgentOpen(false)}>{agentFailed?'关闭':'取消加载'}</button>
  </section>}
  {glossaryOpen && <Suspense fallback={null}><GlossaryModal open={glossaryOpen} onClose={()=>setGlossaryOpen(false)}/></Suspense>}
  </div>
}
