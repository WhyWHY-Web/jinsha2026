import { WorkflowError } from './workflow-core.ts'
import {inStudyYear,windowLabel} from './study-window.ts'
import { climateReviewKey,climateReviewSignature } from './climate-review-types.ts'
import type { ClimateReviewEntry,ClimateReviewPair,ClimateReviewState,ClimateReviewStatus } from './climate-review-types.ts'

const statuses=['pending','explained','rejected']
function text(value:unknown,name:string,min:number,max:number) {
  if(typeof value!=='string' || value.trim().length<min || value.length>max)throw new WorkflowError(name+'需填写 '+min+'–'+max+' 字，不能仅填空白')
  return value.trim()
}

export function validateClimateReviewState(loaded:ClimateReviewState) {
  if(!loaded || typeof loaded!=='object' || !Array.isArray(loaded.entries) || loaded.revision!==loaded.entries.length || loaded.entries.some((entry,index)=>
    !entry || entry.id!==index+1 || !statuses.includes(entry.status) || typeof entry.stationId!=='string' || !Number.isInteger(entry.year)
    || !Number.isFinite(Date.parse(entry.at)) || typeof entry.recordSignature!=='string' || typeof entry.reviewer!=='string'
    || typeof entry.source!=='string' || typeof entry.reason!=='string'))throw new WorkflowError('气候核查记录文件格式异常，请保留原文件后检查',500)
  return {revision:loaded.revision,entries:loaded.entries}
}

// Filter after validating and writing the full journal. Revisions and predecessor
// IDs remain stable even when a previous observation is no longer in scope.
export function visibleClimateReviews(state:ClimateReviewState):ClimateReviewState {
  return {revision:state.revision,entries:state.entries.filter(row=>inStudyYear(row.year))}
}
export function appendClimateReview(state:ClimateReviewState,input:Record<string,unknown>,pairs:readonly ClimateReviewPair[],at=new Date().toISOString()) {
  if(!Number.isInteger(input.revision) || Number(input.revision)<0)throw new WorkflowError('请提供有效核查修订号')
  if(input.revision!==state.revision)throw new WorkflowError('核查记录已变化，请重取历史后再提交',409)
  if(typeof input.stationId!=='string' || !Number.isInteger(input.year))throw new WorkflowError('请选择同站同年的对账记录')
  if(!inStudyYear(input.year))throw new WorkflowError('核查限 '+windowLabel+' 年',422)
  const pair=pairs.find(row=>row.stationId===input.stationId && row.year===input.year)
  if(!pair)throw new WorkflowError('该同站同年记录不存在于当前气候对账中',404)
  const recordSignature=climateReviewSignature(pair)
  if(input.recordSignature!==recordSignature)throw new WorkflowError('气候档案已变化，请重新读取原值后核查',409)
  if(typeof input.status!=='string' || !statuses.includes(input.status))throw new WorkflowError('核查状态仅支持待核实、已解释或退回核查')
  const reviewer=text(input.reviewer,'核查署名',2,80),source=text(input.source,'真实来源（文件、链接或记录号）',3,500),reason=text(input.reason,'核查说明',6,2000)
  const previous=state.entries.findLast(entry=>climateReviewKey(entry)===climateReviewKey(pair))
  const entry:ClimateReviewEntry={id:state.revision+1,at,stationId:pair.stationId,year:pair.year,
    status:input.status as ClimateReviewStatus,reviewer,source,reason,recordSignature,previousId:previous?.id ?? null}
  return {revision:state.revision+1,entries:[...state.entries,entry]}
}
