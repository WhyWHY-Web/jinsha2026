import { createHash,randomUUID } from 'node:crypto'
import { mkdir,readFile } from 'node:fs/promises'
import { dirname,resolve } from 'node:path'
import { WorkflowError } from './workflow.ts'
import { writeRuntimeJson } from './runtime-json.ts'
import { fieldPreview,fieldImportReason,fieldWindow } from './field-core.ts'
import type { FieldImport,FieldState } from './field-core.ts'

export { fieldColumns } from './field-core.ts'

export function previewFieldCsv(csv:unknown,state:FieldState={revision:0,imports:[]},now=Date.now()) {
  const preview=fieldPreview(csv,state,now)
  return {...preview,previewHash:createHash('sha256').update(JSON.stringify(preview)).digest('hex')}
}
export function createFieldDataStore(file:string,legacyFile?:string) {
  let state:FieldState={revision:0,imports:[]},tail=Promise.resolve()
  async function persist(next:FieldState) {
    await mkdir(dirname(file),{recursive:true})
    await writeRuntimeJson(file,next)
    state=next
  }
  const ready=(async()=>{
    try{state=JSON.parse(await readFile(file,'utf8'));return}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
    if(legacyFile && resolve(legacyFile)!==resolve(file)){
      let legacy:string
      try{legacy=await readFile(legacyFile,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error}
      await persist(JSON.parse(legacy))
    }
  })()
  void ready.catch(console.error)
  return {
    async list(){await ready;return fieldWindow(state)},
    async preview(csv:unknown){await ready;return previewFieldCsv(csv,state)},
    async commit(input:Record<string,unknown>) {
      const operation=tail.then(async()=>{
        await ready
        const preview=previewFieldCsv(input.csv,state)
        if(preview.previewHash!==input.previewHash)throw new WorkflowError('导入预览已变化，请重新预览',409)
        if(preview.errors.length || !preview.records.length)throw new WorkflowError('有错误或没有新增记录，不能发布导入')
        const batch:FieldImport={id:randomUUID(),at:new Date().toISOString(),reason:fieldImportReason(input.reason),records:preview.records}
        const next={revision:state.revision+1,imports:[...state.imports,batch]}
        await persist(next)
        return batch
      })
      tail=operation.then(()=>{},()=>{});return operation
    },
  }
}
