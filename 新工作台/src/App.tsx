import {metricColor} from './chart-palette.ts'
import {filterQuery} from '../server/recovery-common.ts'
import {inStudyYear,studyWindow,windowLabel} from '../server/study-window.ts'
import type {YearMetric} from '../server/year-types.ts'
import {newStudy,meetingView,patrolRun,projectMetricFor,stationView,yearContext,yearMetricFor,type StudyView} from './recovery-view'
import type { LearningPrediction } from './learning'
import type { RemoteResult, RemoteStatus } from '../server/remote-types'
import { remoteArtifact } from './remote-results'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, BookOpen, ChartNoAxesCombined, ChevronRight, Copy, Database, Download, FileText, FolderOpen as FolderIcon, HelpCircle, LayoutDashboard, Layers3, Leaf, MapPin, Moon, Pause, Play, Search, Sparkles, Sun, Waves, X } from 'lucide-react'
import { toggleTheme, useTheme } from './theme'
import type { AgentAction } from './ecology-types'
import { TrendChart } from './TrendChart'
import { useEngineering, operationalStations, operationMarks, currentEvent } from './engineering-state'
import { useFloodReplay, floodColors } from './flood-state'
import { ecologyMarks, useEcology } from './ecology-state'
import { PanelHeader } from './PanelHeader'
import { indicatorMarks, screenWarnings, warningIndicators, type WarningIndicator } from './warning'
import type { Dashboard, Dataset, MapLocation, Metric, Point, RseiLayer, Scene, Series, Station, StationMark } from './data'
import { readViewQuery, writeViewQuery, type CameraView, type ViewQuery } from './view-query'
import type { MonitoringScope } from './MonitoringOverview'
import { useLiveStatus,dateTime,type ForecastReply } from './live-state'
import { analyzeForecast,forecastUsable,forecastViewable } from '../server/forecast-model'
import { useDialogFocus } from './dialog-focus'
import { readMonitoringQuery,writeMonitoringQuery } from './monitoring-data'
import './styles.css'
import './workbench.css'
import './workspace-frame.css'
import {isPublicBuild} from './public-mode'

const TerrainMap = lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
const ArchivePane = lazy(()=>import('./ArchivePane').then(module=>({default:module.ArchivePane})))
const EcologyPane = lazy(()=>import('./EcologyPane').then(module=>({default:module.EcologyPane})))
const OperationsPanel = lazy(()=>import('./operations').then(module=>({default:module.OperationsPanel})))
const FloodLeft = lazy(()=>import('./FloodPane').then(module=>({default:module.FloodLeft})))
const FloodRight = lazy(()=>import('./FloodPane').then(module=>({default:module.FloodRight})))
const FloodTimeline = lazy(()=>import('./FloodPane').then(module=>({default:module.FloodTimeline})))
const QualityResponse = lazy(()=>import('./QualityResponse').then(module=>({default:module.QualityResponse})))
const WarningLeft = lazy(()=>import('./WarningPane').then(module=>({default:module.WarningLeft})))
const WarningRight = lazy(()=>import('./WarningPane').then(module=>({default:module.WarningRight})))
const ForecastPane = lazy(()=>import('./ForecastPane').then(module=>({default:module.ForecastPane})))
const ResearchCenter = lazy(()=>import('./ResearchCenter').then(module=>({default:module.ResearchCenter})))
const AnalysisWorkspace = lazy(()=>import('./AnalysisWorkspace').then(module=>({default:module.AnalysisWorkspace})))
const MonitoringOverview = lazy(()=>import('./MonitoringOverview').then(module=>({default:module.MonitoringOverview})))
const RecoveryWorkspace = lazy(()=>import('./RecoveryWorkspace'))
const EcologicalDashboard = lazy(()=>import('./EcologicalDashboard').then(module=>({default:module.EcologicalDashboard})))
const AssessmentVisual = lazy(()=>import('./AssessmentVisual').then(module=>({default:module.AssessmentVisual})))
const DemoGuide = lazy(()=>import('./DemoGuide'))
const GlossaryModal = lazy(()=>import('./GlossaryModal').then(module=>({default:module.GlossaryModal})))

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
const sceneCaptions: Record<Scene,string> = {
  dashboard:'流域总览',overview:'监测检索与指标对比', ecology:'生态评估', vegetation:'植被演变', water:'模型径流', engineering:'梯级工程',
  dispatch:'公开调度事实', flood:'历史洪水案例', quality:'水质报告', emergency:'白格历史案例', warning:'研究核查优先级', data:'数据资源',
  forecast:'未来七天气象驱动',methods:'数据与复核',results:'成果归档'
}
const metrics: Record<Metric,{ name:string, unit:string, digits:number, color:string }> = {
  ndvi:{ name:'植被指数 NDVI', unit:'无量纲', digits:3, color:'#5be5c5' },
  temperature:{ name:'年均气温', unit:'°C', digits:2, color:'#95baff' },
  precipitation:{ name:'年降水量', unit:'mm', digits:0, color:'#57ccff' },
  evapotranspiration:{ name:'年蒸散量', unit:'mm', digits:0, color:'#80a9ea' },
  discharge:{ name:'年均径流', unit:'m³/s', digits:1, color:'#58d0ff' }
}
const format = (value: number | null | undefined, digits = 0) => value == null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('zh-CN',{ minimumFractionDigits:digits, maximumFractionDigits:digits }).format(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function useJson<T>(endpoint: string | null, retry=0) {
  const [result, setResult] = useState<{ endpoint: string, data: T | null, error: boolean,detail?:string } | null>(null)
  useEffect(() => {
    if (!endpoint) return
    const controller = new AbortController()
    fetch(endpoint, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('数据服务返回 '+response.status+'，请确认本机服务和数据目录可用。')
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

function recordCount(item: Dataset): number | undefined {
  const value = item.rows ?? item.count ?? item.records
  return isNumber(value) ? value : undefined
}

function SourceList({ catalog, onSelect }: { catalog: Dataset[]; onSelect:(item:Dataset)=>void }) {
  return <div className="source-list">{catalog.map((item, index) => {
    const line = <><Database size={14}/>
      <div><strong>{item.label ?? item.name ?? '数据集'}</strong><small>{item.source ?? item.note ?? '本地数据'}</small></div>
      {recordCount(item) !== undefined && <span>{format(recordCount(item))}</span>}</>
    return item.queryable ? <button type="button" key={item.id ?? index}
      onClick={()=>onSelect(item)} aria-label={'浏览 '+(item.label ?? item.name)}>{line}</button> :
      <article key={item.id ?? index}>{line}</article>
  })}</div>
}

function MonthlyBars({ rows }: { rows:Array<{month:number;value:number|null}> }) {
  const max = Math.max(1,...rows.map(point=>point.value ?? 0))
  if (!rows.length) return <p className="empty-list">该年暂无逐月记录</p>
  return <div className="month-bars" aria-label="逐月降水柱状图">
    {rows.map(point=><div key={point.month} title={point.month+' 月 · '+format(point.value,1)+' mm'}>
      <div><i style={{height:Math.max(1,(point.value ?? 0)/max*100)+'%'}}/></div><span>{point.month}</span>
    </div>)}
  </div>
}

function StationInformation({ station, point }: { station: Station, point?: Point }) {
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
    <p>{point?.value != null ? point.year+' 年 NDVI '+format(point.value,3)+'。' : '选中年份的 NDVI 在左侧时间序列查看。'}</p>
  </div>
}

const onlineMapPreference='jinsha-online-map'

export default function App() {
  const [initialQuery] = useState(()=>{
    let onlineDefault=true
    try {onlineDefault=localStorage.getItem(onlineMapPreference)!=='0'} catch { /* Storage can be restricted. */ }
    return readViewQuery(window.location.search,onlineDefault)
  })
  const theme = useTheme()
  const [dataRetry,setDataRetry]=useState(0)
  useEffect(()=>{
    const changed=()=>setDataRetry(value=>value+1)
    window.addEventListener('jinsha-workspace-change',changed)
    return ()=>window.removeEventListener('jinsha-workspace-change',changed)
  },[])
  const response = useJson<Dashboard>('/api/dashboard',dataRetry)
  const data = response?.data
  const [scene,setScene] = useState<Scene>(initialQuery.scene)
  const overview=scene==='overview'
  const dashboard=scene==='dashboard'
  const live=useLiveStatus()
  const sheet=scene==='methods' || scene==='results'
  const [analysis,setAnalysis]=useState(initialQuery.analysis)
  const [workspaceView,setWorkspaceView]=useState(initialQuery.workspaceView)
  const [forecastBatch,setForecastBatch]=useState(initialQuery.forecastBatch)
  const [forecastDay,setForecastDay]=useState(initialQuery.forecastDay)
  const [forecastStation,setForecastStation]=useState(initialQuery.forecastStation)
  const [forecastVersion,setForecastVersion]=useState(0)
  const [expectedRun,setExpectedRun]=useState(initialQuery.run)
  const [drawing,setDrawing]=useState(false)
  const [onlineImagery,setOnlineImageryState]=useState(initialQuery.online)
  function setOnlineImagery(value:boolean) {
    setOnlineImageryState(value)
    try {localStorage.setItem(onlineMapPreference,value?'1':'0')} catch { /* The URL still retains the setting. */ }
  }
  const [flatMap,setFlatMap]=useState(initialQuery.flat)
  const [basinModel,setBasinModel]=useState(initialQuery.model)
  const [helpOpen,setHelpOpen]=useState(false)
  const [glossaryOpen,setGlossaryOpen]=useState(false)
  const publicBuild=isPublicBuild()
  const [demoOpen,setDemoOpen]=useState(()=>!publicBuild && new URLSearchParams(window.location.search).get('demo')==='1')
  function toggleDemo(next:boolean){
    if(publicBuild)return
    setDemoOpen(next)
    const url=new URL(window.location.href)
    if(next)url.searchParams.set('demo','1');else url.searchParams.delete('demo')
    window.history.replaceState(window.history.state,'',url)
  }
  const [agentOpen,setAgentOpen]=useState(()=>new URLSearchParams(window.location.search).get('assistant')==='1')
  const [pendingClaimDraft,setPendingClaimDraft]=useState<{id:number;text:string}|null>(null)
  const [managementTab,setManagementTab]=useState<AgentAction['tab']>(()=>{
    const tab=new URLSearchParams(window.location.search).get('dataTab') as AgentAction['tab']
    return !tab || (publicBuild && tab==='compliance') ? 'sources' : tab
  })
  const [agentModule,setAgentModule]=useState<typeof import('./AgentWindow')>()
  const [agentFailed,setAgentFailed]=useState(false)
  const agentTrigger=useRef<HTMLElement|null>(null)
  const [agentTool,setAgentTool]=useState<'assistant'|'correction'>('assistant')
  const [monitorBlock,setMonitorBlock]=useState<'empty'|'noaa'>()
  const [pairMetric,setPairMetric]=useState(()=>new URLSearchParams(window.location.search).get('pairMetric')||'eei')
  const [savedId,setSavedId]=useState('')
  const [boardView,setBoardView]=useState(initialQuery.dashboard!)
  const studyOpen=dashboard && boardView.view==='study'
  const recoveryOpen=studyOpen && !!boardView.recovery
  const yearsOpen=recoveryOpen && boardView.recovery?.page==='years'
  const lastForest=useRef<StudyView|undefined>(undefined)
  const [unsavedMeeting,setUnsavedMeeting]=useState('')
  const canLeaveMeeting=()=>!unsavedMeeting||window.confirm(unsavedMeeting+'。离开将丢失未保存的内容。仍要离开吗？')
  const agentAnnual=useJson<{revision:number}>(studyOpen && !recoveryOpen && agentOpen?'/api/monitoring/climate-series?source='+(boardView.climateSource??'annual'):null,dataRetry)
  const [boardCount,setBoardCount]=useState<number|null>(null)
  const [openStationEvidence,setOpenStationEvidence]=useState(Boolean(initialQuery.stationEvidence))
  const [returnToDashboard,setReturnToDashboard]=useState(false)
  const [agentElement,setAgentElement]=useState<HTMLElement|null>(null)
  function openAgent(tool:typeof agentTool){
    agentTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setAgentTool(tool)
    setAgentOpen(true)
  }
  useEffect(()=>{
    if(!agentOpen && agentTrigger.current){
      agentTrigger.current.focus({preventScroll:true})
      agentTrigger.current=null
    }
  },[agentOpen])
  useDialogFocus(agentElement,agentOpen && agentTool==='correction',()=>setAgentOpen(false))
  const [helpElement,setHelpElement]=useState<HTMLElement|null>(null)
  const [drawerElement,setDrawerElement]=useState<HTMLElement|null>(null)
  useDialogFocus(helpElement,helpOpen,()=>closeHelp())
  useDialogFocus(drawerElement,Boolean(drawerElement),()=>setDrawer(null))
  const [metric,setMetric] = useState<Metric>(initialQuery.metric)
  const [selectedId,setSelectedId] = useState<string | null>(initialQuery.station ?? (initialQuery.scope.startsWith('station:')?initialQuery.scope.slice(8):null))
  const selected = data?.stations.find(station=>station.id===selectedId) ?? null
  const setSelected = (station:Station | null) => setSelectedId(station?.id ?? null)
  const [archive,setArchive] = useState<Dataset | null>(null)
  const [search,setSearch] = useState('')
  const [yearOverride,setYear] = useState<number | null>(initialQuery.year)
  const [playing,setPlaying] = useState(false)
  const [comparison,setComparison] = useState(false)
  const [compareYearOverride,setCompareYear] = useState<number | null>(null)
  const [blend,setBlend] = useState(.5)
  const [layersOpen,setLayersOpen] = useState(false)
  const [relief,setRelief] = useState(initialQuery.relief)
  const [rivers,setRivers] = useState(initialQuery.rivers)
  const [border,setBorder] = useState(initialQuery.border)
  const [expanded,setExpanded] = useState(initialQuery.expanded)
  const [entire,setEntire] = useState(initialQuery.entire)
  const [mapView,setMapView] = useState<CameraView | null>(initialQuery.camera)
  const [mutedMap,setMutedMap] = useState(false)
  const [location,setLocation] = useState<MapLocation | null>(null)
  const [dispatchEventId,setDispatchEventId] = useState(initialQuery.dispatchEvent)
  const [qualityIndex,setQualityIndex] = useState(0)
  const [drawer,setDrawer] = useState<'left' | 'right' | null>(null)
  const [compact,setCompact] = useState(() => window.innerWidth < 1100)
  const [bottomNav,setBottomNav]=useState(()=>window.innerWidth<=920)
  const [mapIndicator,setMapIndicator] = useState<WarningIndicator>(initialQuery.mapIndicator)
  const [backtestPredictions,setBacktestPredictions]=useState<LearningPrediction[]>([])
  const [contextRemote,setContextRemote]=useState<RemoteResult|null>(null)
  const [contextRemoteVisible,setContextRemoteVisible]=useState(true)
  const [contextRemoteTick,setContextRemoteTick]=useState(0)
  const selectedContextRemote=contextRemote?.artifactId===boardView.remote?contextRemote:null
  const remoteResponse=useJson<RemoteStatus>(sheet && managementTab==='remote' && boardView.remote && !selectedContextRemote?'/api/remote-sensing':null)
  const contextResult=selectedContextRemote ?? remoteResponse?.data?.areas.find(area=>area.result?.artifactId===boardView.remote)?.result
    ?? remoteResponse?.data?.jobs.find(job=>job.result?.artifactId===boardView.remote)?.result
  const [focusTick,setFocusTick] = useState(0)
  const [exporting,setExporting] = useState(false)
  const [exportMessage,setExportMessage] = useState(initialQuery.windowReset?'链接年份超出 '+windowLabel+' 年，已恢复为最近两年。':'')
  useEffect(()=>{
    if(!exportMessage || exporting)return
    const timer=window.setTimeout(()=>setExportMessage(''),5000)
    return ()=>window.clearTimeout(timer)
  },[exportMessage,exporting])
  const opsScene = scene === 'engineering' || scene === 'dispatch' ? scene : null
  const topic = scene === 'quality' || scene === 'emergency' ? scene : null
  const flood = scene === 'flood'
  const warning = scene === 'warning'
  const eco = scene === 'ecology'
  const future=scene==='forecast'
  const analysisWorkspace=eco || future
  const topicMap=!analysisWorkspace && !overview && !dashboard && !sheet
  const ecology = useEcology(eco || future || sheet || agentOpen,selected?.id,initialQuery)
  const trend=yearsOpen?yearContext(boardView.recovery!):null
  const trendId=trend&&data?(data.stations.some(s=>s.id===trend.id)?trend.id:'shigu'):null
  const monitorContext=useCallback((id:string|null,selectedYear:number,scope:MonitoringScope,base:number|undefined,block:'empty'|'noaa'|undefined)=>{
    setMonitorBlock(block)
    setSelectedId(id);setYear(selectedYear)
    if(block)return
    const fullBasin=Boolean(data?.stations.length && scope.stationIds.length===data.stations.length && !scope.bbox && !scope.region)
    ecology.setYear(String(selectedYear));ecology.setCompareYear(base?String(base):'')
    ecology.setScope(fullBasin?'basin':'stations');ecology.setStationIds(fullBasin?'':scope.stationIds.join(','))
    ecology.setBbox(scope.bbox);ecology.setRegion(scope.region);ecology.setScenario('baseline')
    setAnalysis(base?'change':'current')
  },[data?.stations.length,ecology.setYear,ecology.setCompareYear,ecology.setScope,ecology.setStationIds,ecology.setBbox,ecology.setRegion,ecology.setScenario])
  const previousContext=useRef('')
  useEffect(()=>{
    const context=JSON.stringify([ecology.activeScope,ecology.bbox,ecology.stationIds,ecology.region,ecology.year,ecology.compareYear,ecology.scenario])
    if(previousContext.current && previousContext.current!==context)setExpectedRun('')
    previousContext.current=context
  },[ecology.activeScope,ecology.bbox,ecology.stationIds,ecology.region,ecology.year,ecology.compareYear,ecology.scenario])
  const forecastSource=live.status?.sources.find(source=>source.id==='forecast')
  const forecast=useJson<ForecastReply>(future ? '/api/live/forecast?'+new URLSearchParams({...(forecastBatch?{batch:forecastBatch}:{source:forecastSource?.contentHash ?? '',state:forecastSource?.state ?? ''}),v:String(forecastVersion)}) : null)
  const forecastSnapshot=forecast?.data?.snapshot
  const forecastNow=useMemo(()=>Date.now(),[future,live.checkedAt,forecastSnapshot])
  const forecastValid=Boolean(forecastSnapshot && forecastUsable(forecastSnapshot,forecastNow))
  const forecastView=Boolean(forecastSnapshot && forecastViewable(forecastSnapshot,forecastNow))
  const forecastScoped=useMemo(()=>{
    const ids=new Set(ecology.report?.summary.eligibleStationIds ?? ecology.report?.stations.map(row=>row.id))
    return forecastSnapshot?.stations.filter(row=>ids.has(row.id)) ?? []
  },[forecastSnapshot,ecology.report])
  const forecastAnalysis=useMemo(()=>forecastView?analyzeForecast(forecastScoped,forecastStation,forecastDay,forecastNow):null,
    [forecastView,forecastScoped,forecastStation,forecastDay,forecastNow])
  const forecastDetail=data?.stations.find(row=>row.id===forecastAnalysis?.stationId) ?? null
  const forecastScopeName=ecology.report?.scope.name ?? '当前范围'
  useEffect(() => {
    if (initialQuery.rsei) ecology.setRseiLayer(true)
    if (initialQuery.rseiYear) ecology.setRseiYear(initialQuery.rseiYear)
  },[])
  const ecologicalLayer = useJson<RseiLayer>(eco && ecology.rseiLayer && ecology.rseiYear
    ? '/api/layers/rsei?year='+encodeURIComponent(ecology.rseiYear)+'&mask='+ecology.rseiMask : null)
  const regionalId = eco && ecology.activeScope.startsWith('subbasin:') ? ecology.activeScope.slice(9) : undefined
  const special = Boolean(opsScene || topic || flood || eco || future || sheet || warning || overview || dashboard)
  const readOnly = document.documentElement.dataset.jinshaMode === 'public'
  const engineering = useEngineering(opsScene !== null)
  const replay = useFloodReplay(flood)
  const [floodYearRestored,setFloodYearRestored] = useState(false)
  useEffect(() => {
    if (initialQuery.scene !== 'flood' || !replay.archive || floodYearRestored) return
    const match = replay.archive.events.find(item=>Number(item.peakDate.slice(0,4))===initialQuery.year)
    if (match) replay.selectEvent(match.id)
    setFloodYearRestored(true)
  },[initialQuery,replay.archive,floodYearRestored])
  const operationStations = useMemo(() => operationalStations(engineering.data, data?.stations ?? []),
    [engineering.data, data?.stations])
  const warningRows = useMemo(()=>screenWarnings(data?.stations ?? []),[data?.stations])
  const metricMarks = useMemo(()=>indicatorMarks(warningRows,mapIndicator),[warningRows,mapIndicator])
  const stationIds = useMemo(() => {
    if (opsScene) return operationStations.map(station=>station.id)
    if (flood || scene === 'water') return data?.runoffStations
    if (topic) return []
    if (eco && analysis==='change' && ecology.report?.comparison) return ecology.report.comparison.stations?.map(station=>station.id)
    if ((eco || future) && ecology.activeScope==='stations') return ecology.stationIds.split(',').filter(Boolean)
    if ((eco || future) && ecology.report && ecology.activeScope !== 'basin') return ecology.report.stations.map(station=>station.id)
  },[opsScene,operationStations,flood,scene,data?.runoffStations,topic,eco,future,analysis,ecology.report,ecology.activeScope,ecology.stationIds])
  const detailEndpoint = selected && (!special || eco) ? '/api/series?station='+encodeURIComponent(selected.id)+'&metric='+metric : null
  const series = useJson<Series>(detailEndpoint,dataRetry)

  const seriesPoints = useMemo<Point[]>(() => {
    if (!data) return []
    if (selected) return series?.data?.points ?? series?.data?.data ?? series?.data?.values ?? []
    if (metric === 'ndvi') return data.ndvi
    if (metric === 'discharge') return []
    const keys = { temperature:'temp', precipitation:'precip', evapotranspiration:'et' } as const
    const key = keys[metric]
    return data.climate.map(p => ({ year:p.year,value:p[key] }))
  },[data, metric, selected, series])
  const years = useMemo(() => {
    if (!data) return []
    return Array.from(new Set([...data.climate,...data.ndvi,...seriesPoints].map(point => point.year))).sort((a,b)=>a-b)
  },[data,seriesPoints])
  const year = eco && ecology.year ? Number(ecology.year) : yearOverride ?? years.at(-1) ?? 2025
  useEffect(() => {
    if (!data) return
    const viewYear = yearsOpen && trend ? trend.year : eco || future || sheet ? ecology.year ? Number(ecology.year) : null : flood && replay.event ? Number(replay.event.peakDate.slice(0,4)) : year
    const viewCompareYear = yearsOpen && trend ? (trend.before == null ? '' : ecology.compareYear) : ecology.compareYear
    const view:ViewQuery = {scene,station:selectedId,year:viewYear,metric,relief,rivers,border,expanded,entire,
      dispatchEvent:engineering.data?currentEvent(engineering.data,dispatchEventId)?.id:dispatchEventId,
      mapIndicator,rsei:ecology.rseiLayer,rseiYear:ecology.rseiYear,camera:mapView,scope:ecology.scope,bbox:ecology.bbox,
      scenario:ecology.scenario,compareYear:viewCompareYear,analysis,forecastBatch,forecastDay,forecastStation,run:expectedRun,online:onlineImagery,flat:flatMap,model:basinModel,rseiMask:ecology.rseiMask,workspaceView,
      stationIds:ecology.stationIds,region:ecology.region,rseiCompareYear:ecology.rseiCompareYear,dashboard:boardView,stationEvidence:eco && openStationEvidence}
    const url = writeViewQuery(view)
    if(eco&&analysis==='change')url.searchParams.set('pairMetric',pairMetric)
    else url.searchParams.delete('pairMetric')
    if (url.href !== window.location.href) window.history.replaceState(window.history.state,'',url)
  },[data,scene,dispatchEventId,engineering.data,selectedId,year,metric,pairMetric,relief,rivers,border,expanded,entire,mapIndicator,ecology.year,ecology.rseiLayer,ecology.rseiYear,replay.event,mapView,
    ecology.scope,ecology.bbox,ecology.scenario,ecology.compareYear,analysis,forecastBatch,forecastDay,forecastStation,expectedRun,onlineImagery,flatMap,basinModel,ecology.rseiMask,workspaceView,
    ecology.stationIds,ecology.region,ecology.rseiCompareYear,boardView,openStationEvidence])
  const index = Math.max(0,years.indexOf(year))
  const compareYear = compareYearOverride ?? years[Math.max(0,index-1)] ?? year
  const compareIndex = Math.max(0,years.indexOf(compareYear))
  const ndviColorData = useJson<{year:number,values:Record<string,number> }>(scene === 'vegetation' || comparison ? '/api/layers/ndvi?year='+year : null)
  const compareLayer = useJson<{year:number,values:Record<string,number> }>(comparison ? '/api/layers/ndvi?year='+compareYear : null)
  const mapComparison = useMemo(()=>comparison && ndviColorData?.data && compareLayer?.data ? {
    a:ndviColorData.data.values,b:compareLayer.data.values,blend
  } : null,[comparison,ndviColorData,compareLayer,blend])
  const months = useJson<{rows:Array<{month:number;value:number|null}>;scope:string}>(
    data && scene !== 'data' && !special ? '/api/climate/months?year='+year+(selected?'&station='+encodeURIComponent(selected.id):'') : null
  )
  const annual = data?.climate.find(p => p.year === year)
  const ndvi = data?.ndvi.find(p => p.year === year)
  const current = seriesPoints.find(point => point.year === year)
  const compared = seriesPoints.find(point => point.year === compareYear)
  const difference = isNumber(current?.value) && isNumber(compared?.value) ? current.value-compared.value : null
  const worsening = difference !== null && (metric === 'temperature' || metric === 'evapotranspiration' ? difference > 0 : difference < 0)
  const overviewCover = data?.stations.map(coverFor).filter(isNumber) ?? []
  const averageCover = overviewCover.length ? overviewCover.reduce((a,b) => a+b, 0) / overviewCover.length : null
  const rollup = selected ? coverFor(selected) : averageCover
  const filtered = data?.stations.filter(st => (!(scene==='water' || eco && ecology.activeScope==='stations') || stationIds?.includes(st.id))
    && [st.name,st.en,st.type,st.zone].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))) ?? []
  const period = seriesPoints.length ? seriesPoints[0].year+'–'+seriesPoints.at(-1)!.year : ''
  const activeMetric = metrics[metric]
  const marks = useMemo<Record<string,StationMark> | undefined>(() => {
    if(future) return Object.fromEntries((forecastAnalysis?.comparison ?? []).map(row=>[row.id,{
      reading:row.balance!==null?'P−ET₀ '+format(row.balance,1)+' mm':'缺测',color:row.balance!==null && row.balance<0?'#e5bd79':'#79cfdf',
    }]))
    if (eco) return ecologyMarks(ecology.report)
    if (opsScene) return operationMarks(engineering.data, opsScene, dispatchEventId)
    if (flood) return Object.fromEntries((replay.frame?.stations ?? []).map(station => [station.id,{
      reading:format(station.value)+' m³/s', color:floodColors[station.level]
    }]))
    if (scene === 'water' && selected && metric === 'discharge' && isNumber(current?.value)) {
      return { [selected.id]:{ reading:format(current.value,1)+' m³/s',color:'#79d9ff' } }
    }
  },[eco,ecology.report,opsScene,engineering.data,dispatchEventId,flood,replay.frame,scene,selected,metric,current,future,forecastAnalysis])

  useEffect(() => {
    if (!playing || !years.length) return
    if (year===years.at(-1) && (!comparison || compareYear===years.at(-1))) { setPlaying(false);return }
    const timer = window.setInterval(() => {
      setYear(old=>years[Math.min(years.length-1,Math.max(0,years.indexOf(old ?? year))+1)])
      if (comparison) setCompareYear(old=>years[Math.min(years.length-1,Math.max(0,years.indexOf(old ?? compareYear))+1)])
    },850)
    return () => window.clearInterval(timer)
  },[playing,years,year,comparison,compareYear])

  useEffect(() => {
    const resize = () => {
      const narrow=window.innerWidth < 1100
      setCompact(narrow)
      setBottomNav(window.innerWidth<=920)
      if(!narrow)setDrawer(null)
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])

  const shortcutRef=useRef<(event:KeyboardEvent)=>void>(()=>{})
  shortcutRef.current=(event:KeyboardEvent)=>{
    const target=event.target as HTMLElement|null
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||target?.closest('input, textarea, select, dialog:modal, [role="dialog"], [contenteditable="true"]'))return
    const index=Number(event.key)-1
    if(index>=0&&index<navScenes.length&&String(index+1)===event.key&&!helpOpen&&!agentOpen){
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
    :overview?'monitoring'
    :dashboard&&boardView.view==='study'&&!boardView.recovery?'study'
    :dashboard&&!recoveryOpen?'charts'
    :yearsOpen?'years':null
  const lastOverviewTab=useRef<'years'|'ecology'|'monitoring'|'charts'|'study'>('years')
  useEffect(()=>{if(overviewTab)lastOverviewTab.current=overviewTab},[overviewTab])

  function openOverviewTab(tab:'years'|'ecology'|'monitoring'|'charts'|'study'){
    if(tab==='ecology'){
      if(yearsOpen){
        ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('')
        setSelectedId(null);ecology.setYear(String(trend?.year??studyWindow.to))
        ecology.setCompareYear(String(trend?.before??studyWindow.from))
        setAnalysis('change');setOpenStationEvidence(false);setWorkspaceView('chart')
      }else if(overview&&!monitorBlock){
        const monitor=readMonitoringQuery(window.location.search,years,[])
        if(ecology.compareYear)setPairMetric(monitor.projectMetric)
        setOpenStationEvidence(false);setExpectedRun('');setWorkspaceView('chart')
      }else{
        ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('')
        setSelectedId(null);if(!ecology.compareYear)ecology.setCompareYear(String(studyWindow.from))
        setAnalysis(ecology.compareYear?'change':'current')
      }
      changeScene('ecology');return
    }
    if(tab==='monitoring'){changeScene('overview');return}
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
    if(tab==='study'){
      const nextStation=yearsOpen?(trendId??selectedId):selectedId
      if(nextStation)setSelectedId(nextStation)
      if(yearsOpen&&trend)setYear(trend.year)
      setBoardView({...boardView,view:'study',recovery:undefined,study:boardView.study??'overview'})
    }
    else setBoardView({...boardView,view:boardView.view==='map'?'map':'charts',recovery:undefined})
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

  function openYears(id:string,selectedYear:number,metric?:YearMetric,base?:number) {
    const recovery=stationView(boardView.recovery??lastForest.current??newStudy(),id,selectedYear,metric,base)
    if(dashboard)window.history.pushState(null,'')
    else changeScene('dashboard')
    setBoardView({...boardView,view:'study',recovery})
  }

  function changeScene(value: Scene, updateRoute = true) {
    if(value!==scene&&!canLeaveMeeting())return false
    if (updateRoute && value !== scene) window.history.pushState(null,'',writeViewQuery({...readViewQuery(),scene:value}))
    if (value==='vegetation' && eco) setYear(ecology.year ? Number(ecology.year) : null)
    if (value==='ecology' && (scene==='vegetation' || scene==='water')) ecology.setYear(String(year))
    setScene(value)
    setDrawing(false)
    setDrawer(null)
    setPlaying(false)
    setComparison(false)
    setArchive(null)
    setMutedMap(false)
    setLocation(null)
    if (value === 'ecology' || value === 'engineering' || value === 'dispatch' || value === 'flood' || value === 'quality' || value === 'emergency' || value === 'warning') {
      if(!['ecology','forecast','results','methods'].includes(value))setSelected(null)
    }
    if (value === 'water') {
      setMetric('discharge')
      if (!selected || !data?.runoffStations?.includes(selected.id)) {
        setSelected(data?.stations.find(station=>data.runoffStations?.includes(station.id)) ?? null)
      }
    }
    if (value === 'vegetation') setMetric('ndvi')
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
    setMetric(next.metric)
    setAnalysis(next.analysis)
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
    if(dataTab&&!(publicBuild&&dataTab==='compliance'))setManagementTab(dataTab)
  }
  useEffect(()=>{
    const onRoute=()=>popHandlerRef.current()
    window.addEventListener('popstate',onRoute)
    return ()=>window.removeEventListener('popstate',onRoute)
  },[])

  function focusStation(station: Station) {
    setSelected(station)
    setFocusTick(tick=>tick+1)
    setLocation(null)
    setMutedMap(false)
  }

  function focusById(id: string) {
    const item = data?.stations.find(station => station.id === id)
    if (item) focusStation(item)
  }

  function closeHelp() {setHelpOpen(false);try{localStorage.setItem('jinsha-onboarding-v1','seen')}catch{/* Private browsing can disable local storage. */}}
  function annualAssessment(id:string|null,selectedYear:number,scope?:MonitoringScope,showEvidence=false) {
    setSelectedId(id);ecology.setScope(scope?'stations':id?'station:'+id:'basin');ecology.setBbox(scope?.bbox ?? '')
    ecology.setStationIds(scope?.stationIds.join(',') ?? '');ecology.setRegion(scope?.region ?? '')
    ecology.setYear(String(selectedYear));setYear(selectedYear)
    setOpenStationEvidence(showEvidence);setReturnToDashboard(scene==='dashboard')
    ecology.setScenario('baseline');ecology.setCompareYear('');setExpectedRun('');setAnalysis('current');changeScene('ecology');setWorkspaceView(showEvidence?'results':'chart')
  }
  function assessFromDashboard(id:string|null,selectedYear:number) {
    const targetId=id??(yearsOpen?trendId:null)
    const targetYear=yearsOpen?(trend?.year??selectedYear):selectedYear
    const compare=yearsOpen?(trend?.before!=null?String(trend.before):''):ecology.compareYear || (studyOpen && targetYear>studyWindow.from?String(targetYear-1):'')
    if(targetId) {
      annualAssessment(targetId,targetYear,undefined,true)
      ecology.setCompareYear(compare)
      setAnalysis(compare?'change':'current')
    } else {
      ecology.setYear(String(targetYear))
      ecology.setScenario('baseline')
      setAnalysis(ecology.compareYear?'change':'current')
      changeScene('ecology')
      setOpenStationEvidence(false);setWorkspaceView('chart')
    }
  }
  function openMonitoring(preserveFilters=false) {
    if(!data)return
    if(preserveFilters){changeScene('overview');return}
    const monitoring=readMonitoringQuery(window.location.search,data.ndvi.map(row=>row.year),data.stations.map(row=>row.zone))
    const station=selectedId??(yearsOpen?trendId:null)
    const targetYear=yearsOpen?(trend?.year??year):year
    changeScene('overview')
    const projectMetric=yearsOpen?projectMetricFor(boardView.recovery?.trendMetric):monitoring.projectMetric
    window.history.replaceState(window.history.state,'',writeMonitoringQuery({...monitoring,network:'project',year:targetYear,station,
      projectMetric,tab:'trend',search:'',zone:'all',quality:'all',bbox:'',lon:'',lat:'',zoom:''},new URL(window.location.href)))
  }
  function startTask(task:'current'|'change'|'future') {
    closeHelp();setExpectedRun('');ecology.setScenario('baseline');ecology.setScope('basin');ecology.setBbox('');setSelectedId(null);ecology.setYear('2025')
    ecology.setCompareYear(task==='change'?'2020':'');setAnalysis(task==='change'?'change':'current');changeScene(task==='future'?'forecast':'ecology')
    setOpenStationEvidence(false);setWorkspaceView('chart')
  }
  async function refreshLive() {
    if(readOnly)throw new Error('此网址尚未连接在线采集服务。数据修正、核查和现场导入可直接在网页使用；自动采集需部署在线后端。')
    const result=await fetch('/api/live/refresh',{method:'POST'})
    if(!result.ok)throw new Error('资料检查未能提交，请重试')
    live.refresh()
  }
  function openData(target:AgentAction['tab']|'ledger'='sources',climate=false) {
    const requested=target==='ledger'?'sources':target
    const tab=publicBuild&&requested==='compliance'?'sources':requested
    if(!changeScene('methods'))return
    setManagementTab(tab)
    const url=new URL(window.location.href)
    url.searchParams.set('dataTab',tab)
    if(target==='ledger')url.searchParams.set('sourceView','ledger')
    else url.searchParams.delete('sourceView')
    if(climate)url.searchParams.set('climateAudit','1')
    else url.searchParams.delete('climateAudit')
    window.history.replaceState(window.history.state,'',url)
  }
  async function agentRefresh() {
    try{await refreshLive();setExportMessage('已提交后台检查，可在采集记录查看实际结果')}
    catch(error){setExportMessage(error instanceof Error?error.message:String(error))}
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
    if(action.type==='navigate' && action.scene){changeScene(action.scene);return}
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
  async function currentForecastEvidence() {
    if(!forecastValid) throw new Error('当前批次超过 12 小时未更新，只能只读查看。请先读取最新批次后保存证据。')
    if(!forecastSnapshot || !forecastAnalysis || !forecastAnalysis.days.some(row=>!forecastDay || row.date===forecastDay)) {
      throw new Error('请选择本批次内有覆盖的研究格点和有效日期')
    }
    const {forecastEvidence}=await import('./saved-runs')
    const scope=ecology.activeScope
    return forecastEvidence(forecastSnapshot,{scope,scopeName:forecastScopeName,bbox:scope==='stations' || scope==='bbox'?ecology.bbox:'',day:forecastDay,
      ...(scope==='stations'?{stationIds:ecology.stationIds,region:ecology.region}:{})},forecastAnalysis,window.location.href)
  }
  async function downloadForecastEvidence() {
    try {
      const evidence=await currentForecastEvidence()
      const {downloadText}=await import('./assessment-export')
      downloadText('金沙江-完整预报证据-'+evidence.id.slice(0,12)+'.json',JSON.stringify(evidence,null,2))
      setExportMessage('完整预报证据已下载')
    }catch(error){setExportMessage(error instanceof Error?error.message:String(error))}
  }
  async function saveCurrent() {
    try {
      const {saveRun,assessmentEvidence}=await import('./saved-runs')
      if(future) await saveRun(await currentForecastEvidence())
      else if(eco && ecology.report) {await saveRun(assessmentEvidence(ecology.report,window.location.href));setExpectedRun(ecology.report.run.sha256);setSavedId(ecology.report.run.sha256)}
      else throw new Error('请先在生态评估或未来七天页面生成可用结果')
      setExportMessage('成果已保存，可在成果中心导出完整证据包')
    }catch(error){setExportMessage(error instanceof Error?error.message:String(error))}
  }

  function focusLocation(value: MapLocation) {
    setLocation(value)
    setSelected(null)
    setMutedMap(false)
  }

  function selectBasin(id: string) {
    setSelected(null)
    setLocation(null)
    ecology.setScope('subbasin:'+id)
  }

  const topicPanel = (side: 'left' | 'right') => {
    if (warning) return side === 'left' ? <WarningLeft rows={warningRows}/> :
      <WarningRight rows={warningRows} indicator={mapIndicator} selectedId={selected?.id ?? null} onSelect={focusStation}/>
    if (opsScene) return <OperationsPanel scene={opsScene} side={side} catalog={engineering.data} error={engineering.error}
      selectedId={selected?.id ?? null} dispatchEventId={dispatchEventId}
      onSelect={id=>{focusById(id);if(compact && side==='left')setDrawer('right')}}
      onCompare={()=>setSelected(null)}
      onDispatch={id=>{
        if(scene!=='dispatch'){changeScene('dispatch');setSelected(selected)}
        setDispatchEventId(id)
        if(compact)setDrawer('right')
      }}
      onEngineering={id=>{changeScene('engineering');focusById(id);if(compact)setDrawer('right')}}
      onYears={(id,y)=>openYears(id,y,'ndvi')}/>
    if (topic) return <QualityResponse mode={topic} side={side} onLocate={focusLocation}
      qualityIndex={qualityIndex} onQualityIndexChange={setQualityIndex}/>
    if (flood) {
      const Panel = side === 'left' ? FloodLeft : FloodRight
      return <Panel replay={replay} selectedId={selected?.id ?? null} onSelectStation={focusById}/>
    }
  }

  function selectYear(value: number) {
    setYear(value)
    ecology.setYear(String(value))
    setPlaying(false)
  }

  function play() {
    if (!playing && year === years.at(-1)) setYear(years[0] ?? year)
    if (!playing && comparison && compareYear===years.at(-1)) setCompareYear(years[0] ?? compareYear)
    setPlaying(!playing)
  }


  async function runExport(kind:'png'|'pdf') {
    let element = document.querySelector<HTMLElement>('.workbench')
    if (!element || !data || exporting) return
    if(eco && !ecology.report){setExportMessage('请等待本次评估完成后导出');return}
    if(future && !forecastValid){setExportMessage('当前预报批次只能只读查看。请先读取最新批次后导出正式简报');return}
    if(future && !forecastAnalysis?.days.some(row=>!forecastDay || row.date===forecastDay)){setExportMessage('请选择有预报覆盖的范围和有效日期');return}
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
      const reportYear = flood && replay.event ? Number(replay.event.peakDate.slice(0,4)) : eco ? ecology.report?.year ?? year : year
      const reportAnnual = data.climate.find(item=>item.year===reportYear)
      const reportNdvi = data.ndvi.find(item=>item.year===reportYear)
      const reportCurrent = seriesPoints.find(item=>item.year===reportYear)
      const futureRows=future && forecastSnapshot && forecastAnalysis ? (await import('./forecast-export')).forecastRows(forecastSnapshot,forecastScopeName,forecastAnalysis) : null
      const rows:import('./export-view').ExportRow[] = eco && ecology.report ? assessmentRows(ecology.report) : futureRows ?? [
        ['流域 '+reportYear+' 年降水量',format(reportAnnual?.precip),'mm'],['流域 '+reportYear+' 年均气温',format(reportAnnual?.temp,1),'°C'],
        ['站点均值 '+reportYear+' 年 NDVI',format(reportNdvi?.value,3),'无量纲'],[selected?'本站林地占比':'站点平均林地占比',format(rollup,1),'%'],
        [activeMetric.name,format(reportCurrent?.value,activeMetric.digits),activeMetric.unit],
        ['监测站点',format(data.stations.length),'站'],
        ...(flood && replay.event ? [
          ['洪峰日期',replay.event.peakDate,'UTC'],['峰值流量',format(replay.event.peak),'m³/s'],
          ['超参考天数',format(replay.event.daysAbove),'天'],
        ] as import('./export-view').ExportRow[] : []),
      ]
      const view = {element,topic:sceneCaptions[scene],station:(eco || future) ? ecology.report?.scope.name ?? '当前范围' : selected?.name ?? '全流域',year:future?'未来七天':eco && ecology.report?.year == null ? '台账基准' : reportYear,metric:future?'气象驱动（非生态灾害概率）':flood?'历史模拟流量':eco?'EEI 生态筛查指数 · '+ecology.report?.scenario.name:activeMetric.name,
        rows,method:future && forecastAnalysis?forecastAnalysis.windowNote:mapUnavailable?'地图未能捕获；本简报保留评估摘要、指标与来源。'+(ecology.report?.method ?? '气象驱动证据'):flood ? replay.archive?.method ?? '历史模型径流' : eco ? ecology.report?.method ?? '站点生态评估档案' : metric==='ndvi'?'MODIS 年度合成':metric==='discharge'?'GloFAS 历史模型径流':'年度档案汇总；当前筛选以页面显示为准',
        source:future?'Open-Meteo Forecast API v1；源起报时间未提供；生态胁迫模型未校准':flood ? replay.archive?.source ?? 'GloFAS 模型再分析' : scene==='ecology'?'生态评估输入快照；'+ecology.report?.modelCard.eeiRange:metric==='discharge'?'GloFAS 模型再分析':'流域气候、NDVI 与站点档案',
        url:window.location.href,run:eco ? ecology.report ?? undefined : undefined}
      await (kind==='png'?exportPng(view):exportPdf(view))
      setExportMessage(kind==='png'?'PNG 已下载':'PDF 简报已下载')
    } catch (error) {setExportMessage('导出失败：'+(error instanceof Error ? error.message : String(error)))}
    finally {setExporting(false)}
  }

  async function copyLink() {
    const share=new URL(window.location.href)
    if(recoveryOpen)share.searchParams.delete('review')
    try {await navigator.clipboard.writeText(share.href);setExportMessage('链接已复制')}
    catch {setExportMessage('复制失败，请从地址栏复制链接')}
  }
  const mapCanvas=data && <Suspense fallback={<p className="stage-message" role="status">正在加载地图</p>}><TerrainMap config={data.map} stations={data.stations} selected={future?forecastDetail:selected} scene={scene} relief={relief} rivers={rivers}
    border={border} expanded={expanded} entire={entire} onSelect={future?station=>setForecastStation(station.id):focusStation} vegetation={comparison ? undefined : ndviColorData?.data?.values}
    marks={sheet && managementTab==='algorithms' && backtestPredictions.length?Object.fromEntries(backtestPredictions.map(row=>[row.station,{color:row.error<0?'#f0c76c':'#84d9c4',reading:`${row.year} NDVI 预测 ${format(row.predicted,4)} · 实际 ${format(row.actual,4)} · 误差 ${format(row.error,4)}`}])):marks} metricMarks={analysisWorkspace || sheet?undefined:metricMarks} stationIds={sheet && managementTab==='algorithms' && backtestPredictions.length?backtestPredictions.map(row=>row.station):stationIds} location={location} basinId={regionalId} onBasin={eco ? selectBasin : undefined} focusTick={focusTick}
    rsei={ecologicalLayer?.data ?? undefined} compare={mapComparison}
    raster={sheet && managementTab==='remote' && contextResult?{url:remoteArtifact(contextResult,'preview.png'),bounds:contextResult.bbox,opacity:boardView.opacity ?? .85,visible:contextRemoteVisible}:undefined}
    focusBounds={sheet && managementTab==='remote' && contextResult?{bounds:contextResult.bbox,tick:contextRemoteTick}:undefined}
    initialView={mapView} onViewChange={setMapView} initialModel={basinModel} onModelChange={setBasinModel} online={onlineImagery} flat={flatMap} onFlatChange={setFlatMap}
    drawing={drawing} bbox={['bbox','stations'].includes(ecology.activeScope)?ecology.bbox:undefined} onBounds={value=>{ecology.setBbox(value);ecology.setScope('bbox');setSelected(null);setDrawing(false)}}/></Suspense>
  const ecologyPane=(side:'setup'|'results'|'right'|'summary'|'station-evidence'|'assistant'|'correction')=><EcologyPane key={side} side={side} ecology={ecology} stations={data?.stations}
    onSelectStation={id=>{id?focusById(id):setSelected(null)}} onOpenData={openData} onRefreshData={agentRefresh} onViewCommand={agentViewCommand} onDataChanged={()=>setDataRetry(value=>value+1)}
    agentView={{active:agentOpen&&agentTool==='assistant',scene,monitorBlock:overview?monitorBlock:undefined,camera:mapView,layers:{online:onlineImagery,relief,rivers,border,model:basinModel,flat:flatMap},
      period:yearsOpen?{scope:boardView.recovery?.trendScope??'station'}:undefined,
      study:studyOpen&&!yearsOpen?{year,base:ecology.compareYear?+ecology.compareYear:Math.max(studyWindow.from,year-1),plan:boardView.plan??'decline',
        budget:boardView.budget??3,drop:boardView.drop??.02,source:boardView.climateSource??'annual',revision:agentAnnual?.data?.revision,
        recovery:boardView.recovery?{runId:boardView.recovery.runId,frame:boardView.recovery.frame,cell:boardView.recovery.cell,
          version:boardView.recovery.version,metric:boardView.recovery.metric,
          compareCells:boardView.recovery.page==='meeting'?boardView.recovery.compareCells:undefined,
          eventSet:boardView.recovery.page==='events'?boardView.recovery.eventSet:undefined,
          page:boardView.recovery.page,layer:boardView.recovery.layer,groupA:boardView.recovery.groupA,groupB:boardView.recovery.groupB,
          selection:boardView.recovery.runId+'?'+filterQuery(boardView.recovery.filter),where:String(filterQuery(boardView.recovery.filter))}:undefined}:undefined}}
    onShowAssessment={action=>{
      if(action.type==='showAssessment'){
        setAnalysis(action.compareYear?'change':action.scenario&&action.scenario!=='baseline'?'sensitivity':'current')
        setPairMetric(action.metric??'eei')
        setOpenStationEvidence(false)
      }
      if(side==='assistant'){changeScene('ecology');setOpenStationEvidence(false);setWorkspaceView('map')}
    }}/>
  const forecastPane=(side:'setup'|'results'|'right'|'summary')=><ForecastPane side={side} ecology={ecology} stations={data?.stations ?? []} reply={forecast?.data?{...forecast.data,sourceStatus:forecastSource ?? forecast.data.sourceStatus}:null} error={forecast?.error ?? false}
    day={forecastDay} onDay={setForecastDay} scoped={forecastScoped} analysis={forecastAnalysis} usable={forecastView} fresh={forecastValid} onStation={setForecastStation}
    onScope={scope=>{ecology.setScope(scope);setSelectedId(scope.startsWith('station:')?scope.slice(8):null)}} onSave={()=>void saveCurrent()} onEvidence={()=>void downloadForecastEvidence()}
    onHistory={()=>{setAnalysis('change');changeScene('ecology')}}
    locked={Boolean(forecastBatch)} onLock={()=>{if(forecastSnapshot)setForecastBatch(forecastSnapshot.id)}} onLatest={()=>{setForecastBatch('');setForecastDay('');setForecastVersion(v=>v+1);live.refresh()}}/>
  const ecologicalTasks=<div className="ecology-tasks">
    <button type="button" onClick={()=>openMonitoring()}>监测总览</button>
      <span className="ecology-scope-pills" role="group" aria-label="快速切换分析范围">
        <button type="button" aria-pressed={ecology.activeScope==='basin'} onClick={()=>{ecology.setScope('basin');ecology.setStationIds('');ecology.setBbox('');ecology.setRegion('');setSelected(null)}}>全流域（{data?.stations.length??20} 站）</button>
        <button type="button" aria-pressed={ecology.activeScope.startsWith('station:')} onClick={()=>{const id=selectedId??'shigu';ecology.setScope('station:'+id);focusById(id)}}>单站（{selected?.name??'石鼓'}）</button>
      </span>
      <select aria-label="分析任务" value={future?'future':analysis} onChange={event=>{
      const task=event.target.value as typeof analysis|'future'
      if(task==='future')changeScene('forecast')
      else {changeScene('ecology');setAnalysis(task);if(task==='change'){ecology.setScenario('baseline');if(!ecology.compareYear||ecology.compareYear===ecology.year)ecology.setCompareYear(String(Number(ecology.year)>studyWindow.from?Number(ecology.year)-1:ecology.year?studyWindow.to:studyWindow.to-1));if(!ecology.year)ecology.setYear('2025')}
        if(task==='current'){ecology.setCompareYear('');ecology.setScenario('baseline')}
        if(task==='sensitivity'){ecology.setCompareYear('');if(ecology.scenario==='baseline')ecology.setScenario('restoration')}}
      setOpenStationEvidence(false);setWorkspaceView('chart')
    }}>
      <option value="current">年度状态</option>
      <option value="change">两期变化</option>
      {(!publicBuild || future) && <option value="future">未来七天</option>}
      <option value="sensitivity">情景敏感性</option>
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
  const desk=recoveryOpen || overview || analysisWorkspace || sheet || dashboard
  const AgentWindow=agentModule?.AgentWindow
  useEffect(()=>{
    if(AgentWindow || !agentOpen)return
    let active=true
    setAgentFailed(false)
    import('./AgentWindow').then(module=>{if(active)setAgentModule(module)},()=>{if(active)setAgentFailed(true)})
    return ()=>{active=false}
  },[agentOpen,AgentWindow])
  const timelineCount=dashboard?boardCount:analysisWorkspace?ecology.report?.summary.eligible:data?.stations.length
  return <div className="screen-frame research-workbench">
  {!publicBuild && demoOpen && <Suspense fallback={null}><DemoGuide onClose={()=>toggleDemo(false)} onStep={step=>{
    if(step==='compliance'){openData('compliance');return}
    if(scene!=='dashboard'||!recoveryOpen||boardView.recovery?.page!=='meeting'||boardView.recovery?.runId!==patrolRun){
      if(!changeScene('dashboard'))return
      setBoardView({...boardView,view:'study',recovery:meetingView(patrolRun)})
      window.setTimeout(()=>window.dispatchEvent(new CustomEvent('jinsha-demo-step',{detail:step})),120)
    }else window.dispatchEvent(new CustomEvent('jinsha-demo-step',{detail:step}))
  }}/></Suspense>}
  <main className={'workbench workbench-status'+(special && !flood && !warning ? ' workbench-topic' : '')+(warning ? ' workbench-warning' : '')+(comparison && !special ? ' workbench-compare' : '')} data-scene={scene} data-desk={desk || undefined} data-board={dashboard?boardView.view:undefined} inert={helpOpen || agentOpen && agentTool==='correction'}>
    <header className={desk?'desk-rail':'masthead'}>
      <div className={desk?'desk-brand':'mast-brand'}><svg width="38" height="34" viewBox="0 0 48 42" aria-hidden="true">
      <defs><linearGradient id="ice" x2=".92" y2="1"><stop stopColor="#2b8a74"/><stop offset=".55" stopColor="#186a58"/><stop offset="1" stopColor="#1f6e78"/></linearGradient></defs>
      <path fill="url(#ice)" d="M1 29 16 7l5 6L28 2l19 28-14-12 1 6L23 14l-5 9-1-7Z"/>
      <path fill="url(#ice)" d="M25 20c-7 6-21 7-20 12 2 4 28 0 18 10 22-13-13-9-9-12 2-2 10-5 11-10Z"/>
      <path fill="#31947c" d="M22 27q14-2 22 6-12-5-18-2Z"/>
    </svg><div><h1>金沙江<span>流域森林生态智能评估</span></h1></div></div>
      <nav className={desk?'desk-nav':'scene-nav primary-navigation'} aria-label="主导航">{navScenes.map(({id,name,purpose,icon:Icon},index)=><button type="button" key={id} data-scene-target={id}
      title={purpose} aria-keyshortcuts={String(index+1)} aria-current={sceneGroup(scene,boardView)===name?'page':undefined} aria-pressed={sceneGroup(scene,boardView)===name}
      onPointerEnter={()=>{if(id==='methods')void import('./ResearchCenter');if(id==='dashboard')void import('./YearExplorer')}}
      onClick={()=>openPrimary(id)}><Icon size={18} aria-hidden="true"/><span>{name}</span>{!desk && <kbd>{index+1}</kbd>}</button>)}
      <button type="button" className="nav-assistant-btn assistant-launch" title="基于当前界面和研究数据直接提问与核对依据" onClick={()=>openAgent('assistant')}><Sparkles size={18} aria-hidden="true"/><span>证据助手</span></button></nav>
      <div className={desk?'desk-utilities':'mast-right'}>
        <div className={desk?'desk-actions':'mast-actions'}>
          <button type="button" onClick={()=>toggleTheme()} title={theme==='dark'?'切换到浅色纸面风格':'切换到深邃观测台风格'} aria-label={theme==='dark'?'切换到浅色风格':'切换到深色风格'}>{theme==='dark'?<Sun size={16}/>:<Moon size={16}/>}<span>{theme==='dark'?'浅色':'深色'}</span></button>
          <button type="button" onClick={()=>setGlossaryOpen(true)} title="查看常见生态指标与术语通俗说明" aria-label="术语速查"><BookOpen size={16}/><span>术语速查</span></button>
          <button type="button" onClick={copyLink} title="复制当前视图链接" aria-label="复制链接"><Copy size={16}/><span>复制链接</span></button>
          {!analysisWorkspace && !sheet && !overview && !dashboard && <><button type="button" onClick={()=>void runExport('png')} disabled={!data || exporting} title="导出当前视图 PNG"><Download size={14}/>PNG</button>
          <button type="button" onClick={()=>void runExport('pdf')} disabled={!data || exporting} title="导出 PDF 简报"><FileText size={14}/>PDF</button></>}
          <button type="button" className="help-launch" aria-label="功能指南" title="查看功能指南与快速任务入口" onClick={()=>setHelpOpen(true)}><HelpCircle size={16}/><span>功能指南</span></button>
        </div>
        {exportMessage && <span className="export-message" role="status"><span>{exportMessage}</span><button type="button" aria-label="关闭提示" onClick={()=>setExportMessage('')}><X size={15}/></button></span>}
        {!desk && <div className="connection-state"><span>{data ? readOnly ? '浏览器工作台' : '研究数据服务' : response?.error ? '数据连接异常' : '连接数据服务'}</span><small>实际遥测未接入</small></div>}
      </div>
    </header>
    {overviewTab && <nav className="overview-subnav" aria-label="流域总览视图">
      <button type="button" title="查看 20 站十年变化地图与年度趋势曲线" aria-pressed={overviewTab==='years'} onClick={()=>openOverviewTab('years')}>历年变化</button>
      <button type="button" title="全流域与单站 EEI 生态综合评估及三维地形" aria-pressed={overviewTab==='ecology'} onClick={()=>openOverviewTab('ecology')}>生态评估</button>
      <button type="button" title="按指标与年份筛选站级观测与逐月降水记录" aria-pressed={overviewTab==='monitoring'} onClick={()=>openOverviewTab('monitoring')}>监测检索</button>
      <button type="button" title="生态画像雷达、敏感性分布与径流图表看板" aria-pressed={overviewTab==='charts'} onClick={()=>openOverviewTab('charts')}>态势图表</button>
    </nav>}

    <div className={'stage'+(topicMap?' topic-map':'')+(mutedMap ? ' stage-browsing' : '')}>
      {compact && drawer && topicMap && <button type="button" className="drawer-scrim" aria-label="关闭面板" onClick={()=>setDrawer(null)}/>}
      {topicMap && mapCanvas}
      <div className="stage-shade" aria-hidden="true" hidden={!topicMap}/>
      {recoveryOpen && <Suspense fallback={<p className="stage-message" role="status">正在载入森林恢复研究台…</p>}>
        <RecoveryWorkspace view={boardView.recovery!} map={data?.map} update={next=>setBoardView(v=>({...v,recovery:next}))}
          onMonitor={()=>openMonitoring(false)} onAssess={()=>assessFromDashboard(selectedId,year)}
          onClimate={()=>{if(trendId)setSelectedId(trendId);if(trend)setYear(trend.year);openData('methods',true)}}
          canLeaveMeeting={canLeaveMeeting} onUnsaved={setUnsavedMeeting}
          pendingClaimDraft={pendingClaimDraft} onConsumeClaimDraft={()=>setPendingClaimDraft(null)}
          onExit={(view,study)=>{
            if(!canLeaveMeeting())return
            lastForest.current=boardView.recovery
            window.history.pushState(null,'')
            if(yearsOpen){ecology.setScope('basin');ecology.setBbox('');ecology.setStationIds('');ecology.setRegion('')}
            setBoardView({...boardView,view,study,fold:undefined,recovery:undefined})
          }}
          onData={openData} onAssistant={()=>openAgent('assistant')}/>
      </Suspense>}
      {dashboard && data && !recoveryOpen && <Suspense fallback={<p className="stage-message" role="status">正在准备生态态势大屏</p>}><EcologicalDashboard data={data} live={live} year={year} onYear={selectYear} onStationCount={setBoardCount} selected={selected} onSelect={setSelected}
        board={boardView} onBoard={next=>{
          const saved=lastForest.current
          if(!next.recovery||!saved){setBoardView(next);return}
          const {trendStation,trendYear,trendMetric,trendMode,trendBase,trendScope}=next.recovery
          setBoardView({...next,recovery:next.recovery.page==='years'
            ?{...saved,page:'years',trendStation,trendYear,trendMetric,trendMode,trendBase,trendScope}:{...saved,page:'map'}})
        }} online={onlineImagery} onOnline={setOnlineImagery} dataVersion={dataRetry}
        scope={ecology.scope} onScope={ecology.setScope} compareYear={ecology.compareYear} onCompareYear={ecology.setCompareYear} bbox={ecology.bbox} onBbox={ecology.setBbox}
        camera={mapView} onCamera={setMapView} flat={flatMap} onFlat={setFlatMap} model={basinModel} onModel={setBasinModel}
        stationIds={ecology.stationIds} regionId={ecology.region} expectedRun={expectedRun} onRun={setExpectedRun}
        onAssess={assessFromDashboard}
        onMonitor={openMonitoring} onData={openData} onManage={()=>changeScene('methods')} onResults={()=>changeScene('results')}/></Suspense>}
      {overview && data && <Suspense fallback={<p className="stage-message">正在准备监测总览</p>}><MonitoringOverview data={data} live={live} onContext={monitorContext} onYears={openYears}
        onAssess={(stationId,targetYear,scope)=>annualAssessment(stationId,targetYear,scope)} onCompare={(end,base,scope,indicator)=>{
          annualAssessment(null,end,scope)
          ecology.setCompareYear(String(base));setAnalysis('change');setPairMetric(indicator)
        }} online={onlineImagery} onOnline={setOnlineImagery}
        onManage={()=>openData('ledger')}/></Suspense>}
      {analysisWorkspace && <Suspense fallback={<p className="stage-message">正在准备生态研究工作区</p>}><AnalysisWorkspace compact={compact} tasks={ecologicalTasks}
        context={<>
          {eco && selected && ecology.year && <button type="button" onClick={()=>openYears(selected.id,Number(ecology.year),undefined,Number(ecology.compareYear))}>
            {boardView.recovery?.page==='years'?'返回历年变化':'本站历年变化'}</button>}
          {returnToDashboard && boardView.recovery?.page!=='years' && <button type="button" onClick={()=>window.history.back()}>返回态势大屏</button>}
          <label>范围<select aria-label="工作区分析范围" value={ecology.activeScope} onChange={event=>{const value=event.target.value;ecology.setScope(value);if(value.startsWith('station:'))focusById(value.slice(8));else setSelected(null)}}>
            <option value="basin">全流域研究站点</option>
            <optgroup label="项目研究站">{data?.stations.map(station=><option key={station.id} value={'station:'+station.id}>{station.name} · {station.zone}</option>)}</optgroup>
            <optgroup label="项目分区">{ecology.options?.regions.filter(region=>region.kind==='zone' || region.kind==='section').map(region=><option key={region.id} value={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
            <optgroup label="水文子流域">{ecology.options?.regions.filter(region=>region.kind==='subbasin').map(region=><option key={region.id} value={region.id}>{region.name}（{region.count}站）</option>)}</optgroup>
            {ecology.activeScope==='bbox' && <option value="bbox">当前框选范围</option>}
            {ecology.activeScope==='stations' && <option value="stations">{ecology.report?.scope.name ?? (ecology.region.replace(/^zone:/,'') || '监测筛选')} · {ecology.stationIds.split(',').filter(Boolean).length} 站</option>}
          </select></label>
          {!future ? <label>年份<select aria-label="工作区分析年份" value={ecology.year} onChange={event=>{ecology.setYear(event.target.value);setYear(event.target.value?Number(event.target.value):null)}}><option value="">台账基准</option>{ecology.options?.years.slice().reverse().map(value=><option key={value} value={value}>{value}</option>)}</select></label>:
            <span className="context-provenance">模型预报 · {forecastDay || '未来七天'} · {forecastBatch?'锁定批次':'跟随最新'}</span>}
          {eco && analysis==='change' && <label>对照<select aria-label="工作区对照年份" value={ecology.compareYear} onChange={event=>ecology.setCompareYear(event.target.value)}><option value="">关闭</option>{ecology.options?.years.slice().reverse().map(value=><option key={value} value={value}>{value}</option>)}</select></label>}
          {eco && analysis==='sensitivity' && <label>情景<select aria-label="工作区评估情景" value={ecology.scenario} onChange={event=>ecology.setScenario(event.target.value)}>{ecology.options?.scenarios.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        </>}
        summary={future?forecastPane('summary'):ecologyPane('summary')}
        stationEvidence={eco && selected?{content:ecologyPane('station-evidence'),open:openStationEvidence}:undefined}
        report={eco?ecology.report:null} onResults={()=>changeScene('results')} saved={eco&&!!savedId&&savedId===ecology.report?.run.sha256}
        assessmentVisual={inspect=>eco && ecology.report && <AssessmentVisual task={analysis} report={ecology.report} selected={selectedId}
          metric={pairMetric} onMetric={setPairMetric} onSelect={id=>{focusById(id);inspect()}}/>}
        stations={future?<>
          <section className="workspace-selection"><b>{forecastScopeName} · {forecastScoped.length} 个研究格点</b></section>
          <div className="station-list">{forecastScoped.map(station=><button key={station.id} type="button" className={'station-row'+(station.id===forecastDetail?.id?' selected':'')} aria-pressed={station.id===forecastDetail?.id} onClick={()=>setForecastStation(station.id)}><MapPin size={15}/><span><b>{station.name}</b><small>{station.grid.lon.toFixed(3)}°E，{station.grid.lat.toFixed(3)}°N</small></span><ArrowUpRight size={14}/></button>)}{!forecastScoped.length && <p>该范围没有预报格点</p>}</div>
        </>:<>
          {selected && <section className="workspace-selection"><b>{selected.name}</b><button type="button" onClick={()=>{if(ecology.activeScope.startsWith('station:'))ecology.setScope('basin');setSelected(null)}}>清除站点选择</button><StationInformation station={selected} point={metric==='ndvi'?current:undefined}/></section>}
          <label className="station-search"><Search size={15}/><input aria-label="搜索研究站点" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索站名或分区"/></label>
          <div className="station-list">{filtered.map(station=><button key={station.id} type="button" className={'station-row'+(station.id===selectedId?' selected':'')} aria-pressed={station.id===selectedId} onClick={()=>focusStation(station)}><MapPin size={15}/><span><b>{station.name}</b><small>{station.zone}</small></span><ArrowUpRight size={14}/></button>)}{!filtered.length && <p>没有匹配的站点</p>}</div>
        </>}
        trend={!future && ecology.year && <>
          <div className="trend-title"><b>{selected?.name ?? (ecology.activeScope==='basin'?'全流域站点':'所选范围')} · 年度证据</b><select aria-label="评估时序指标" value={metric} onChange={event=>setMetric(event.target.value as Metric)}>{Object.entries(metrics).map(([id,meta])=><option key={id} value={id}>{meta.name}</option>)}</select><span>{activeMetric.unit}</span></div>
          {(selected || ecology.activeScope==='basin')?<><TrendChart points={seriesPoints} year={year} color={metric==='ndvi'?metricColor.ndvi:metric==='temperature'?metricColor.temp:metricColor.precip} onSelect={selectYear} label={(selected?.name ?? '全流域')+' · '+activeMetric.name} unit={activeMetric.unit}/><p className="trend-caption">{selected?.name ?? (metric==='ndvi'?'站点均值':'流域面平均')} · {year} 年 · {format(current?.value,activeMetric.digits)} {activeMetric.unit}{series?.error?' · 该站暂无此指标':''} · 年度证据，非 EEI 时序</p></>:<p className="trend-caption">所选范围暂无对应年度时序。请点选研究站点查看，不以全流域曲线替代。</p>}
        </>}

        setup={future?forecastPane('setup'):ecologyPane('setup')} results={future?forecastPane('right'):ecologyPane('results')} primaryResults={future?forecastPane('results'):undefined}
        tools={ecologyPane('right')} map={mapCanvas} view={workspaceView} onView={(next,evidence=false)=>{
          setWorkspaceView(next);setOpenStationEvidence(evidence);setDrawing(false)
        }} onSave={()=>void saveCurrent()} onExport={kind=>void runExport(kind)} pending={exporting}
        canSave={future?forecastValid && Boolean(forecastAnalysis?.days.some(row=>!forecastDay || row.date===forecastDay)):Boolean(ecology.report)}
        onMethods={()=>openData('sources')} onAlgorithms={()=>openData('algorithms')} mapControls={<><button type="button" aria-pressed={drawing} onClick={()=>setDrawing(!drawing)}>{drawing?'取消框选':'地图框选'}</button>
          {eco && <button type="button" aria-pressed={ecology.rseiLayer} onClick={()=>{if(!ecology.rseiYear)ecology.setRseiYear('2025');ecology.setRseiLayer(!ecology.rseiLayer)}}>RSEI · {ecology.rseiMask==='common'?'三期共同覆盖':'当期覆盖'}</button>}
          {eco && ecology.rseiLayer && <span role="status">{ecology.rseiYear} 年 · {ecologicalLayer?.data ? '全流域有效面积 '+format(ecologicalLayer.data.coverageKm2)+' km²' : ecologicalLayer?.error ? '图层读取失败' : '读取图层中'}</span>}
          <label><input type="checkbox" checked={onlineImagery} onChange={event=>setOnlineImagery(event.target.checked)}/>在线增强</label>
          <button type="button" onClick={()=>{setEntire(!entire);if(!entire){setExpanded(true);setBorder(true)}}}>{entire?'研究窗口':'查看全流域'}</button>
          <details className="workspace-layers"><summary>图层</summary><div>{([['地形影像',relief,setRelief],['河网',rivers,setRivers],['子流域边界',border,setBorder],['扩展河网',expanded,setExpanded]] as const).map(([label,checked,control])=><label key={label}><input type="checkbox" checked={checked} onChange={event=>control(event.target.checked)}/>{label}</label>)}</div></details>
          {drawing && <span>在地图按住并拖动，或在分析条件中输入范围坐标</span>}</>}/></Suspense>}
      {sheet && <Suspense fallback={<section className="workspace-skeleton" aria-label="正在载入数据与复核" role="status">
        <div className="sk-head"><span className="sk-bar sk-title"/><div className="sk-tabs"><span className="sk-bar sk-pill"/><span className="sk-bar sk-pill"/></div></div>
        <div className="sk-grid"><div className="sk-card"><span className="sk-bar"/><span className="sk-bar sk-short"/><span className="sk-bar"/></div><div className="sk-card"><span className="sk-bar"/><span className="sk-bar sk-short"/><span className="sk-bar"/></div></div>
        <p className="sk-caption">正在载入数据来源与逐站复核清单…</p>
      </section>}><ResearchCenter key={scene} mode={scene} status={live.status} error={live.error} report={ecology.report} map={data?.map} mapView={mapCanvas}
        mapControls={managementTab==='remote' && contextResult?<div className="context-remote-controls" aria-label="当前遥感成果图层"><b>Sentinel-2 NDVI · {contextResult.observedAt.slice(0,10)}</b><label><input type="checkbox" checked={contextRemoteVisible} onChange={event=>setContextRemoteVisible(event.target.checked)}/>显示成果</label><label>透明度<input aria-label="左侧遥感成果透明度" type="range" min="0" max="1" step="0.05" value={boardView.opacity ?? .85} onChange={event=>setBoardView({...boardView,opacity:Number(event.target.value)})}/><output>{Math.round((boardView.opacity ?? .85)*100)}%</output></label><button type="button" onClick={()=>setContextRemoteTick(tick=>tick+1)}>定位成果范围</button><span>低 NDVI <i/> 高 NDVI · 透明区域为缺测或掩膜</span></div>:undefined}
        researchScope={ecology.scope} selectedStation={selectedId} onBacktestPreview={setBacktestPredictions} onTestSelect={focusById}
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
        onRemote={(id,result)=>{setContextRemote(result);setContextRemoteVisible(true);setContextRemoteTick(tick=>tick+1);setBoardView({...boardView,remote:id});setSelected(null)}}
        onBacktest={(id,testYear)=>{setYear(testYear);ecology.setYear(String(testYear));focusById(id)}}
        selectedTab={managementTab} onTab={setManagementTab} data={data ?? null} onNavigate={changeScene} onRefresh={refreshLive} onRetryStatus={live.refresh} onCorrection={()=>openAgent('correction')}
        onOpenMeeting={()=>{if(changeScene('dashboard'))setBoardView({...boardView,view:'study',recovery:meetingView(patrolRun)})}}
        onStartDemo={()=>{toggleDemo(true);if(changeScene('dashboard'))setBoardView({...boardView,view:'study',recovery:meetingView(patrolRun)})}}/></Suspense>}
      {scene==='data' && archive && <Suspense fallback={<p className="stage-message">正在加载档案</p>}><ArchivePane key={archive.id} dataset={archive} onClose={()=>setArchive(null)}/></Suspense>}
      {!data && <div className="stage-message data-connection-message" role={response?.error?'alert':'status'}><b>{response?.error ? '未能读取研究资料' : '正在加载流域档案'}</b>{response?.error && <><p>{response.detail}</p><button type="button" onClick={()=>{setDataRetry(value=>value+1);live.refresh()}}>重新连接</button></>}</div>}

      {topicMap && <aside id="topic-left" ref={compact && drawer==='left'?setDrawerElement:undefined} className={'left-stack'+(drawer==='left' ? ' drawer-open' : '')} aria-label="专题分析" role={compact && drawer==='left'?'dialog':undefined} aria-modal={compact && drawer==='left'?true:undefined} inert={compact && drawer!=='left'}>
        {compact && drawer==='left' && <button type="button" className="drawer-close" onClick={()=>setDrawer(null)}>关闭分析面板</button>}
        {special ? <Suspense fallback={<p className="hud panel-loading">正在加载专题</p>}>{topicPanel('left')}</Suspense> : <>
        <section className="hud summary">
          <PanelHeader title={scene==='water' ? '径流摘要' : '年度摘要'} tag={String(year)}/>
          <div className="summary-grid">
            {scene === 'water' && metric === 'discharge' ? <div className="summary-hero">
              <span>{selected?.name ?? '代表站'}年均流量</span><strong>{format(current?.value,1)} <small>m³/s</small></strong>
              <small>GloFAS 模型再分析</small>
            </div> : <div className="summary-hero"><span>{selected?.name ?? '流域站点均值'} NDVI</span>
              <strong>{format(selected ? metric === 'ndvi' ? current?.value : undefined : ndvi?.value,3)}</strong>
              <small>MODIS 年度合成</small></div>}
            <div><span>流域年降水</span><strong>{format(annual?.precip)} <small>mm</small></strong></div>
            <div><span>流域年均温</span><strong>{format(annual?.temp,1)} <small>°C</small></strong></div>
            <div><span>{selected ? '本站林地占比' : '站点平均林地占比'}</span><strong>{format(rollup,1)} <small>%</small></strong></div>
          </div>
        </section>

        <section className="hud trends">
          <PanelHeader title="年度序列" tag={period}/>
          <div className="trend-title">
            <select aria-label="选择时序指标" value={metric} onChange={event => setMetric(event.target.value as Metric)}>
              {Object.entries(metrics).map(([id,meta]) => <option key={id} value={id}>{meta.name}</option>)}
            </select>
            <span>{activeMetric.unit}</span>
          </div>
          <TrendChart points={seriesPoints} year={year} color={activeMetric.color} onSelect={selectYear}/>
          <div className="trend-caption">{selected ? selected.name : metric === 'ndvi' ? '站点均值' : '流域面平均'} <b>{format(current?.value,activeMetric.digits)}</b>
            <small>{metric === 'discharge' && !selected ? '点击水文站查看可用径流序列' : series?.error ? '该站暂无此指标' : current?.value == null ? '该年暂无记录' : String(year)+' 年'}</small></div>
        </section>

        {scene !== 'data' && <section className="hud monthly">
          <PanelHeader title="逐月降水 · mm" tag={months?.data?.scope ?? selected?.name ?? '流域'}/>
          <MonthlyBars rows={months?.data?.rows ?? []}/>
        </section>}
        </>}
        <section className="hud layer-panel">
          <button className="panel-trigger" type="button" onClick={()=>setLayersOpen(!layersOpen)} aria-expanded={layersOpen}><Layers3 size={16}/> 地图图层 <ChevronRight size={16}/></button>
          {layersOpen && <div className="layer-controls">
            <label><span>在线增强</span><input type="checkbox" checked={onlineImagery} onChange={e=>setOnlineImagery(e.target.checked)}/></label>
            {([
              ['卫星影像',relief,setRelief],['金沙江干支流',rivers,setRivers],['子流域边界',border,setBorder],
              ['扩展河网',expanded,setExpanded]
            ] as const).map(([label,checked,control])=><label key={label}><span>{label}</span><input type="checkbox" checked={label==='子流域边界' && eco || checked} onChange={e=>control(e.target.checked)} disabled={label==='扩展河网' && !data?.map.expandedRiverUrl || label==='子流域边界' && eco}/></label>)}
          </div>}
        </section>
      </aside>}

      <div className="map-title" hidden={!topicMap}><Waves size={16}/><span>{sceneCaptions[scene]}</span><small>{entire ? '全流域' : '地形窗口'}</small>
        {compact && topicMap && <>
          <button type="button" aria-controls="topic-left" aria-expanded={drawer==='left'} aria-haspopup="dialog" onClick={()=>setDrawer('left')}>专题分析</button>
          <button type="button" aria-controls="topic-right" aria-expanded={drawer==='right'} aria-haspopup="dialog" onClick={()=>setDrawer('right')}>证据与工具</button>
        </>}
        <label className="map-indicator">数值 <select aria-label="地图气泡指标" value={mapIndicator} onChange={event=>setMapIndicator(event.target.value as WarningIndicator)}>
          {(Object.keys(warningIndicators) as WarningIndicator[]).map(id=><option key={id} value={id}>{warningIndicators[id].name}</option>)}
        </select></label>
        {['ecology','vegetation','forecast'].includes(scene) && <button type="button" onClick={()=>changeScene(eco?'vegetation':'ecology')}>
          {eco?'地图探索':'返回评估'}
        </button>}
        {eco && <button type="button" aria-pressed={ecology.rseiLayer} onClick={()=>{
          if (!ecology.rseiYear) ecology.setRseiYear('2025')
          ecology.setRseiLayer(!ecology.rseiLayer)
        }}>RSEI 图层</button>}
        {(eco || future) && <button type="button" aria-pressed={drawing} onClick={()=>setDrawing(!drawing)}>{drawing?'取消框选':'地图框选'}</button>}
        {drawing && <span role="status">按住地图拖动选择范围，也可在分析面板输入坐标</span>}
        {data?.map.expandedRiverBounds && <button type="button" onClick={()=>{setEntire(!entire);setSelected(null);setLocation(null);if(!entire){setExpanded(true);setBorder(true)}}}>{entire ? '回到三维' : '查看全流域'}</button>}</div>
      <div className="map-footer" hidden={!topicMap}>
        <span><i/> 金沙江干流</span>
        {!special && <span><i className="monitor-dot"/> 研究站点</span>}
        {opsScene && <span><i className="monitor-dot"/> 梯级水电工程</span>}
        {flood && <span className="flood-legend"><i className="monitor-dot"/> 历史模拟站点</span>}
        {warning && <span><i className="monitor-dot"/> 相对分位筛查 · 非实时</span>}
        {eco && (ecologicalLayer?.data ? <span className="rsei-key" title="颜色分级从低到高，灰色表示无有效像元"><i/> {ecologicalLayer.data.year} RSEI · {ecologicalLayer.data.mask==='common'?'三期共同覆盖':'各期覆盖'}</span> : <span><i className="monitor-dot"/> 评估站点</span>)}
        {location && <span><i className="location-dot"/> 档案位置</span>}
        <span className="map-provenance">DEM · Mapzen / SRTM · 地形 1×；河流符号非实宽</span>
        {scene==='vegetation' && <span>站点颜色表示 {year} 年 NDVI</span>}
        {expanded || data?.map.mainstemProductUrl ? <span>HydroRIVERS v1 · HydroSHEDS © WWF</span> : null}
        <button onClick={()=>setMutedMap(!mutedMap)}>{mutedMap ? '显示面板' : '专注地图'}</button>
      </div>

      {topicMap && <aside id="topic-right" ref={compact && drawer==='right'?setDrawerElement:undefined} className={'right-stack'+(drawer==='right' ? ' drawer-open' : '')} aria-label="流域数据和站点" role={compact && drawer==='right'?'dialog':undefined} aria-modal={compact && drawer==='right'?true:undefined} inert={compact && drawer!=='right'}>
        {compact && drawer==='right' && <button type="button" className="drawer-close" onClick={()=>setDrawer(null)}>关闭证据面板</button>}
        <nav className="scene-breadcrumb" aria-label="当前位置"><span>金沙江</span><ChevronRight size={12}/><span>{sceneGroup(scene)}</span><ChevronRight size={12}/><strong>{sceneCaptions[scene]}</strong>{selected && <><ChevronRight size={12}/><strong>{selected.name}</strong></>}</nav>
        {comparison && !special && <section className="hud compare-panel" aria-label="A/B 差值面板"><PanelHeader title="A/B 差值" tag={activeMetric.name}/>
          <dl><div><dt>现值 · {year}</dt><dd>{format(current?.value,activeMetric.digits)}</dd></div>
            <div><dt>对照 · {compareYear}</dt><dd>{format(compared?.value,activeMetric.digits)}</dd></div>
            <div><dt>差值</dt><dd className={worsening?'worse':''}>{difference===null?'—':(difference>0?'+':'')+format(difference,activeMetric.digits)}</dd></div>
            <div><dt>变化率</dt><dd className={worsening?'worse':''}>{difference===null || !compared?.value?'—':(difference>0?'+':'')+format(difference/Math.abs(compared.value)*100,1)+'%'}</dd></div></dl>
        </section>}
        {special ? <Suspense fallback={<p className="hud panel-loading">正在加载专题</p>}>{topicPanel('right')}</Suspense> : scene === 'data' ? <section className="hud source-panel"><PanelHeader title="数据目录"/><SourceList catalog={data?.catalog ?? []} onSelect={setArchive}/></section> : <>
          {selected && <section className="hud station-inspector">
            <PanelHeader title={selected.name} actions={<button className="icon-btn" type="button" onClick={()=>setSelected(null)} aria-label="清除站点选择"><X size={16}/></button>}/>
            <StationInformation station={selected} point={metric === 'ndvi' ? current : undefined}/>
          </section>}

          <section className="hud station-panel">
            <PanelHeader title={scene==='water' ? '径流档案站点' : '监测站点'} tag={data ? (scene==='water' ? stationIds?.length ?? 0 : data.stations.length)+' 站' : undefined}/>
            <label className="search"><Search size={15}/><input aria-label="搜索站点" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索站名或分区"/></label>
            <div className="station-list">
              {filtered.map(station => <button type="button" key={station.id} className={'station-row'+(selected?.id===station.id ? ' selected' : '')} onClick={()=>focusStation(station)}>
                <span className="station-icon"><MapPin size={15}/></span><span><b>{station.name}</b><small>{station.type} · {station.zone}</small></span>
                <span className="station-elevation">{format(station.elevation)} <small>m</small></span><ArrowUpRight size={13}/>
              </button>)}
              {!filtered.length && <p className="empty-list">{data ? '没有匹配的站点' : '正在读取站点'}</p>}
            </div>
          </section>
          {!selected && <section className="hud coverage-panel"><PanelHeader title="档案覆盖"/>
            <div className="coverage-body">
              <div className="coverage-ring" style={{background:'conic-gradient(#63befa 0 '+((data?.runoffStations?.length ?? 0)/Math.max(1,data?.stations.length ?? 1)*100)+'%,#203c59 0)'}}>
                <b>{data?.stations.length ?? '—'}<small>总览站点</small></b></div>
              <dl><div><dt><Waves size={13}/> 模型径流</dt><dd>{data?.runoffStations?.length ?? '—'} 站</dd></div>
                <div><dt><ChartNoAxesCombined size={13}/> 气候序列</dt><dd>{data ? data.climate.length : '—'} 年</dd></div></dl>
            </div>
          </section>}
        </>}
      </aside>}
    </div>

    {!studyOpen && !sheet && !overview && !eco && <div className="timeline-dock">
      <div className="timeline-row">
        <div className="timeline-stations"><small>{analysisWorkspace?'评估范围':'研究站点'}</small><strong>{timelineCount ?? '—'}<small> 站</small></strong></div>
        {flood ? <Suspense fallback={null}><FloodTimeline replay={replay}/></Suspense> : !special ? <section className={'timebar'+(comparison?' compare-on':'')} aria-label="观测年份时间轴">
      <button type="button" onClick={play} className="play" aria-label={playing ? '暂停播放' : comparison ? '同步播放 A/B' : '播放年份'} disabled={!years.length}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>
      {comparison ? <div className="compare-axes">
        {([['A 现值',year,index,(value:number)=>selectYear(value)],['B 对照',compareYear,compareIndex,(value:number)=>{setCompareYear(value);setPlaying(false)}]] as const).map(([label,value,at,change])=><div className="compare-axis" key={label}>
          <span>{label}</span><strong>{value}</strong><div className="scrubber"><input aria-label={label+'年份'} type="range" min="0" max={Math.max(0,years.length-1)} value={at}
            onChange={event=>change(years[Number(event.target.value)] ?? value)} disabled={!years.length}/></div></div>)}
        <label className="compare-blend">NDVI 图层 A/B <input aria-label="A/B 图层透明度" type="range" min="0" max="100" value={Math.round(blend*100)} onChange={event=>setBlend(Number(event.target.value)/100)}/></label>
      </div> : <><div className="year"><small>观测年份</small><strong>{years.length ? year : '—'}</strong></div>
        <div className="scrubber"><input aria-label="观测年份" aria-valuetext={String(year)} type="range" min="0" max={Math.max(0, years.length-1)} value={index} onChange={event=>selectYear(years[Number(event.target.value)] ?? year)} disabled={!years.length}/>
          <div><span>{years[0]}</span><span>{years[Math.floor(years.length/2)]}</span><span>{years.at(-1)}</span></div></div></>}
      <button type="button" className="compare-toggle" aria-pressed={comparison} onClick={()=>{setComparison(!comparison);setPlaying(false);if(!comparison)setCompareYear(years[Math.max(0,index-1)] ?? year)}}>A/B 对比 {comparison?'开':'关'}</button>
      {!comparison && <div className="timeline-meta"><span>数据口径</span><b>{metric === 'ndvi' ? '遥感年度合成' : metric === 'discharge' ? '历史模型径流' : '气候再分析'}</b></div>}
        </section> : <div className="timeline-context"><span>{sceneCaptions[scene]}</span><span>{dashboard ? '年度指标 · 等级为经验敏感性，非灾害概率' : future?'预报有效至 '+dateTime(forecastSnapshot?.validTo):'研究资料 · '+(ecology.year?ecology.year+' 年':'台账基准')+' · 非实时生态状态'}</span></div>}
      </div>
    </div>}

  </main>
  {AgentWindow ? <AgentWindow open={agentOpen} hidden={helpOpen || !agentOpen} modal={agentTool==='correction'} onElement={setAgentElement}
    onOpen={()=>openAgent('assistant')} onClose={()=>setAgentOpen(false)} title={agentTool==='assistant'?'证据助手':'区域修正与复核'}
    context={<>{recoveryOpen&&!yearsOpen?'森林恢复 · '+(boardView.recovery?.cell ?? '样区'):selected?.name ?? ecology.report?.scope.name ?? '全流域研究站点'} · {recoveryOpen&&!yearsOpen?windowLabel:ecology.year || '台账基准'} · {readOnly?'浏览器工作台':'研究数据服务'}</>}>
    <Suspense fallback={<p role="status">正在加载研究工具…</p>}><div hidden={agentTool!=='assistant'}>{ecologyPane('assistant')}</div>{agentTool==='correction' && ecologyPane('correction')}</Suspense>
  </AgentWindow> : agentOpen && <section ref={setAgentElement} className="agent-loading" role="dialog"
    aria-label="研究工具" aria-modal={agentTool==='correction'} onKeyDown={event=>{if(event.key==='Escape')setAgentOpen(false)}}>
    <span role="status">{agentFailed?'研究工具未能加载。请检查网络后重新打开。':'正在加载研究工具…'}</span>
    <button type="button" autoFocus onClick={()=>setAgentOpen(false)}>{agentFailed?'关闭':'取消加载'}</button>
  </section>}
  {glossaryOpen && <Suspense fallback={null}><GlossaryModal open={glossaryOpen} onClose={()=>setGlossaryOpen(false)}/></Suspense>}
  {helpOpen && <div className="help-backdrop"><section ref={setHelpElement} role="dialog" aria-modal="true" aria-labelledby="help-title" className="help-dialog">
    <button type="button" className="guide-close" aria-label="关闭功能指南" onClick={closeHelp}><X size={20}/></button>
    <span className="eyebrow">功能指南 · 按问题选择入口</span><h2 id="help-title">你想了解什么？</h2><p>查资料 → 选范围和年份 → 看结论与依据 → 保存成果。计算结果会随条件自动更新。</p>
    <div className="feature-guide">{navScenes.map(({id,name,purpose,icon:Icon})=><button type="button" key={id} onClick={()=>{closeHelp();openPrimary(id)}}><Icon size={20}/><b>{name}</b><span>{purpose}</span><small>{{meeting:'核对偏干事件森林小格（约 463 m）绿度与简报核查。',dashboard:'查看 20 站 2015—2025 年历年变化、全流域与单站生态评估。',methods:'核对数据来源、EEI 公开数据对照、复核提示、单模型回测与成果归档。'}[id]}</small></button>)}</div>
    <h3>也可以直接开始一个研究任务</h3>
    <div className="help-tasks"><button type="button" onClick={()=>startTask('current')}><Leaf size={25}/><b>了解当前生态状况</b><span>从全流域 20 站或石鼓站 2025 年研究资料开始，查看 EEI 生态筛查指数与输入依据。</span></button>
      <button type="button" onClick={()=>startTask('change')}><ChartNoAxesCombined size={25}/><b>比较两期变化</b><span>比较 2020 与 2025 的共同样本，核对固定背景与年度输入。</span></button>
      {!publicBuild && <button type="button" onClick={()=>startTask('future')}><Waves size={25}/><b>查看未来七天压力</b><span>查看有有效期的气象驱动。生态胁迫仍为待校准的研究试验。</span></button>}</div>
    <p className="research-notice">历史资料、模型预报和假设情景分别标注。当前未接入分钟级遥测；没有有效资料时不输出确定风险。</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:10,alignItems:'center'}}>
      <button type="button" className="help-skip" onClick={closeHelp}>返回工作台</button>
      {!publicBuild && <><button type="button" className="help-skip" onClick={()=>{closeHelp();toggleDemo(true);if(changeScene('dashboard'))setBoardView({...boardView,view:'study',recovery:meetingView(patrolRun)})}}>开启 ≤3 分钟连续实录导引</button>
      <button type="button" className="help-skip" onClick={()=>{closeHelp();openData('compliance')}}>合规与权威指标核对</button></>}
    </div><small>按数字键 1 至 3 可切换主导航。</small>
  </section></div>}
  </div>
}
