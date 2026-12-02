import { readFile,stat } from 'node:fs/promises'
import { join } from 'node:path'
import { searchProductSources } from './agent-knowledge.ts'

export const agentSourceFiles=['README.md','server/README.md','server/index.ts','server/ecology.ts','server/workflow.ts','server/live.ts','server/remote-sensing.ts','server/field-data.ts','server/forecast-model.ts','server/scientific.ts','server/archives.ts','server/evidence.ts','src/learning.ts','src/view-query.ts']
const cache=new Map<string,{mtime:number;text:string}>()
export async function readAgentSources(root:string,prompt:string) {
  const sources=await Promise.all(agentSourceFiles.map(async file=>{
    const path=join(root,file)
    try {
      const info=await stat(path),previous=cache.get(path)
      if(previous?.mtime===info.mtimeMs)return {file,text:previous.text}
      const text=(await readFile(path,'utf8')).slice(0,120000);cache.set(path,{mtime:info.mtimeMs,text});return {file,text}
    } catch {return {file,text:''}}
  }))
  return searchProductSources(prompt,sources)
}
