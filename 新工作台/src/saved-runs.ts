import type {RunInfo,ResultCell,Totals,Filter,Group,TrialChecks} from '../server/recovery-types.ts'
import type {StudyView} from './recovery-view.ts'
import type { AssessmentReport, RseiPair } from './ecology-types'
import type { ForecastSnapshot } from '../server/live-types'
import type { ForecastAnalysis } from '../server/forecast-model'
import type { MeetingState } from './meeting-storage.ts'
import { assessmentDigest } from '../server/assessment-integrity.ts'
import { inSavedWindow } from '../server/evidence.ts'
import { windowLabel } from '../server/study-window.ts'

export { inSavedWindow, verifySaved } from '../server/evidence.ts'

export type RecoveryPacket={
  runId:string;selection:string;filter:Filter;cells:ResultCell[];info:RunInfo;totals:Totals;groups:Group[]
  view:StudyView;source:string;digest:string;validation?:TrialChecks
}
export type SavedRecovery=SavedBase & {kind:'recovery';packet:RecoveryPacket}
type SavedBase={schema:'jinsha-evidence-v1';id:string;title:string;savedAt:string;viewUrl:string}
type ForecastSelection={scope:string;bbox:string;day:string;scopeName?:string;stationIds?:string;region?:string}
type SavedForecast=SavedBase & {kind:'forecast';snapshot:ForecastSnapshot;selection:ForecastSelection;analysis?:ForecastAnalysis}
type SavedRsei=SavedBase & {kind:'rsei';pair:RseiPair;areaId:string;sensors:{start:string;end:string}}
export type SavedRun=(SavedBase & {kind:'assessment';report:AssessmentReport}) |
  SavedForecast | SavedRsei | SavedRecovery

export type PresetArchiveEntry={
  run:SavedRecovery
  presetBadge:'示例记录，可删除'
  replacementSlot?:boolean
  adjudicationLabel:string
  meetingSeed:MeetingState
}

export function recoveryEvidence(packet:RecoveryPacket):SavedRecovery{
  const {name,event,spec}=packet.info
  return {schema:'jinsha-evidence-v1',kind:'recovery',id:packet.digest,packet,viewUrl:packet.source,savedAt:new Date().toISOString(),
    title:name+' · '+event.start+' 至 '+event.end+' · '+spec.index+' · '+packet.totals.included+' 格'}
}
const key='jinsha-evidence-v1'
const dismissedKey='jinsha-dismissed-presets-v1'
let presetCache:PresetArchiveEntry[]|null=null

export async function presetArchives():Promise<PresetArchiveEntry[]>{
  if(presetCache)return presetCache
  const mod=await import('./data/preset-archives.json',{with:{type:'json'}})
  presetCache=(mod.default??mod) as unknown as PresetArchiveEntry[]
  return presetCache
}
export function presetArchiveMeta(id:string):PresetArchiveEntry|undefined{
  return presetCache?.find(entry=>entry.run.id===id)
}
function dismissedPresetIds():string[]{
  try{
    const raw=localStorage.getItem(dismissedKey)
    if(!raw)return []
    const parsed=JSON.parse(raw)
    return Array.isArray(parsed)&&parsed.every(item=>typeof item==='string')?parsed:[]
  }catch{return []}
}
function dismissPreset(id:string){
  const current=dismissedPresetIds()
  if(current.includes(id))return
  try{localStorage.setItem(dismissedKey,JSON.stringify([...current,id]))}catch{/* ignore storage limits */}
}
export function assessmentEvidenceUrl(report:AssessmentReport,viewUrl:string) {
  const url=new URL(viewUrl),p=report.run.parameters
  for(const [key,value] of Object.entries({scene:'ecology',scope:p.scope,year:p.year===null?'baseline':String(p.year),
    scenario:p.scenario,analysis:p.compareYear!=null?'change':p.scenario==='baseline'?'current':'sensitivity',run:report.run.sha256}))url.searchParams.set(key,value)
  const focus=url.searchParams.get('station')
  url.searchParams.delete('inspect')
  if(p.scope.startsWith('station:'))url.searchParams.set('station',p.scope.slice(8))
  else if(focus && report.stations.some(station=>station.id===focus))url.searchParams.set('inspect','1')
  else url.searchParams.delete('station')
  if(p.bbox)url.searchParams.set('bbox',p.bbox.join(','));else url.searchParams.delete('bbox')
  if(p.stationIds?.length)url.searchParams.set('stationIds',p.stationIds.join(','));else url.searchParams.delete('stationIds')
  if(p.region)url.searchParams.set('region',p.region);else url.searchParams.delete('region')
  if(p.compareYear!==null)url.searchParams.set('compareYear',String(p.compareYear));else url.searchParams.delete('compareYear')
  return url
}
export function assessmentEvidence(report:AssessmentReport,viewUrl:string):SavedRun {
  return {schema:'jinsha-evidence-v1',kind:'assessment',id:report.run.sha256,title:report.scope.name+' · '+(report.comparison?report.comparison.year+' → ':'')+(report.year ?? '台账基准')+' · '+report.scenario.name,
    savedAt:new Date().toISOString(),viewUrl:assessmentEvidenceUrl(report,viewUrl).href,report}
}
export async function forecastEvidence(snapshot:ForecastSnapshot,selection:ForecastSelection,analysis:ForecastAnalysis,viewUrl:string):Promise<SavedForecast> {
  const url=new URL(viewUrl)
  for(const [key,value] of Object.entries({scene:'forecast',batch:snapshot.id,scope:selection.scope,day:selection.day,
    bbox:selection.bbox,stationIds:selection.stationIds,region:selection.region,forecastStation:analysis.stationId,run:'',
    station:selection.scope.startsWith('station:')?selection.scope.slice(8):''})) {
    if(value)url.searchParams.set(key,value);else url.searchParams.delete(key)
  }
  return {schema:'jinsha-evidence-v1',kind:'forecast',id:await assessmentDigest({snapshot,selection,analysis}),title:(selection.scopeName ?? selection.scope)+' · 七天气象驱动'+(selection.day?' · '+selection.day:''),
    savedAt:new Date().toISOString(),viewUrl:url.href,snapshot,selection,analysis}
}
export function rseiEvidenceUrl(pair:RseiPair,areaId:string,viewUrl:string) {
  const url=new URL(viewUrl)
  url.search=new URLSearchParams({scene:'ecology',scope:areaId,view:'results',year:String(pair.endYear),
    compareYear:String(pair.startYear),rsei:'1',rseiYear:String(pair.endYear),rseiCompareYear:String(pair.startYear),
    mask:pair.mask==='pair'?'common':'annual'}).toString()
  return url
}
export async function rseiEvidence(pair:RseiPair,areaId:string,sensors:SavedRsei['sensors'],viewUrl:string):Promise<SavedRsei> {
  const url=rseiEvidenceUrl(pair,areaId,viewUrl)
  const scope=areaId==='basin'?'全流域':'子流域 '+areaId.replace('subbasin:','')
  const snapshot={pair,areaId,sensors}
  return {schema:'jinsha-evidence-v1',kind:'rsei',id:await assessmentDigest(snapshot),title:scope+' · RSEI '+pair.startYear+'–'+pair.endYear,
    savedAt:new Date().toISOString(),viewUrl:url.href,...snapshot}
}
function browserRuns():SavedRun[] {
  const text=localStorage.getItem(key)
  if(!text)return []
  const value=JSON.parse(text)
  if(!Array.isArray(value) || value.some(run=>run.schema!=='jinsha-evidence-v1'))throw new Error('本地成果格式异常，请先备份浏览器存储再修复。')
  return value
}
const staticMode=()=>document.documentElement.dataset.jinshaMode==='public'
async function writeEvidence(body:{action:'save';run:SavedRun}|{action:'remove';id:string}) {
  const response=await fetch('/api/evidence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error ?? '本机成果写入未成功，请重试。')
}
async function mergePresets(base:SavedRun[]):Promise<SavedRun[]>{
  const dismissed=new Set(dismissedPresetIds())
  const existing=new Set(base.map(r=>r.id))
  const presets=(await presetArchives()).filter(entry=>!dismissed.has(entry.run.id)&&!existing.has(entry.run.id)&&inSavedWindow(entry.run)).map(entry=>entry.run)
  return [...base,...presets].sort((a,b)=>b.savedAt.localeCompare(a.savedAt))
}
export async function savedRuns():Promise<SavedRun[]> {
  if(staticMode())return mergePresets(browserRuns().filter(inSavedWindow))
  const response=await fetch('/api/evidence',{cache:'no-store'})
  if(!response.ok)throw new Error('本机成果读取未成功，请重试。')
  const runs=(await response.json() as SavedRun[]).filter(inSavedWindow)
  let previous:SavedRun[]
  try {previous=browserRuns()} catch {return mergePresets(runs)}
  for(const run of previous) {
    if(!inSavedWindow(run)||runs.some(item=>item.id===run.id))continue
    try {await writeEvidence({action:'save',run});runs.push(run)} catch { /* Retain the browser copy if migration fails. */ }
  }
  const pending=previous.filter(run=>!inSavedWindow(run)||!runs.some(item=>item.id===run.id))
  try {if(previous.length)localStorage.setItem(key,JSON.stringify(pending))} catch { /* The original copies remain available. */ }
  return mergePresets([...runs,...pending.filter(inSavedWindow)])
}
export async function saveRun(run:SavedRun) {
  if(!inSavedWindow(run))throw new Error('只能保存 '+windowLabel+' 年内的研究成果。')
  if(!staticMode())return writeEvidence({action:'save',run})
  const rows=browserRuns()
  if(rows.some(row=>row.id===run.id))return
  if(rows.filter(inSavedWindow).length>=30)throw new Error('已保存 30 份成果，请先导出并移除不再需要的成果。')
  try {localStorage.setItem(key,JSON.stringify([run,...rows]))}
  catch {throw new Error('浏览器存储空间不足，请先下载证据 JSON 备份。')}
}
export async function removeRun(id:string) {
  const presets=await presetArchives().catch(()=>[])
  if(presets.some(entry=>entry.run.id===id))dismissPreset(id)
  if(!staticMode())await writeEvidence({action:'remove',id})
  let rows:SavedRun[]
  try {rows=browserRuns()} catch(error) {if(staticMode())throw error;return}
  if(rows.some(row=>row.id===id&&inSavedWindow(row)))localStorage.setItem(key,JSON.stringify(rows.filter(row=>row.id!==id||!inSavedWindow(row))))
}
