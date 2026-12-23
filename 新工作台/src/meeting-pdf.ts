import {qaNames,selectCells,summarize} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import type {Context} from './recovery-data.ts'
import {followUp} from './review-ledger.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {wrapBrief} from './brief-wrap.ts'

type Brief={revision:number;text:string;signer:string;issued:string;recipient:string;review?:{done:number;total:number;pending:number;needsEvidence:number;adopted:number;calls:number;fallbacks:number;counter:string}}

function observations(cx:Context,c:ResultCell){
  const rows=followUp(cx,c)
  if(c.confirm!==null){
    const first=c.confirm
    const pair=rows.filter(p=>p.step===first-1||p.step===first)
    const after=rows.find(p=>p.step===first+1)
    const later=!after?'后续窗口不足。':after.delta===null?'下一期缺测。':
      '第 '+after.step+' 期偏差为 '+after.delta+(after.delta< -cx.info.spec.tolerance?'，再次低于回升线。':'。')
    return '第 '+(first-1)+'、'+first+' 期偏差为 '+pair.map(p=>p.delta).join('、')+'。'+later
  }
  if(c.status==='unknown'){
    const missing=rows.filter(p=>p.step<=c.followed&&p.delta===null)
    return '第 '+missing.map(p=>p.step).join('、')+' 期缺测。按合成时间窗逐格补查，查无可用影像也应保留检索记录和原因。'
  }
  return '随访 '+c.followed+' 期，缺测 '+c.missing+' 期。请核对逐期记录及随访终止条件。'
}

export async function meetingPdf(cx:Context,args:Brief):Promise<Uint8Array>{
  const {info}=cx
  const {event,runId,spec}=info
  const cells=selectCells(cx.rows,{status:'drop'}).sort((a,b)=>a.id.localeCompare(b.id))
  const full=summarize(cx.rows),batch=summarize(cells)
  if(full.included!==info.totals.included||batch.included!==info.totals.declined)
    throw Error('当前事件资料不全，请重新载入后生成简报。')
  const {jsPDF}=await import('jspdf')
  const pdf=new jsPDF({unit:'pt',format:'a4',compress:true})
  const w=pdf.internal.pageSize.getWidth(),h=pdf.internal.pageSize.getHeight()
  const canvas=document.createElement('canvas')
  canvas.width=1860;canvas.height=2631
  const ctx=canvas.getContext('2d',{alpha:false})!
  ctx.scale(1.5,1.5)
  const ink='#112d40',teal='#05635f',dim='#465d6c',amber='#87400a'
  const font=(size:number,bold=false)=>(bold?'700 ':'')+size+'px "Microsoft YaHei","PingFang SC",sans-serif'
  function write(text:string,x:number,y:number,size=24,bold=false,color=ink,width=1080){
    ctx.font=font(size,bold)
    ctx.fillStyle=color
    ctx.fillText(text,x,y,width)
  }
  function rule(y:number){
    ctx.fillStyle='#becdd4'
    ctx.fillRect(80,y,1080,2)
  }
  function lines(value:string,size:number,width:number){
    ctx.font=font(size)
    return wrapBrief(value,width,s=>ctx.measureText(s).width)
  }
  function groupLabel(c:ResultCell){
    return c.confirm===null?statusNames[c.status]:'第 '+c.confirm+' 期首达'
  }
  const heading=info.name+'森林绿度复核简报'
  // A raw U+590D in a PDF literal is decoded as U+590A by some readers.
  pdf.setProperties({title:'Jinsha forest review - '+spec.area+' '+spec.eventId,subject:runId,creator:'Jinsha Workbench'})
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,1240,1754)
  write('金沙江流域森林生态智能评估系统    /    历史事件会审',80,84,23,true,teal)
  ctx.font='17px SimSun,"Songti SC",serif'
  ctx.fillStyle=dim
  ctx.fillText('部分 AI 生成 · '+(args.review?.adopted?'含模型建议与人工裁决':'规则模板与人工记录'),80,108)
  write((args.issued?'签发记录':'待审稿')+'    v'+args.revision,950,84,25,true,args.issued?teal:amber,210)
  rule(111)
  write(heading,80,189,48,true)
  write('偏干时段  '+event.start+' 至 '+event.end+'      '+spec.index+' · '+qaNames[spec.qa]+'      MOD13Q1 · 16 天',80,240,25,false,dim)
  ctx.fillStyle='#edf5f5'
  ctx.fillRect(80,280,1080,136)
  const scope=[['全事件',full.included],['可判',full.judged],['持续降绿',batch.included],['首次达线',batch.confirmed],['缺测未定',batch.statuses.unknown]] as const
  scope.forEach(([label,n],i)=>{
    write(label,108+i*215,326,24,false,dim)
    write(n+' 格',108+i*215,387,40,true,i===4?amber:i===3?teal:ink)
  })
  write('会审意见',80,467,29,true)
  write(outcomeText(cells),80,500,20,false,dim)
  const fallback=batch.included?'本次仅判读持续降绿林格。首次达线只描述绿度观测，后续仍可能波动。随访缺测时保留未定，不能据此认定持续退化、实际灾损或因果关系。':'本事件未检出持续降绿林格，无法评估首次达线时间。'
  const body=lines(args.text||fallback,25,1076)
  // Do not clip a qualification or a negation from a reviewed statement.
  const shown=body.length<=2?body:lines('摘要：首次达线不代表完全恢复，缺测不能判为退化。审稿全文见同版 meeting.json 与审稿记录.csv。',25,1076)
  shown.slice(0,3).forEach((line,i)=>write(line,80,540+i*32,25))
  if(args.review)write('已记录 '+args.review.done+'/'+args.review.total+'；待审 '+args.review.pending+'；需补证 '+args.review.needsEvidence+'；AI 采用 '+args.review.adopted+' 句；请求 '+args.review.calls+' 次；回退 '+args.review.fallbacks+' 次。',80,642,20,false,dim)
  rule(657)
  write('本次会审分组',80,699,29,true)
  write('判据组',80,748,22,true,dim)
  write('林格编号',385,748,22,true,dim)
  write('核查内容',880,748,22,true,dim)
  const groups=new Map<string,ResultCell[]>()
  for(const c of cells){
    const label=groupLabel(c)
    if(!groups.has(label))groups.set(label,[])
    groups.get(label)!.push(c)
  }
  const ordered=[...groups.values()].sort((a,b)=>(a[0].confirm??99)-(b[0].confirm??99))
  ordered.slice(0,3).forEach((group,i)=>{
    const y=806+i*55,c=group[0]
    const f=info.frames.find(p=>p.step===c.confirm&&p.phase==='after')
    write(groupLabel(c)+' · '+group.length+' 格',80,y,23,true,c.confirm===null?amber:teal,288)
    write(group.slice(0,5).map(r=>r.id).join('、')+(group.length>5?' 等':''),385,y,22,false,ink,470)
    write(f?f.start+' 至 '+f.end:c.status==='unknown'?'按时间窗补查影像':'核对随访限制',880,y,22,false,ink,280)
  })
  if(!ordered.length)write('没有符合会审条件的林格。',80,806,24,false,dim)
  if(ordered.length>3)write('另有 '+(ordered.length-3)+' 组，详见同版台账。',80,957,21,false,dim)
  rule(976)
  write('逐期依据',80,1034,29,true)
  const primary=cells.find(c=>c.confirm!==null)??cells[0]
  const second=cells.find(c=>c!==primary&&c.status==='unknown')??cells.find(c=>c!==primary)
  for(const [i,c] of [primary,second].entries()){
    if(!c)continue
    const y=1093+i*103
    write(c.id,80,y,26,true,teal)
    write(groupLabel(c),80,y+36,21,false,dim,185)
    lines(observations(cx,c),24,863).forEach((line,j)=>write(line,293,y+j*37,24))
  }
  rule(1275)
  if(args.review?.counter)write('反证 '+args.review.counter,80,1259,20,false,teal)
  write('判据与适用范围',80,1334,29,true)
  write('同季偏差连续两期 ≤ −'+spec.drop+' 计持续降绿，随访连续两期 ≥ −'+spec.tolerance+' 计首次达线。缺测打断连续计数。',80,1383,23)
  write('本批涉及 '+batch.rain+' 个雨格和 '+batch.soils+' 个土点。相邻格可能相关，结论仅限本样区与事件，林格不能直接对应经营小班。',80,1424,23)
  const archived=info.provenance.batches.map(b=>b.savedAt).filter(t=>Number.isFinite(Date.parse(t))).sort().at(-1)
  const minChild=spec.qa==='four'?4:3
  const qualityExample=second&&followUp(cx,second).find(p=>p.delta===null&&p.valid<minChild)
  write('数据依据 '+info.window.from+'–'+info.window.to+' 历史快照 · CHIRPS v2 / MOD13Q1 / MCD12Q1 · 源端发布延迟未登记',80,1454,19,false,dim)
  write('资料版本 '+spec.version.slice(0,16)+' · 光学子集归档 '+(archived??'未登记')+' · 归档日期与实际观测期独立',80,1479,19,false,dim)
  const exclusion=qualityExample&&second?second.id+' 第 '+qualityExample.step+' 期有效 '+qualityExample.valid+'/4，少于 '+minChild+' 个子格。':''
  write('质控 '+exclusion+'逐格原始观测.json 记录各期质量排除、有效子格和基线参照。',80,1504,19,false,dim)
  rule(1520)
  const issued=args.issued?args.issued.slice(0,10):'待人工复核'
  write('负责人    '+(args.issued?args.signer:'____________'),80,1556,24,true,ink,338)
  write('接收人    '+(args.recipient||'____________'),450,1556,24,true,ink,334)
  write('签发日期    '+issued,828,1556,24,true,ink,332)
  write('复核人签字    ____________________       负责人签字    ____________________',80,1600,24)
  rule(1626)
  write('打开原始试验    /    '+runId,80,1677,22,true,teal,700)
  write('电子记录不替代本人签字。',850,1677,21,false,dim,310)
  pdf.addImage(canvas.toDataURL('image/png'),'PNG',0,0,w,h,undefined,'FAST')
  const url=new URL(location.pathname,location.origin)
  url.search=new URLSearchParams({board:'study',mode:'recovery',layer:'progress',runId,grid_status:'drop'}).toString()
  pdf.link(80*w/1240,1640*h/1754,700*w/1240,65*h/1754,{url:url.toString()})
  return new Uint8Array(pdf.output('arraybuffer'))
}
