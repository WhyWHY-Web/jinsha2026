import type { AgentReply,AgentStep } from './ecology-types'

export type AgentTask={id:string;prompt:string;input:Record<string,unknown>;createdAt:string;steps:(AgentStep & {state:'queued'|'running'|'done'|'failed';reply?:AgentReply;error?:string})[]}
export function restoreAgentTask(value:unknown):AgentTask|null {
  if(!value || typeof value!=='object')return null
  const task=value as AgentTask
  if(typeof task.id!=='string' || typeof task.prompt!=='string' || !task.input || !Array.isArray(task.steps) || !task.steps.length || task.steps.length>4)return null
  if(task.steps.some(step=>!step||typeof step!=='object'||!['locate','compare','evidence','summary'].includes(step.id) || !['queued','running','done','failed'].includes(step.state)))return null
  if(task.steps.some(step=>step.state==='done' && (typeof step.reply?.answer!=='string' || !Array.isArray(step.reply.evidence))))return null
  return {...task,steps:task.steps.map(step=>step.state==='running'?{...step,state:'queued'}:step)}
}
export const nextAgentStep=(task:AgentTask)=>task.steps.findIndex(step=>step.state!=='done')
