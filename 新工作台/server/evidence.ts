import type { SavedRun,RecoveryPacket } from '../src/saved-runs.ts'
import { assessmentDigest,verifyAssessment } from './assessment-integrity.ts'

import {filterQuery,makeGroups,parseFilter,resampleImpact,selectCells,statusNames,summarize} from './recovery-common.ts'
import {inStudyDate,inStudyYear,studyWindow,windowIssue} from './study-window.ts'

const studyMonth=(month:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&inStudyDate(month)
const studyDay=(day:string)=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&inStudyDate(day)&&new Date(day).toISOString().slice(0,10)===day
// Live forecasts can extend past the assessment window, but imported snapshots
// must not reintroduce measurements from before the retained archive.
const forecastTime=(time:string)=>Date.parse(time)>=Date.UTC(studyWindow.from,0,1)
export async function verifyRecovery(packet:RecoveryPacket){
  try{
    const {digest,...payload}=packet
    const {runId,view,selection,filter,info,cells,totals,groups,source}=payload
    if(!/^[a-f0-9]{32}$/.test(runId)||runId!==info.runId||runId!==view.runId||
      typeof info.name!=='string'||typeof source!=='string'||typeof info.spec.index!=='string'||
      !Array.isArray(cells)||cells.length!==totals.included||cells.length>441||
      JSON.stringify(info.window)!==JSON.stringify(studyWindow)||
      !studyMonth(info.event.start)||!studyMonth(info.event.end)||info.event.start>info.event.end||
      info.spec.eventId!==info.event.start+'_'+info.event.end||info.event.id!==info.spec.eventId||
      !info.frames.length||!info.frames.every((f,i)=>studyDay(f.start)&&studyDay(f.end)&&f.start<=f.end&&(!i||info.frames[i-1].end<f.start))||
      (view.rainMonth!==undefined&&!studyMonth(view.rainMonth))||
      !/^[0-9a-f]{64}$/.test(info.algorithm)||!/^[0-9a-f]{64}$/.test(info.spec.version))return false
    if(runId!==(await assessmentDigest([studyWindow,info.algorithm,info.spec])).slice(0,32))return false
    const where=filterQuery(filter)
    const canonical=filterQuery(parseFilter(where)).toString()
    if(canonical!==where.toString()||canonical!==filterQuery(view.filter).toString()||selection!==runId+'?'+canonical||
      selectCells(cells,filter).length!==cells.length||new Set(cells.map(c=>c.id)).size!==cells.length||
      !cells.every(c=>/^R\d\dC\d\d$/.test(c.id)&&Object.hasOwn(statusNames,c.status)&&c.delta.length===info.frames.length))return false
    if(digest!==await assessmentDigest(payload)||JSON.stringify(totals)!==JSON.stringify(summarize(cells)))return false
    if(payload.validation){
      if(JSON.stringify(payload.validation.impactRange)!==JSON.stringify(resampleImpact(cells)))return false
      const ids=[...new Set(cells.map(c=>c.rainId))].sort((a,b)=>a-b)
      if(JSON.stringify(payload.validation.blocks)!==JSON.stringify(ids.map(rainId=>({rainId,totals:summarize(cells.filter(c=>c.rainId!==rainId))}))))return false
    }
    // Pre-validation packets included all 40 combinations, even those outside a filter.
    return JSON.stringify(groups)===JSON.stringify(makeGroups(cells,filter,!payload.validation,!!payload.validation&&info.groupFilters==='full'))
  }catch{return false}
}

// Saved comparisons can embed an older baseline or station-level input series
// even when the title and the main assessment year are in range.
function inputsInWindow(value:unknown):boolean {
  if(!value||typeof value!=='object')return true
  if(Array.isArray(value))return value.every(inputsInWindow)
  return Object.entries(value).every(([key,item])=>{
    if(key==='years' && Array.isArray(item))return item.every(inStudyYear)
    if(key==='year'||key.endsWith('Year'))return item==null||inStudyYear(item)
    return inputsInWindow(item)
  })
}
export function inSavedWindow(run:SavedRun):boolean {
  try {
    const params=new URL(run.viewUrl,'https://localhost/').searchParams
    params.delete('year','baseline')
    if(windowIssue(params))return false
    if(run.kind==='assessment')return (run.report.year===null||inStudyYear(run.report.year))&&inputsInWindow(run.report)
    if(run.kind==='rsei')return inStudyYear(run.pair.startYear)&&inStudyYear(run.pair.endYear)&&inputsInWindow(run.pair)
    if(run.kind==='recovery'){
      const {info,view}=run.packet
      return inStudyYear(info.window.from)&&inStudyYear(info.window.to)&&
        studyMonth(info.event.start)&&studyMonth(info.event.end)&&info.frames.every(f=>studyDay(f.start)&&studyDay(f.end))&&
        (view.rainMonth===undefined||studyMonth(view.rainMonth))
    }
    if(run.kind!=='forecast')return false
    const {validFrom,validTo,stations}=run.snapshot
    return forecastTime(validFrom)&&Date.parse(validTo)>=Date.parse(validFrom)&&
      stations.every(station=>station.hours.every(hour=>forecastTime(hour.time)))
  }catch{return false}
}
export async function verifySaved(run:SavedRun) {
  if(run?.schema!=='jinsha-evidence-v1' || typeof run.id!=='string' || typeof run.title!=='string' || typeof run.viewUrl!=='string')return false
  if(!inSavedWindow(run))return false
  if(run.kind==='recovery')return run.id===run.packet?.digest&&run.viewUrl===run.packet.source&&await verifyRecovery(run.packet)
  if(run.kind==='assessment')return run.id===run.report?.run?.sha256 && await verifyAssessment(run.report)
  if(run.kind==='rsei')return Boolean(run.pair?.areas && typeof run.areaId==='string' && Object.hasOwn(run.pair.areas,run.areaId)
    && run.sensors?.start && run.sensors?.end) && run.id===await assessmentDigest({pair:run.pair,areaId:run.areaId,sensors:run.sensors})
  if(run.kind!=='forecast' || !run.snapshot?.stations?.length || !run.selection)return false
  const dataHash=await assessmentDigest({retrievedAt:run.snapshot.retrievedAt,stations:run.snapshot.stations})
  return dataHash===run.snapshot.sha256 && run.snapshot.id===dataHash.slice(0,24)
    && run.id===await assessmentDigest({snapshot:run.snapshot,selection:run.selection,analysis:run.analysis})
}
