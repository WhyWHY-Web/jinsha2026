import { fieldPreview,fieldImportReason,fieldWindow } from './field-core.js'
import { appendClimateReview,validateClimateReviewState,visibleClimateReviews } from './climate-review-core.js'
import { assessmentDigest } from './assessment-integrity.js'
import { WorkflowError } from './workflow-core.js'
import { readState,updateState } from './browser-state.js'

const emptyFields={revision:0,imports:[]}
const emptyReviews={revision:0,entries:[]}

export function createBrowserRecords(_readJson,readPairs) {
  async function fieldState() {
    const state=await readState('field-data',emptyFields)
    if(!state || !Number.isSafeInteger(state.revision) || state.revision<0 || !Array.isArray(state.imports)
      || state.revision!==state.imports.length || state.imports.some(batch=>!batch || !Array.isArray(batch.records))) {
      throw new WorkflowError('现场资料存储格式异常，请保留资料后检查',500)
    }
    return state
  }
  async function preview(csv,state) {
    const value=fieldPreview(csv,state ?? await fieldState())
    return {...value,previewHash:await assessmentDigest(value)}
  }
  const fieldData={
    list:async()=>fieldWindow(await fieldState()),
    preview,
    async commit(input) {
      const state=await fieldState(),value=await preview(input.csv,state)
      if(value.previewHash!==input.previewHash)throw new WorkflowError('导入预览已变化，请重新预览',409)
      if(value.errors.length || !value.records.length)throw new WorkflowError('有错误或没有新增记录，不能发布导入')
      const batch={id:crypto.randomUUID(),at:new Date().toISOString(),reason:fieldImportReason(input.reason),records:value.records}
      await updateState('field-data',emptyFields,current=>{
        if(current.revision!==state.revision)throw new WorkflowError('导入预览已变化，请重新预览',409)
        return {revision:current.revision+1,imports:[...current.imports,batch]}
      })
      return batch
    },
  }
  const climateReviews={
    async list(){return visibleClimateReviews(validateClimateReviewState(await readState('climate-reviews',emptyReviews)))},
    async append(input) {
      const pairs=await readPairs()
      const saved=await updateState('climate-reviews',emptyReviews,current=>appendClimateReview(validateClimateReviewState(current),input,pairs))
      return visibleClimateReviews(saved)
    },
  }
  return {fieldData,climateReviews}
}
