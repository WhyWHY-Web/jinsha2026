import {claimModel,validExtractedClaims,type StructuredClaim} from './claim-analysis.ts'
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
export type SimpleRewrite={rewrite:string;reason:string;claims?:StructuredClaim[]}
export type Finding={type:typeof categories[number];evidenceIds:string[];rewrite:string;confidence:number;reason?:string}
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
function rewriteNumbers(text:string){
  const sanitized=text.replace(/唯一|一定|一直|一致|一般|统一|单一|一旦|一些|一样|一切/g,'')
  return sanitized.match(/R\d+C\d+|\d{4}[-/年.]\d{1,2}(?:[-/月.]\d{1,2}日?)?|[负正+−-]?(?:\p{N}+(?:[,，]\p{N}{3})*(?:\.\p{N}+)?|\.\p{N}+)(?:[eE][+-]?\d+)?[%％‰]?|负?[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億]+(?:点[零一二三四五六七八九]+)?/gu)??[]
}
function countSentences(text:string){
  return text.split(/[。！？!?]+/).map(s=>s.trim()).filter(Boolean).length
}
const forbiddenControl=/[<>\u0000-\u0008\u000b-\u001f\u007f\u200e-\u200f\u202a-\u202e\u2066-\u2069]/u
const safeRewriteText=(text:unknown):text is string=>
  typeof text==='string'&&!!text.trim()&&text.length<=300&&!forbiddenControl.test(text)&&!/[\[\]【】]|[负正+−-]\s+\d/u.test(text)&&/\p{Script=Han}/u.test(text)
const safeReasonText=(text:unknown):text is string=>
  typeof text==='string'&&!!text.trim()&&text.length<=300&&!forbiddenControl.test(text)
const unnegatedOverclaim=(text:string)=>{
  const stripped=text.replace(/(?:不代表|不能说明|不能证明|不能认定为?|不等同于|不等于|并非|不是|并不|尚未|未|没有|无证据表明|不足以认定)[^，。；;]{0,14}(?:完全恢复|彻底恢复|恢复如初|恢复正常|持续退化|退化|因果|导致|稳定|100%)/g,'')
  return /完全恢复|彻底恢复|恢复如初|100%\s*(?:恢复|回升|达线)|一直(?:保持)?稳定|肯定退化|因果导致|唯一导致|完全由.*造成/.test(stripped)
}
export function grounded(text:unknown,refs:EvidenceText[],legacy=false){
  if(typeof text!=='string'||!text.trim()||text.length>300||forbiddenControl.test(text)||/[\[\]【】]|[负正+−-]\s+\d/u.test(text))return false
  const available=new Set(refs.flatMap(e=>numbers(e.text)))
  if(!numbers(text).every(n=>available.has(n)))return false
  if(legacy)return true
  const rawClauses=refs.flatMap(e=>sourceClauses(e.text))
  const clauses=new Set(rawClauses.flatMap(c=>{
    const items=[c,c.replace(/，其中/g,'，')]
    const idx=c.indexOf('，其中')
    if(idx>=0){
      const tail=c.slice(idx+3)
      if(tail){
        items.push(tail)
        for(const seg of tail.split(/[，,]/))if(seg)items.push(seg)
      }
    }
    return items
  }))
  const parts=text.split(/[。！？；;\n]/).filter(p=>p.trim())
  return parts.length>0&&parts.every(p=>{
    if(!/\p{Script=Han}/u.test(p))return false
    const normalized=sourceClauses(p)[0]
    if(clauses.has(normalized))return true
    const independent=p.split(/[，,]/).filter(p=>p.trim())
    return independent.length>1&&independent.every(part=>clauses.has(sourceClauses(part)[0]))
  })
}
export function validRewrite(value:unknown,sentence:string,evidence:EvidenceText[]):value is SimpleRewrite{
  const hasClaims=!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'claims')
  if(hasClaims){
    if(!exact(value,['rewrite','reason','claims'])||!validExtractedClaims(value.claims,sentence))return false
  }else if(!exact(value,['rewrite','reason'])){
    return false
  }
  const obj=value as Record<string,unknown>
  if(!safeRewriteText(obj.rewrite)||!safeReasonText(obj.reason))return false
  const orig=sentence.trim(),rew=obj.rewrite.trim()
  if(!orig||rew.length>Math.max(120,Math.ceil(orig.length*1.8)))return false
  const origCount=countSentences(orig),rewCount=countSentences(rew)
  if(!origCount||rewCount!==origCount)return false
  if(unnegatedOverclaim(rew))return false
  const available=new Set(evidence.flatMap(e=>numbers(e.text)))
  return rewriteNumbers(rew).every(n=>available.has(n))
}
export function validFinding(value:unknown,evidence:EvidenceText[],legacy=false):value is Finding{
  const hasReason=!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'reason')
  if(hasReason){
    if(!exact(value,['type','evidenceIds','rewrite','confidence','reason']))return false
    if(!safeReasonText(value.reason))return false
  }else if(!exact(value,['type','evidenceIds','rewrite','confidence'])){
    return false
  }
  const obj=value as Record<string,unknown>
  if(!categories.some(t=>t===obj.type)||typeof obj.confidence!=='number'||
    !(obj.confidence>=0&&obj.confidence<=1))return false
  const ids=obj.evidenceIds
  if(!Array.isArray(ids)||!ids.length||ids.length>8||new Set(ids).size!==ids.length)return false
  const cited=evidence.filter(e=>ids.includes(e.id))
  return cited.length===ids.length&&grounded(obj.rewrite,cited,legacy)
}
