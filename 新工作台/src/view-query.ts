import {meetingView,readStudyView,writeStudyView,type StudyView} from './recovery-view.ts'
import {studyWindow,windowIssue,inStudyYear} from '../server/study-window.ts'
import type { Metric, Scene } from './data'

export type CameraView = { lon:number; lat:number; zoom:number }
export const studyPages=['overview','site','test','field','sources'] as const
export const studyDrops=[0,.01,.02,.03,.04,.05] as const
export type DashboardView = { view:'charts'|'map'|'study'; metric:'risk'|'ndvi'|'eei'|'coverage'|'rsei'; level:string; ndvi?:'station'|'history'|'annual'; remote?:string; opacity?:number
  recovery?:StudyView; plot?:'scatter'; queue?:'candidate'|'missing'; climateSource?:'ledger'; lost?:'1'; fold?:string
  study?:typeof studyPages[number]; drop?:number; budget?:number; plan?:'decline'|'rain'|'low' }
export const dashboardLevels = ['全部','高','中','低','无法评估']
export type ViewQuery = {
  windowReset?:boolean; scene:Scene; station:string | null; year:number | null; metric:Metric;
  relief:boolean; rivers:boolean; border:boolean; expanded:boolean; entire:boolean;
  mapIndicator:'precipitation'|'temperature'|'forest'|'eei'; rsei:boolean; rseiYear:string;
  camera:CameraView | null
  scope:string; bbox:string; scenario:string; compareYear:string;
  analysis:'current'|'change'|'sensitivity'; forecastBatch:string; forecastDay:string; forecastStation:string; run:string
  online:boolean; flat:boolean; model:boolean
  rseiMask:'common'|'annual'
  workspaceView:'chart'|'map'|'trend'|'stations'|'results'|'tools'
  stationIds?:string; region?:string; rseiCompareYear?:string
  dashboard?:DashboardView; stationEvidence?:boolean; dispatchEvent?:string
}

const scenes: Scene[] = ['dashboard','overview','ecology','vegetation','water','engineering','dispatch','flood','quality','emergency','warning','data','forecast','methods','results']
const metrics: Metric[] = ['ndvi','temperature','precipitation','evapotranspiration','discharge']
const indicators = ['precipitation','temperature','forest','eei'] as const
const validNumber = (value:string | null, min:number, max:number) => value !== null && value.trim() !== '' && Number.isFinite(Number(value)) && Number(value)>=min && Number(value)<=max ? Number(value) : null

export function readViewQuery(search = window.location.search, onlineDefault = true): ViewQuery {
  const q = new URLSearchParams(search)
  const lon = validNumber(q.get('lon'),-180,180), lat = validNumber(q.get('lat'),-85,85), zoom = validNumber(q.get('zoom'),0,24)
  const checked=new URLSearchParams(q)
  checked.delete('year','baseline')
  const reset=!!windowIssue(checked)
  if(reset) {
    q.set('year',String(studyWindow.to))
    q.set('compareYear',String(studyWindow.to-1))
    for(const key of ['rseiYear','rseiCompareYear','monitorYear','run','fold','trendYear','trendBase'])q.delete(key)
  }
  const year = validNumber(q.get('year'),studyWindow.from,studyWindow.to)
  const fold=q.get('fold')?.split('.')
  const validFold=fold?.length===3 && inStudyYear(Number(fold[0])) && inStudyYear(Number(fold[1])) && Number(fold[0])<Number(fold[1]) && Number(fold[1])<(year ?? studyWindow.to) && /^[a-z0-9_-]{1,64}$/.test(fold[2])
  const scene=scenes.find(value=>value===q.get('scene')) ?? 'dashboard'
  const home=scene==='dashboard'&&!['board','boardMetric','remote','study','station','year','plan','drop','scope','budget','mode','pane','runId'].some(k=>q.has(k))
  const recovery=q.get('mode')==='recovery'||home
  const studyView=recovery?readStudyView(q):undefined
  if(home&&studyView){
    studyView.page='years'
    studyView.trendStation??='shigu'
    studyView.trendYear=studyWindow.to
    studyView.trendBase=studyWindow.from
    studyView.trendMode='difference'
    studyView.trendScope='all'
  }
  if(studyView&&(home||studyView.page==='years'&&!studyView.trendMode&&!studyView.trendStation)){
    studyView.trendYear??=studyWindow.to
    studyView.trendBase??=studyWindow.from
    studyView.trendMode??='difference'
    studyView.trendScope??='all'
  }
  const station=q.get('station') || null
  const dispatch=q.get('dispatchEvent')
  const scope=q.get('scope') || 'basin'
  const study=studyPages.find(page=>page===q.get('study'))
  const drop=q.has('drop')?studyDrops.find(value=>String(value)===q.get('drop')):undefined
  const budget=validNumber(q.get('budget'),1,20)
  const plan=(['decline','rain','low'] as const).find(value=>value===q.get('plan'))
  const legacyStationScope=(scene==='ecology' || scene==='forecast') && station && scope!=='stations'
    && !scope.startsWith('station:') && q.get('inspect')!=='1'
  return {
    ...(reset?{windowReset:true}:{}),scene,station,year:year !== null && Number.isInteger(year) ? year : null,
    ...(scene==='dispatch' && dispatch && /^\d{4}-[a-z0-9-]{1,64}$/.test(dispatch) && inStudyYear(Number(dispatch.slice(0,4)))?{dispatchEvent:dispatch}:{}),
    metric:metrics.find(value=>value===q.get('metric')) ?? 'ndvi',
    relief:q.get('relief') !== '0', rivers:q.get('rivers') !== '0', border:q.get('border') === '1',
    expanded:q.get('expanded') === '1', entire:q.get('entire') === '1',
    mapIndicator:indicators.find(value=>value===q.get('indicator')) ?? 'precipitation',
    rsei:q.get('rsei') === '1', rseiYear:q.get('rseiYear') ?? '',
    camera:lon !== null && lat !== null && zoom !== null ? {lon,lat,zoom} : null,
    scope:legacyStationScope?'station:'+station:scope, bbox:q.get('bbox') || '',
    scenario:['baseline','restoration','degradation','drought','wet','warming'].find(value=>value===q.get('scenario')) ?? 'baseline',
    compareYear:/^\d{4}$/.test(q.get('compareYear') ?? '') ? q.get('compareYear')! : '',
    analysis:q.get('analysis') === 'change' ? 'change' : q.get('analysis') === 'sensitivity' ? 'sensitivity' : 'current',
    forecastBatch:/^[a-f0-9]{24}$/.test(q.get('batch') ?? '') ? q.get('batch')! : '',
    forecastDay:/^\d{4}-\d{2}-\d{2}$/.test(q.get('day') ?? '') ? q.get('day')! : '',
    forecastStation:/^[a-z0-9_-]{1,64}$/i.test(q.get('forecastStation') ?? '') ? q.get('forecastStation')! : '',
    run:/^[a-f0-9]{64}$/.test(q.get('run') ?? '') ? q.get('run')! : '',
    online:q.get('online')==='0'?false:q.get('online')==='1' || onlineDefault,flat:q.get('flat')==='1',
    model:q.get('model')!=='0',
    rseiMask:q.get('mask')==='annual'?'annual':'common',
    rseiCompareYear:/^\d{4}$/.test(q.get('rseiCompareYear') ?? '') ? q.get('rseiCompareYear')! : '',
    stationIds:q.get('stationIds') ?? '', region:q.get('region') ?? '',
    dashboard:{view:q.get('board')==='charts'?'charts':q.get('board')==='study'?'study':q.has('board') || q.has('remote') || q.has('boardMetric')?'map':'study',
      ...(studyView?{recovery:studyView}:{}),
      ...(q.get('plot')==='scatter'?{plot:'scatter'}:{}),
      ...(q.get('queue')==='candidate'?{queue:'candidate'}:q.get('queue')==='missing'?{queue:'missing'}:{}),
      ...(q.get('climateSource')==='ledger'?{climateSource:'ledger'}:{}),
      ...(q.get('lost')==='1'?{lost:'1'}:{}),...(validFold && study==='test'?{fold:fold.join('.')}:{}),
      ...(plan?{plan}:{}),...(study?{study}:{}),...(drop!==undefined?{drop}:{}),...(budget && Number.isInteger(budget)?{budget}:{}),
      metric:(['ndvi','eei','coverage','rsei'] as const).find(value=>value===q.get('boardMetric')) ?? 'risk',
      ...(/^[a-f0-9-]{36}$/.test(q.get('remote') ?? '')?{remote:q.get('remote')!}:{}),...(validNumber(q.get('opacity'),0,1)!==null?{opacity:Number(q.get('opacity'))}:{}),
      level:dashboardLevels.find(level=>level===q.get('boardLevel')) ?? '全部',
      ...(q.get('boardNdvi')==='history'?{ndvi:'history'}:q.get('boardNdvi')==='annual'?{ndvi:'annual'}:{})},
    stationEvidence:q.get('evidence')==='1',
    workspaceView:q.get('evidence')==='1'?'results':
      (['chart','map','trend','stations','results','tools'] as const).find(view=>view===q.get('view')) ?? (q.get('rsei')==='1'?'map':'chart'),
  }
}

export function writeViewQuery(view:ViewQuery, url = new URL(window.location.href)) {
  const q = url.searchParams
  // A stale legacy range must not reset a new selection again on reload.
  for(const field of ['from','to','startYear','endYear','monitorYear','baseYear','targetYear']){
    if(q.getAll(field).some(v=>!/^\d{4}$/.test(v)||!inStudyYear(Number(v))))q.delete(field)
  }
  q.set('scene',view.scene)
  if(view.scene==='dispatch' && view.dispatchEvent)q.set('dispatchEvent',view.dispatchEvent)
  else q.delete('dispatchEvent')
  if(view.scene!=='methods'){q.delete('climateAudit');q.delete('sourceView')}
  if (view.station) q.set('station',view.station); else q.delete('station')
  if (view.year !== null) q.set('year',String(view.year)); else q.set('year','baseline')
  if (view.metric!=='ndvi') q.set('metric',view.metric); else q.delete('metric')
  const boolDefaults={relief:true,rivers:true,border:false,expanded:false,entire:false,rsei:false,online:true,flat:false,model:true} as const
  for (const key of ['relief','rivers','border','expanded','entire','rsei','online','flat','model'] as const) {
    if(view[key]!==boolDefaults[key])q.set(key,view[key]?'1':'0')
    else q.delete(key)
  }
  if(view.mapIndicator!=='precipitation')q.set('indicator',view.mapIndicator);else q.delete('indicator')
  if (view.rseiYear) q.set('rseiYear',view.rseiYear); else q.delete('rseiYear')
  if (view.camera) {
    q.set('lon',view.camera.lon.toFixed(5));q.set('lat',view.camera.lat.toFixed(5));q.set('zoom',view.camera.zoom.toFixed(2))
  } else {q.delete('lon');q.delete('lat');q.delete('zoom')}
  if(view.scope!=='basin'||((view.scene==='ecology'||view.scene==='forecast')&&view.station))q.set('scope',view.scope);else q.delete('scope')
  if(view.scenario!=='baseline')q.set('scenario',view.scenario);else q.delete('scenario')
  if(view.analysis!=='current'||view.scene==='ecology')q.set('analysis',view.analysis);else q.delete('analysis')
  if((view.scene==='ecology' || view.scene==='forecast') && view.station && !view.scope.startsWith('station:') && view.scope!=='stations')q.set('inspect','1')
  else q.delete('inspect')
  if(view.rseiMask!=='common')q.set('mask',view.rseiMask);else q.delete('mask')
  if(view.workspaceView!==(view.rsei?'map':'chart'))q.set('view',view.workspaceView);else q.delete('view')
  writeStudyView(q,view.scene==='dashboard'?view.dashboard?.recovery:undefined)
  if (view.dashboard) {
    for(const key of ['study','drop','budget','plan','plot','queue','climateSource','lost','fold'] as const) {
      const value=view.dashboard[key]
      if(value!=null)q.set(key,String(value));else q.delete(key)
    }
    if(view.dashboard.remote)q.set('remote',view.dashboard.remote);else q.delete('remote')
    if(view.dashboard.opacity!==undefined)q.set('opacity',String(view.dashboard.opacity));else q.delete('opacity')
    const needsBoard=view.dashboard.view!=='study' || Boolean(view.dashboard.remote || view.dashboard.metric!=='risk')
    if(needsBoard)q.set('board',view.dashboard.view);else q.delete('board')
    if(view.dashboard.metric!=='risk')q.set('boardMetric',view.dashboard.metric);else q.delete('boardMetric')
    if(view.dashboard.level!=='全部')q.set('boardLevel',view.dashboard.level);else q.delete('boardLevel')
    if(view.dashboard.ndvi && view.dashboard.ndvi!=='station')q.set('boardNdvi',view.dashboard.ndvi)
    else q.delete('boardNdvi')
  }
  if (view.stationEvidence) q.set('evidence','1');else q.delete('evidence')
  for (const [key,value] of [['stationIds',view.scope==='stations'?view.stationIds:''],['region',view.scope==='stations'?view.region:''],['rseiCompareYear',view.rseiCompareYear]] as const) {
    if (value) q.set(key,value);else q.delete(key)
  }
  for (const [key,value] of [['bbox',view.bbox],['compareYear',view.compareYear],['batch',view.forecastBatch],['day',view.forecastDay],['forecastStation',view.forecastStation],['run',view.run]]) {
    if (value) q.set(key,value); else q.delete(key)
  }
  return url
}
