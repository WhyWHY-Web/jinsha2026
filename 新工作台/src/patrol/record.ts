import {sites,ticket,sources} from './study.ts'
import {patrolRun} from '../recovery-view.ts'

export const options={
  access:['待核界','许可与安全均已核实','暂缓外业'],
  seen:['待核查','已观察','无法到达'],
  surface:['待记录','裸露土石','硬化或设施','植被覆盖','其他或看不清'],
  crown:['待记录','可见连续林冠','可见枯黄或缺口','视线受阻或无林冠'],
  erosion:['待记录','未见明显冲刷','可见冲沟或泥沙','排水异常','无法判别'],
  advice:['待复核','退回补证','建议同季复拍','建议林草核查','建议水保协查','仅移交内业线索'],
}
export function blankRecord(){
  return {
    ticket,runId:patrolRun,read:false,access:options.access[0],basis:'',
    points:sites.map(s=>({id:s.id,seen:options.seen[0],date:'',position:'',wide:'',detail:'',terrain:'',tree:'',surface:options.surface[0],
      crown:options.crown[0],erosion:options.erosion[0],note:''})),
    advice:options.advice[0],reason:'',due:'',
  }
}
export type RecordState=ReturnType<typeof blankRecord>
type Point=RecordState['points'][number]
export const recordKey='jinsha-patrol-v1-'+patrolRun
export const permit=(r:RecordState)=>r.read&&r.access===options.access[1]&&!!r.basis.trim()
export function pointIssue(p:Point,today:string){
  if(p.seen==='待核查')return '待核查'
  if(!validDate(p.date)||p.date>today)return '核对现场日期'
  if(p.seen==='无法到达')return p.note.trim()?'':'缺少未到原因'
  if(!p.position.trim()||!p.wide.trim()||!p.detail.trim())return '缺定位或远近景照片索引'
  if(p.wide.trim()===p.detail.trim())return '远近景照片号重复'
  if(!p.terrain.trim()||!p.tree.trim())return '缺坡位坡向或树种物候记录'
  if([p.surface,p.crown,p.erosion].includes('待记录'))return '缺现场描述'
  if([p.surface,p.crown,p.erosion].some(s=>/其他|无法|受阻/.test(s))&&!p.note.trim())return '说明视野限制'
  return ''
}
export function progress(r:RecordState,today:string){
  if(!r.read)return 'A01 待复读影像'
  if(!r.basis.trim())return 'B02 待填写核界依据或暂缓原因'
  if(r.due&&!validDate(r.due))return 'D04 请核对日期格式'
  if(r.advice!=='待复核'&&r.due&&r.points.some(p=>p.seen!=='待核查'&&p.date>r.due))return 'D04 核查日须在现场日期当日或之后'
  if(r.advice==='退回补证'||r.advice==='仅移交内业线索'){
    if(!r.reason.trim()||!r.due)return 'D04 待写明原因和复核期限'
    return 'D04 草稿 · '+r.advice
  }
  if(!permit(r))return 'B02 待核界或暂缓外业'
  for(const p of r.points){
    const issue=pointIssue(p,today)
    if(issue)return 'C03 '+p.id+' · '+issue
  }
  if(r.points.some(p=>p.seen!=='已观察'))return 'D04 有未到位置，请退回补证或仅交内业'
  if(new Set(r.points.flatMap(p=>[p.wide.trim(),p.detail.trim()])).size!==6)return 'D04 请核对三处重复的照片号'
  if(r.advice==='待复核'||!r.reason.trim()||!r.due)return 'D04 待独立复核并填写下次核查日'
  return 'D04 草稿 · '+r.advice
}

function validDate(value:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return false
  const time=Date.parse(value+'T00:00:00Z')
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value
}

// Desk-only recommendations deliberately omit site details, even if an
// earlier round contained observations. Field references remain in the JSON.
export function reviewNote(r:RecordState,today:string){
  const status=progress(r,today)
  if(!status.startsWith('D04 草稿'))return null
  const desk=r.advice==='退回补证'||r.advice==='仅移交内业线索'
  const points=desk?['本次不出具现场判断。请按下方意见补核，未到达不能记作无异常。']:
    r.points.flatMap((p,i)=>[
      [p.id,sites[i].grid,sites[i].label,p.date,p.terrain,p.tree].join('　'),
      [p.surface,p.crown,p.erosion,p.note].filter(Boolean).join('，'),
      '定位档案 '+p.position+'　远景 '+p.wide+'　近景 '+p.detail,
    ])
  return [
    ticket+'　石鼓南侧巡林预查意见单　|　内部草稿　'+today,
    '供研究组内部复核留痕，实际归属与接收待确认。未经授权不得外传。',
    'A01　2021 年 3 月北侧亮带早于当年 11 月偏干。九格中五格首次达线、四格随访未定。',
    'B02　'+r.access+'　'+r.basis,
    'C03　观察记录',...points,
    'D04　'+r.advice+'　下次核查日 '+r.due,r.reason,
    '复核原件与脱敏确认 __________　实际接收方 __________　回执号 __________',
    '跟进岗位和日期 __________　处理凭据 __________',
    '本单不证明灾损、违法、生态恢复或事项办结。原件和意见须经独立核对。',
    '试验 '+patrolRun,'巡林制度 '+sources.yunnan,
  ].join('\r\n')
}

// The portable file contains no pictures, signatures or authentication.
// Check the entire shape before rendering or replacing a browser draft.
export function parseRecord(text:string):RecordState{
  const reject=():never=>{throw Error('请使用本任务导出的完整巡查记录 JSON。原记录保持不变。')}
  if(text.length>32000)reject()
  let next:RecordState
  try{next=JSON.parse(text)}catch{return reject()}
  function check(row:Record<string,unknown>,base:Record<string,unknown>){
    if(!row||typeof row!=='object'||Object.keys(row).length!==Object.keys(base).length)reject()
    for(const [k,v] of Object.entries(base)){
      const value=row[k]
      if(!Object.hasOwn(row,k)||typeof value!==typeof v)reject()
      if(typeof value!=='string')continue
      if(value.length>240||/[\u0000-\u001f]/.test(value))reject()
      if(Object.hasOwn(options,k)&&!options[k as keyof typeof options].includes(value))reject()
      if((k==='date'||k==='due')&&value&&!validDate(value))reject()
    }
  }
  const blank=blankRecord()
  check(next,blank)
  if(next.ticket!==ticket||next.runId!==patrolRun||!Array.isArray(next.points)||next.points.length!==sites.length)reject()
  next.points.forEach((p,i)=>{
    check(p,blank.points[i])
    if(p.id!==sites[i].id)reject()
    if(p.seen!=='已观察'&&[p.position,p.wide,p.detail,p.tree,p.terrain].some(Boolean))reject()
  })
  return next
}
