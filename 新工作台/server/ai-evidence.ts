import {claimModel,type StructuredClaim} from './claim-analysis.ts'
import {sourceClauses} from './brief-facts.ts'

export const services=['glm-4.7-flash',claimModel] as const
export const reviewVersion='sentence-2'
export const answerVersion='answer-2'
export const extractVersion='extract-1'
export const timeoutMs=12_000
export const workerTimeoutMs=12_000
export const desktopEvidenceEndpoint='https://jinsha-evidence.jinsha-watershed-workbench.workers.dev/'
export function desktopEvidenceOrigin(origin:string|null){
  const port=Number(origin?.match(/^http:\/\/(?:127\.0\.0\.1|localhost):(\d{4})$/)?.[1])
  return port>=8732&&port<=8761
}
export type EvidenceText={id:string;text:string}
export type AIRequest={model:string;includeUsage?:true}&(
  {task:'review-sentence';sentence:string;evidence:EvidenceText[]}|
  {task:'assistant-answer';question:string;evidence:EvidenceText[]}|
  {task:'extract-claims';sentence:string})
const categories=['越权结论','无依据','数值不符','表述不当'] as const
export type Finding={type:typeof categories[number];evidenceIds:string[];rewrite:string;confidence:number}
export type Answer={parts:{id:string;text:string}[]}
export type ExtractedClaims={claims:StructuredClaim[]}

export function exact(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))
}
// Compare whole literals. IDs, dates, signs, trailing zeros and percentages must survive verbatim.
function numbers(text:string){
  return text.match(/R\d+C\d+|\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|[负正+−-]?(?:\p{N}+(?:[,，]\p{N}{3})*(?:\.\p{N}+)?|\.\p{N}+)(?:[eE][+-]?\d+)?[%％‰]?|负?[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億]+(?:点[零一二三四五六七八九]+)?/gu)??[]
}
export function grounded(text:unknown,refs:EvidenceText[],legacy=false){
  if(typeof text!=='string'||!text.trim()||text.length>300||/[<>\u0000-\u0008\u202a-\u202e\u2066-\u2069]/u.test(text)||/[\[\]【】]|[负正+−-]\s+\d/u.test(text))return false
  const available=new Set(refs.flatMap(e=>numbers(e.text)))
  if(!numbers(text).every(n=>available.has(n)))return false
  if(legacy)return true
  const rawClauses=refs.flatMap(e=>sourceClauses(e.text))
  const clauses=new Set(rawClauses.flatMap(c=>[c,c.replace(/，其中/g,'，')]))
  const parts=text.split(/[。！？；;\n]/).filter(p=>p.trim())
  return parts.length>0&&parts.every(p=>{
    if(!/\p{Script=Han}/u.test(p))return false
    const normalized=sourceClauses(p)[0]
    if(clauses.has(normalized))return true
    const independent=p.split(/[，,]/).filter(p=>p.trim())
    return independent.length>1&&independent.every(part=>clauses.has(sourceClauses(part)[0]))
  })
}
export function validFinding(value:unknown,evidence:EvidenceText[],legacy=false):value is Finding{
  if(!exact(value,['type','evidenceIds','rewrite','confidence'])||
    !categories.some(t=>t===value.type)||typeof value.confidence!=='number'||
    !(value.confidence>=0&&value.confidence<=1))return false
  const ids=value.evidenceIds
  if(!Array.isArray(ids)||!ids.length||ids.length>8||new Set(ids).size!==ids.length)return false
  const cited=evidence.filter(e=>ids.includes(e.id))
  return cited.length===ids.length&&grounded(value.rewrite,cited,legacy)
}
