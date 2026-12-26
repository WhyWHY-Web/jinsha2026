import {localOnly,privatePattern} from './agent-analysis.ts'
import {validExtractedClaims} from './claim-analysis.ts'
import {exact,grounded,services,validFinding,validRewrite,type AIRequest,type Answer,type EvidenceText} from './ai-evidence.ts'

function clean(value:unknown,limit:number):value is string{
  return typeof value==='string'&&!!value.trim()&&value.length<=limit&&
    !privatePattern.test(value)&&!localOnly.test(value)&&!/[<>\u0000-\u0008\u202a-\u202e\u2066-\u2069]/u.test(value)
}
export function validRequest(value:unknown):value is AIRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const task=(value as Record<string,unknown>).task
  if(task==='extract-claims'){
    if(!exact(value,['task','model','sentence'])&&!(exact(value,['task','model','sentence','includeUsage'])&&value.includeUsage===true))return false
    return clean(value.sentence,600)&&services.some(m=>m===value.model)
  }
  if(!exact(value,['task','model','sentence','evidence'])&&!exact(value,['task','model','question','evidence'])&&
    !(exact(value,['task','model','sentence','evidence','includeUsage'])&&value.includeUsage===true)&&
    !(exact(value,['task','model','question','evidence','includeUsage'])&&value.includeUsage===true))return false
  if(value.task!=='review-sentence'&&value.task!=='assistant-answer')return false
  const field=value.task==='review-sentence'?'sentence':'question'
  if(!clean(value[field],600)||
    !services.some(m=>m===value.model))return false
  const list=value.evidence
  return Array.isArray(list)&&list.length>0&&list.length<=48&&list.every((e,i)=>
    exact(e,['id','text'])&&typeof e.id==='string'&&/^[A-Za-z0-9_./-]{1,120}$/.test(e.id)&&
    (field==='sentence'||e.id==='E'+(i+1))&&clean(e.text,1600))&&
    new Set(list.map(e=>e.id)).size===list.length&&JSON.stringify(value).length<=12000
}

export function validAnswer(value:unknown,evidence:EvidenceText[]):value is Answer{
  return exact(value,['parts'])&&Array.isArray(value.parts)&&value.parts.length<=8&&value.parts.every(p=>{
    if(!exact(p,['id','text']))return false
    const ref=evidence.find(e=>e.id===p.id)
    return !!ref&&grounded(p.text,[ref])
  })
}
export function validOutput(input:AIRequest,result:unknown){
  if(input.task==='extract-claims'){
    return exact(result,['claims'])&&!!validExtractedClaims(result.claims,input.sentence)
  }
  if(input.task==='assistant-answer')return validAnswer(result,input.evidence)
  if((exact(result,['issue'])||(exact(result,['issue','claims'])&&!!validExtractedClaims(result.claims,input.sentence)))&&result.issue===null)return true
  const plain=(s:string)=>s.replace(/[\s，。！？；、,.!?;“”「」]/g,'')
  if(validRewrite(result,input.sentence,input.evidence)){
    const pr=plain(result.rewrite),ps=plain(input.sentence)
    return !!pr&&pr!==ps&&!pr.includes(ps)
  }
  if(!validFinding(result,input.evidence))return false
  return !!plain(result.rewrite)&&!plain(result.rewrite).includes(plain(input.sentence))
}
