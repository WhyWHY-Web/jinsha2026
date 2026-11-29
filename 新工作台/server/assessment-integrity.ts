import type { AssessmentReport } from '../src/ecology-types.ts'

export const assessmentHashVersion = 2

export async function assessmentDigest(result:unknown,parameters?:unknown) {
  const input = parameters === undefined ? JSON.stringify(result) : JSON.stringify({
    version:assessmentHashVersion,parameters,result
  },(_,value:unknown)=>value && typeof value==='object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0))
    : value)
  const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function verifyAssessment(report:AssessmentReport) {
  const {run,...payload}=report
  if(!run || !/^[a-f0-9]{64}$/.test(run.sha256) || run.id!==run.sha256.slice(0,24))return false
  if(run.hashVersion===undefined)return await assessmentDigest(payload)===run.sha256
  if(run.hashVersion!==assessmentHashVersion || !run.parameters)return false
  return await assessmentDigest(payload,run.parameters)===run.sha256
}
