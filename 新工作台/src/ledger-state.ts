import {selectCells} from '../server/recovery-common.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import type {Context} from './recovery-data.ts'
import type {SceneCandidate} from './patrol/study.ts'

export type SceneCheck={
  step:number; start:string; end:string
  result:'待查'|'查无可用资料'|'有可用资料'
  scene:string; date:string; quality:string; coverage:string; reason:string
  candidate?:SceneCandidate
}
type Stage='草稿'|'待复核'|'退回'|'通过'
export type Decision={reviewer:string; opinion:string; at:string; verdict:'退回'|'通过'; revision:number}
export type LedgerTask={
  key:string; number:string; cellId:string; job:'资料核查员'|'遥感判读员'
  owner:string; due:string; source:string; note:string; checks:SceneCheck[]
  stage:Stage; revision:number; updatedAt:string; decisions:Decision[]
  history?:Omit<LedgerTask,'history'>[]
}
export type LedgerState={batch:string; tasks:LedgerTask[]}

export function followUp(cx:Context,c:ResultCell){
  return cx.info.frames.flatMap((f,i)=>f.phase==='after'&&f.step!==null?[{
    step:f.step,start:f.start,end:f.end,delta:c.delta[i],valid:c.validity[i],
    ref:[cx.info.runId,c.id,f.step,'delta'].join('/'),
  }]:[])
}

export function initialLedger(cx:Context):LedgerState{
  const {runId,spec}=cx.info
  const batch=cx.selection
  const prefix=spec.area==='shigu'?'SG':spec.area.toUpperCase()
  const cells=selectCells(cx.rows,{status:'drop'}).sort((a,b)=>a.id.localeCompare(b.id))
  const tasks=cells.map((c,i):LedgerTask=>{
    const search=c.status==='unknown'
    // Later gaps never undo a documented first crossing. Only investigate gaps inside the decision window.
    const gaps=search?followUp(cx,c).filter(p=>p.step<=c.followed&&p.delta===null):[]
    return {
      key:[batch,runId,spec.eventId,c.id,search?'search':'read'].join('|'),
      number:prefix+'-'+String(i+1).padStart(2,'0'),cellId:c.id,job:search?'资料核查员':'遥感判读员',
      owner:'',due:'',source:'',note:'',stage:'草稿',revision:0,updatedAt:'',decisions:[],
      checks:gaps.map(({step,start,end})=>({step,start,end,result:'待查',scene:'',date:'',quality:'',coverage:'',reason:''})),
    }
  })
  return {batch,tasks}
}


export function taskLabel(s:LedgerState,cellId:string){
  const t=s.tasks.find(task=>task.cellId===cellId)
  return t?[t.owner.trim()||t.job,t.stage==='草稿'&&!t.owner.trim()?'待领取':t.stage,t.due].filter(Boolean).join(' · '):'未列入本次会审'
}
