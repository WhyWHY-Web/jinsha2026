import {eventSets,filterKeys,filterQuery,parseFilter,type EventSet} from '../server/recovery-common.ts'
import type {Filter} from '../server/recovery-types.ts'
import {inStudyYear,studyWindow} from '../server/study-window.ts'
import {annualMetrics as mapMetrics,type YearMetric} from '../server/year-types.ts'
import type {ProjectMetric} from './monitoring-data.ts'
import type {PeriodScope} from '../server/period-assessment.ts'

export const pages=['meeting','map','years','events','groups','validation','reviews','report'] as const
export const patrolTabs=['site','gaps','task'] as const
export const patrolRun='14bd85748b407ac0b91c13b462f01f43'
export {mapMetrics}
export const mapModes=['previous','level','difference','pair'] as const
export const fixedReference=(mode:StudyView['trendMode'])=>mode==='difference'||mode==='pair'
const timeKeys=['trendYear','trendBase','trendMetric','trendStation','trendMode','trendScope','trendFilter'] as const
export const stationFilters={all:'全部站点',flagged:'需复核',conflict:'资料冲突',missing:'观测不足',green:'绿度突变'}
export type StationFilter=keyof typeof stationFilters
export const layers=['delta','progress','quality','altitude','soil','pair'] as const
export const sorts=['id','z','face','clay','impact','confirm','status','rainId'] as const
export const matrixMetrics=['support','decline','confirmed','impact'] as const
export type StudyView={
  patrol?:typeof patrolTabs[number]
  page:typeof pages[number];layer:typeof layers[number];runId?:string;frame?:number;cell?:string;compareCells?:string[];version?:string;linkVersion?:string
  filter:Filter;sort?:typeof sorts[number];desc?:boolean;groupA?:string;groupB?:string;review?:string
  metric?:typeof matrixMetrics[number];block?:number;warning?:string;rainMonth?:string;rainGauge?:number
  zoom?:number;panX?:number;panY?:number;eventSet?:EventSet
  trendYear?:number;trendBase?:number;trendMetric?:YearMetric;trendStation?:string;trendMode?:typeof mapModes[number]
  trendScope?:PeriodScope;trendFilter?:StationFilter
}
export type ChangeView=(patch:Partial<StudyView>,push?:boolean)=>void
export function newStudy():StudyView{return {page:'map',layer:'delta',filter:{}}}
export function meetingView(runId?:string):StudyView{
  return {page:'meeting',layer:'progress',filter:{status:'drop'},runId}
}

export function projectMetricFor(metric:YearMetric='ndvi'):ProjectMetric{
  return metric==='precip'?'precipitation':metric==='temp'?'temperature':metric
}
export function yearMetricFor(metric:ProjectMetric){
  return mapMetrics.find(m=>projectMetricFor(m)===metric)
}
export function yearContext(view:StudyView){
  const year=view.trendYear??studyWindow.to
  const before=fixedReference(view.trendMode)?view.trendBase??studyWindow.from:year>studyWindow.from?year-1:null
  return {id:view.trendStation??'shigu',year,before}
}
// Keep the grid run and its filters. Only an explicit comparison changes the time reference.
export function stationView(view:StudyView,station:string,year:number,metric?:YearMetric,base?:number):StudyView{
  const fixed=inStudyYear(base)&&(base!==year-1||fixedReference(view.trendMode))
  const mode=fixed?(view.trendMode==='pair'?'pair':'difference'):view.trendMode==='level'?'level':'previous'
  return {...view,page:'years',trendStation:station,trendYear:year,trendMetric:metric??view.trendMetric,trendScope:'station',trendFilter:undefined,
    ...(base!==undefined?{trendMode:mode,trendBase:fixed?base:undefined}:{})}
}
export function readStudyView(q:URLSearchParams):StudyView{
  const state=newStudy()
  const rawPane=q.get('pane')
  const pane=rawPane==='repo'?'report':rawPane
  state.page=pages.find(p=>p===pane)??'map'
  state.layer=layers.find(p=>p===q.get('layer'))??'delta'
  for(const key of ['trendYear','trendBase'] as const){
    const val=q.get(key)
    if(val&&/^\d{4}$/.test(val)&&inStudyYear(Number(val)))state[key]=Number(val)
    else if(val)state.warning='链接年份超出研究范围，已恢复默认年。'
  }
  if(q.has('trendMode'))state.trendMode=mapModes.find(m=>m===q.get('trendMode'))
  if(q.has('trendMetric'))state.trendMetric=mapMetrics.find(m=>m===q.get('trendMetric'))
  if(q.has('trendScope'))state.trendScope=(['all','zone','station'] as const).find(s=>s===q.get('trendScope'))
  const filterName=q.get('trendFilter')
  if(filterName&&Object.hasOwn(stationFilters,filterName))state.trendFilter=filterName as StationFilter
  const station=q.get('trendStation')
  if(station&&/^[a-zA-Z0-9_-]{1,64}$/.test(station))state.trendStation=station
  const filter=new URLSearchParams()
  for(const key of filterKeys){
    const v=q.get('grid_'+key)
    if(v)filter.set(key,v)
  }
  try{state.filter=parseFilter(filter)}catch{state.warning='链接筛选值无效，已清除筛选。'}
  const id=q.get('runId'),cell=q.get('cell'),frame=q.get('frame'),review=q.get('review')
  if(id&&/^[a-f0-9]{32}$/.test(id))state.runId=id
  else if(id)state.warning='链接运行号无效，已打开默认试验。'
  state.metric=matrixMetrics.find(m=>m===q.get('matrix'))
  state.eventSet=eventSets.find(s=>s===q.get('eventSet'))
  const block=q.get('block')
  if(block&&/^\d{1,4}$/.test(block))state.block=+block
  const month=q.get('rainMonth'),gauge=q.get('rainGauge')
  if(month&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&inStudyYear(Number(month.slice(0,4))))state.rainMonth=month
  else if(month)state.warning='链接月份超出研究范围，已定位到事件首月。'
  if(gauge&&/^\d{1,4}$/.test(gauge))state.rainGauge=Number(gauge)
  if(q.has('gridVersion'))state.linkVersion=q.get('gridVersion')!
  if(cell&&/^R\d\dC\d\d$/.test(cell))state.cell=cell
  else if(cell)state.warning='链接格号无效，请核对原始证据。'
  const comparisons=[...new Set(q.get('gridCompare')?.split(',').filter(id=>id!==state.cell&&/^R\d\dC\d\d$/.test(id)))]
  if(comparisons.length)state.compareCells=comparisons.slice(0,3)
  if(review&&/^[a-zA-Z0-9_-]{1,48}$/.test(review))state.review=review
  if(frame&&/^\d{1,3}$/.test(frame))state.frame=+frame
  else if(frame)state.warning='链接期次无效，请核对原始证据。'
  const sort=sorts.find(p=>p===q.get('sort'))
  if(sort)state.sort=sort
  if(q.get('desc')==='1')state.desc=true
  for(const key of ['groupA','groupB'] as const)if(q.has(key)){
    try{state[key]=filterQuery(parseFilter(new URLSearchParams(q.get(key)!))).toString()}catch{state.warning='链接中的固定组无效，已解除该组。'}
  }
  for(const key of ['zoom','panX','panY'] as const){
    const v=q.get('grid_'+key)
    if(v&&Number.isFinite(+v)&&(key==='zoom'?+v>=1&&+v<=6:Math.abs(+v)<=2))state[key]=+v
  }
  if(state.page==='meeting'){
    const patrol=patrolTabs.find(tab=>tab===q.get('patrol'))
    if(patrol&&(!id||id===patrolRun))state.patrol=patrol
    if(state.layer!=='quality')state.layer='progress'
    const {status,search}=state.filter
    state.filter={status:status==='unknown'||status==='confirmed'?status:'drop',search}
  }
  return state
}
export function writeStudyView(q:URLSearchParams,v:StudyView|undefined){
  q.delete('patrol')
  for(const key of ['gridVersion','mode','pane','layer','matrix','block','runId','frame','cell','gridCompare','review','sort','desc','groupA','groupB','rainMonth','rainGauge','eventSet',...timeKeys,
    ...[...filterKeys,'zoom','panX','panY'].map(k=>'grid_'+k)])q.delete(key)
  if(!v)return
  q.set('mode','recovery')
  if(v.page!=='map')q.set('pane',v.page)
  if(v.page==='meeting'&&v.patrol&&(!v.runId||v.runId===patrolRun))q.set('patrol',v.patrol)
  if(v.layer!=='delta')q.set('layer',v.layer)
  if(v.metric&&v.metric!=='support')q.set('matrix',v.metric)
  if(v.block!=null)q.set('block',String(v.block))
  if(v.compareCells?.length)q.set('gridCompare',v.compareCells.join(','))
  if(v.desc)q.set('desc','1')
  for(const key of ['runId','frame','cell','sort','groupA','groupB','review','rainMonth','rainGauge','eventSet',...timeKeys] as const)
    if(v[key]!=null)q.set(key,String(v[key]))
  if(v.linkVersion)q.set('gridVersion',v.linkVersion)
  for(const [k,value] of filterQuery(v.filter))q.set('grid_'+k,value)
  for(const key of ['zoom','panX','panY'] as const)if(v[key]!=null)q.set('grid_'+key,String(v[key]))
}
