import type { SavedRun } from '../src/saved-runs.ts'
import { assessmentDigest,verifyAssessment } from './assessment-integrity.ts'

export async function verifySaved(run:SavedRun) {
  if(run?.schema!=='jinsha-evidence-v1' || typeof run.id!=='string' || typeof run.title!=='string' || typeof run.viewUrl!=='string')return false
  if(run.kind==='assessment')return run.id===run.report?.run?.sha256 && await verifyAssessment(run.report)
  if(run.kind==='rsei')return Boolean(run.pair?.areas && typeof run.areaId==='string' && Object.hasOwn(run.pair.areas,run.areaId)
    && run.sensors?.start && run.sensors?.end) && run.id===await assessmentDigest({pair:run.pair,areaId:run.areaId,sensors:run.sensors})
  if(run.kind!=='forecast' || !run.snapshot?.stations?.length || !run.selection)return false
  const dataHash=await assessmentDigest({retrievedAt:run.snapshot.retrievedAt,stations:run.snapshot.stations})
  return dataHash===run.snapshot.sha256 && run.snapshot.id===dataHash.slice(0,24)
    && run.id===await assessmentDigest({snapshot:run.snapshot,selection:run.selection,analysis:run.analysis})
}
