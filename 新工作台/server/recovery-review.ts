import {studyWindow,inStudyDate} from './study-window.ts'
import {recoveryError} from './recovery-common.ts'
import type {Point,ResultCell,Review,Run} from './recovery-types.ts'

function inside(lon:number,lat:number,polygon:Point[]){
  const cross=polygon.map(([x,y],i)=>{
    const [u,v]=polygon[(i+1)%polygon.length]
    return (u-x)*(lat-y)-(v-y)*(lon-x)
  })
  return cross.every(x=>x>=-1e-12)||cross.every(x=>x<=1e-12)
}
export function validateReview(run:Run,input:Record<string,unknown>,records:Review[],now:Date):Review{
  const {runId,eventId,cellId,visitId,revision,role,kind,date}=input
  const cell=run.cells.find(c=>c.id===cellId)
  if(runId!==run.info.runId||eventId!==run.info.spec.eventId||!cell)
    recoveryError('记录必须与同一试验、事件和林格匹配',409)
  if(typeof visitId!=='string'||!/^[a-zA-Z0-9_-]{1,48}$/.test(visitId))recoveryError('复核编号限字母、数字、短横线和下划线')
  if(kind!=='scene'&&kind!=='field')recoveryError('请选择影像或现场记录')
  if(role!=='gap'&&role!=='control'&&role!=='late'&&role!=='verified')recoveryError('复核分组无效')
  if(role==='late'&&(cell.confirm===null||cell.confirm<=4))recoveryError('晚确认组要求第 5–8 期有实际确认')
  if(role==='verified'&&(cell.confirm===null||cell.confirm>4))recoveryError('该组要求第 2–4 期有确认记录')
  if(role==='control'&&cell.status!=='noDrop')recoveryError('对照候选须有事件期资料且未检出持续下降')
  if(role==='gap'&&(cell.status==='noDrop'||cell.status==='confirmed'))recoveryError('所选林格没有未定结局')
  if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!inStudyDate(date)||
     !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
    recoveryError('请填写 '+studyWindow.from+'—'+studyWindow.to+' 年的有效观测日期')
  const numeric=(key:string,min:number,max:number)=>{
    const v=input[key]
    if(v==null||v==='')return null
    if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)recoveryError('数值超出允许范围 · '+key)
    return v
  }
  const text=(k:string,limit:number,needed=false)=>{
    const raw=input[k]??''
    if(typeof raw!=='string'||raw.length>limit||needed&&!raw.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw))
      recoveryError('请核对复核记录的来源、说明和长度 · '+k)
    return raw.trim()
  }
  const canopy=numeric('canopy',0,100),moisture=numeric('moisture',0,100),depth=numeric('depth',0.01,1000)
  if((moisture===null)!==(depth===null))recoveryError('土壤水分与采样深度必须同时填写')
  const lon=numeric('lon',-180,180),lat=numeric('lat',-90,90)
  if((kind==='field'||lon!==null||lat!==null)&&(lon===null||lat===null||!inside(lon,lat,cell.polygon)))
    recoveryError('采样坐标须位于当前林格多边形内')
  const last=records.filter(r=>r.runId===runId&&r.eventId===eventId&&r.cellId===cellId&&r.visitId===visitId).at(-1)
  if(revision!==(last?.revision??0))recoveryError('已有更新的复核记录，请重新载入后再提交',409,'REVIEW_REVISION')
  return {runId:run.info.runId,eventId:run.info.spec.eventId,cellId:cell.id,visitId,revision:(last?.revision??0)+1,
    kind,role,date,lon,lat,depth,moisture,canopy,source:text('source',200,true),photoRef:text('photoRef',180),
    disturbance:text('disturbance',160,true),reason:text('reason',600,true),recordedAt:now.toISOString()}
}

export function reviewRole(c:ResultCell):Review['role']{
  return c.confirm!==null?c.confirm>4?'late':'verified':c.status==='noDrop'?'control':'gap'
}

// A control is never inferred from missing vegetation. Both sides must have a
// valid event decision and share exposure, forest type and measured soil class.
export function matchingControls(c:ResultCell,rows:ResultCell[]){
  if(c.decline===null||c.clay===null)return []
  const clay=c.clay
  return rows.filter(r=>r.status==='noDrop'&&r.rainId===c.rainId&&r.forestType===c.forestType&&
    r.clay!==null&&(r.clay<25)===(clay<25)&&r.face===c.face)
    .sort((a,b)=>Math.abs(a.z-c.z)-Math.abs(b.z-c.z)||Math.abs(a.slope-c.slope)-Math.abs(b.slope-c.slope)||a.id.localeCompare(b.id))
}

export function pairedVisits(c:ResultCell,controls:ResultCell[],records:Review[]){
  const latest=new Map<string,Review>()
  for(const r of records)latest.set(r.cellId+'/'+r.visitId,r)
  const visits=[...latest.values()].filter(r=>r.kind==='field')
  const matched=visits.filter(r=>r.cellId===c.id).flatMap(visit=>controls.flatMap(candidate=>
    visits.filter(r=>r.cellId===candidate.id&&r.runId===visit.runId&&r.eventId===visit.eventId&&r.date===visit.date)
      .map(control=>{
        const moisture=control.moisture!==null&&visit.moisture!==null&&control.depth===visit.depth?
          visit.moisture-control.moisture:null
        const canopy=control.canopy!==null&&visit.canopy!==null?visit.canopy-control.canopy:null
        return {visit,control,canopy,moisture}
      }).filter(row=>row.canopy!==null||row.moisture!==null)))
  return matched
}

export function reviewBatch(run:Run,items:unknown,records:Review[],now:Date){
  if(!Array.isArray(items)||!items.length||items.length>500)recoveryError('请提交 1–500 条复核记录')
  const batch:Review[]=[],keys=new Set<string>()
  for(const [i,item] of items.entries()){
    if(!item||Array.isArray(item)||typeof item!=='object')recoveryError('第 '+(i+1)+' 条复核记录无效')
    const key=String(item.cellId)+'/'+String(item.visitId)
    if(keys.has(key))recoveryError('同一批中复核编号重复 · '+key)
    keys.add(key)
    batch.push(validateReview(run,item,records,now))
  }
  return batch
}
