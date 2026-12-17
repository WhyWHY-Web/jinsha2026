import { mkdir,readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeRuntimeJson } from './runtime-json.ts'
import { appendClimateReview,validateClimateReviewState,visibleClimateReviews } from './climate-review-core.ts'
import type { ClimateReviewPair,ClimateReviewState } from './climate-review-types.ts'

export function createClimateReviewStore(file:string,readPairs:()=>Promise<readonly ClimateReviewPair[]>) {
  let state:ClimateReviewState={revision:0,entries:[]},tail=Promise.resolve()
  const ready=(async()=>{
    let loaded:ClimateReviewState
    try{loaded=JSON.parse(await readFile(file,'utf8'))}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error}
    state=validateClimateReviewState(loaded)
  })()
  void ready.catch(()=>{})
  return {
    async list(){await ready;return structuredClone(visibleClimateReviews(state))},
    async append(input:Record<string,unknown>) {
      // shortcut: 单进程内串行写入；需要多服务共同核查时改用 SQLite 事务。
      const operation=tail.then(async()=>{
        await ready
        const next=appendClimateReview(state,input,await readPairs())
        await mkdir(dirname(file),{recursive:true});await writeRuntimeJson(file,next);state=next
        return structuredClone(visibleClimateReviews(next))
      })
      tail=operation.then(()=>{},()=>{});return operation
    },
  }
}
