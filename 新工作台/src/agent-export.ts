import type {AgentReply} from './ecology-types'
import type {AgentTask} from './agent-task'

export type Turn={historical?:boolean;prompt:string;reply:AgentReply;input?:Record<string,unknown>;task?:AgentTask}
const value=(n:number|null)=>n===null?'缺测':String(n)
const lines=(reply:AgentReply)=>reply.forest?.traces.flatMap(t=>[
  t.id+' · '+t.label+' · 雨格 '+t.rainId,
  ...t.points.filter(p=>p.step).map(p=>'第 '+p.step+' 期 '+p.start+' 至 '+p.end+' · 观测 '+value(p.value)+
    ' · 同季参照 '+value(p.base)+' · 偏差 '+value(p.delta)+' · 有效 '+p.valid+'/4'+(p.excluded?.length?' · '+p.excluded.join('、'):''))
])??[]
const sourceURL=(url?:string)=>{
  if(!url||!/^\?(scene=|board=)/.test(url))return ''
  try{
    const target=new URL(url,window.location.origin+window.location.pathname)
    if(target.origin!==location.origin||[...target.searchParams.keys()].some(k=>/token|secret|key|auth|password/i.test(k)))return ''
    return target.href
  }catch{return ''}
}
export function researchSummary({prompt,reply,historical}:Turn){
  if(historical)return [prompt,'历史回答 · 条件已解锁，依据已清除',reply.answer].join('\n\n')
  const results=reply.results?.map(r=>r.station+' · '+r.label+' ['+r.unit+'] '+
    (r.fromYear===null?'':r.fromYear+' 年 '+value(r.earlier)+' → ')+(r.toYear??'台账')+' 年 '+value(r.current)+
    (r.fromYear===null?'':' · 差值 '+value(r.delta))+' · 有效 '+r.count+' 站')??[]
  const checks=reply.checks?.map(row=>row.name+' · '+row.reasons.join('。'))??[]
  const roster=reply.forest?.roster.map(row=>row.id+' · '+row.label+(row.gaps.length?' · 缺第 '+row.gaps.join('、')+' 期':''))??[]
  return [prompt,'待人工复核',reply.answerModel?'回答由模型基于当前证据生成 · '+reply.answerModel:reply.aiNotice,reply.answer,reply.notice,...results,...checks,...lines(reply),...roster,
    ...reply.evidence.map(item=>item.label+' · '+item.detail+(sourceURL(item.url)?'\n'+sourceURL(item.url):'')),
    reply.suggestion?'模型建议，需人工确认　'+reply.suggestion:''].filter(Boolean).join('\n\n')
}

// Keep the question's conditions, without including the text of unrelated turns.
export function exportTurn(turn:Turn){
  const conditions=(input?:Record<string,unknown>)=>input?{...input,history:undefined}:undefined
  if(turn.historical)return {prompt:turn.prompt,historical:true,reply:{mode:turn.reply.mode,answer:turn.reply.answer,evidence:[]}}
  const evidence=turn.reply.evidence.map(item=>({...item,url:sourceURL(item.url)||undefined}))
  if(turn.reply.forest){
    const {forest,answer,notice,answerModel,answerTokens,aiNotice}=turn.reply
    return {prompt:turn.prompt,review:'待人工复核',conditions:forest.context,reply:{answer,notice,answerModel,answerTokens,aiNotice,evidence,forest}}
  }
  return {...turn,reply:{...turn.reply,evidence},input:conditions(turn.input),task:turn.task?{...turn.task,input:conditions(turn.task.input)}:undefined}
}

const escapeHTML=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const cells=(data:(string|number)[])=>'<tr>'+data.map(v=>'<td>'+escapeHTML(v)+'</td>').join('')+'</tr>'
export function printableBrief({prompt,reply}:Turn){
  const report=reply.forest
  if(!report)return ''
  const table=report.traces.map(t=>'<h2>'+escapeHTML(t.id+' · '+t.label+' · 雨格 '+t.rainId)+'</h2>'+
    '<table><thead><tr><th>期次</th><th>日期</th><th>观测值</th><th>同季参照</th><th>偏差</th><th>有效子格</th><th>质量排除标记</th></tr></thead><tbody>'+
    t.points.flatMap((p,i)=>p.step||p.phase==='event'||i===report.frame?[cells([p.step??(p.phase==='event'?'事件内':'选中期'),p.start+' 至 '+p.end,value(p.value),value(p.base),
      value(p.delta),p.valid+'/4',t.raw?p.excluded?.join('，')||'无':'未载入'])]:[]).join('')+
    '</tbody></table><small>偏差为观测值减同季参照。确认回升需要连续两个有效随访期的偏差均 ≥ '+escapeHTML(report.line)+
    '。质量标记可以重叠，判定截止后的读数仅供核对。</small>').join('')
  const trials=report.tests?.map(t=>'<h2>'+escapeHTML(t.label+' '+t.line+' · 首次达线 '+t.confirmed+' / '+t.rows.length+' · 缺测未定 '+t.unknown+' 格')+'</h2>'+
    '<ul>'+t.rows.map(r=>'<li>'+escapeHTML(r.id+' · '+(r.change||(r.confirm?'第 '+r.confirm+' 期达线':'结论不变')))+'</li>').join('')+'</ul>').join('')??''
  const rows=report.roster.length?'<h2>逐格依据</h2><table><thead><tr><th>林格</th><th>结论</th><th>判定窗口内缺测期</th></tr></thead><tbody>'+
    report.roster.map(row=>cells([row.id,row.label,row.gaps.join('、')||'—'])).join('')+'</tbody></table>':''
  const proof=reply.evidence.map(e=>{
    const url=sourceURL(e.url)
    const label=url?'<a rel="noreferrer" href="'+escapeHTML(url)+'">'+escapeHTML(e.label)+'</a>':escapeHTML(e.label)
    return '<li>'+label+' · '+escapeHTML(e.detail)+'</li>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'">'+
    '<title>'+escapeHTML(report.title)+'</title><style>@page{margin:14mm}body{max-width:930px;margin:3% auto;padding:0 3%;color:#152b39;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}header{display:flex;justify-content:space-between;color:#116055;border-bottom:2px solid;padding-bottom:8px}h1{font-size:1.55em;line-height:1.35}h2{margin:1.25em 0 .4em;font-size:1.1em}p{margin:7px 0}b,a{color:#116055}small,li{font-size:.84em;color:#405662}ul{padding-left:1.3em}table{width:100%;font-size:.82em;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:.4em;text-align:left;border-bottom:1px solid #b8cbcc}th{color:#116055}tr{break-inside:avoid}@media print{body{font-size:10pt;margin:0;padding:0}h2{break-after:avoid}}@media (max-width:600px){table{display:block;overflow:auto;white-space:nowrap}}</style>'+
    '<header><b>金沙江流域森林生态智能评估</b><span>林格核查 · 待人工复核'+(reply.answerModel?' · 含 AI 辅助':' · 规则核查')+'</span></header><p>'+escapeHTML(report.site+' · '+report.index+' · '+report.scope)+'<br>'+escapeHTML('资料版本 '+report.context.version+' · '+report.algorithm+' · 下降线 '+report.drop+' · 主回升线 '+report.mainLine+' · 本轮回升线 '+report.line)+'</p>'+
    '<h1>'+escapeHTML(report.title)+'</h1><small>提问　'+escapeHTML(prompt)+'</small><p>'+escapeHTML(report.detail)+'</p><p>'+escapeHTML(report.limit)+'</p>'+
    '<p><b>下一步　</b>'+escapeHTML(report.next)+'</p>'+(reply.notice?'<p>'+escapeHTML(reply.notice)+'</p>':'')+table+trials+rows+
    '<h2>原始依据</h2><ul>'+proof+'</ul><small>运行 '+escapeHTML(report.runId)+' · 本稿未签发，原始证据链接需在对应工作台打开。</small></html>'
}
export function download(name:string,content:string,type:string){
  const url=URL.createObjectURL(new Blob([content],{type})),link=document.createElement('a')
  link.href=url
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
