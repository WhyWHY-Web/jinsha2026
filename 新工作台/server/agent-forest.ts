import {filterQuery,forestNames,qaNames,rainRules,subset} from './recovery-common.ts'
import {briefStatusNames as statusNames} from './brief-facts.ts'
import {evidence as readEvidence,type RecoveryReader} from './recovery-routes.ts'
import {classify} from './recovery-engine.ts'
import type {Topic,Context,Point,CellTrace,ForestBrief} from './agent-forest-types.ts'
import type {Evidence,Filter,ResultCell,Run,RunInfo,Status} from './recovery-types.ts'
import {referenceLabel} from './study-window.ts'
import {outcomeText} from './brief-facts.ts'

type Fields=Record<string,unknown>
type Intent={topic:Topic;ids:string[];step?:number;steps?:number[];date?:string;line?:number;error?:string}
type Link={label:string;detail:string;url?:string}
const numerals=['零','一','二','三','四','五','六','七','八','九','十']
const gridPattern=/R\s*\d{2}\s*C\s*\d{2}(?!\d)/ig
const includesGrid=/R\s*\d+\s*C\s*\d+/i
const askCell=/这(?:一)?(?:个)?(?:林|网)?格|当前(?:选中)?(?:的)?(?:林|网)?格|选中(?:的)?(?:林|网)?格|本格|该格|所选(?:林|网)?格|这块|这片林|这块地/
const detailQuestion=/随访|达线|回升线|未定|缺测|缺口|有效子格|同季|补证|跌破|回落|断线|空心点|第\s*[零一二三四五六七八九十两\d]+\s*期|第几期|哪两期|哪几期|判定依据|这期|本期|当前期|降幅线|持续下降|连续两期|判定标准|确认回升|先查哪|质控|原始证据/
const batchQuestion=/这批|整批|本批|本次会审|当前筛选|当前这|[一二三四五六七八九十两\d]+\s*(?:个)?(?:林)?格|哪些格|哪几格|多少格|几格|恢复率|回升率|达线率|多少比例|占比|本次复核/
const comparison=/比较|对比|对照|相比|比一比|比一下|不同|区别|差别|差异|差在|差多少|谁先|谁早|哪个更/
const numberFor=(n:string)=>/^\d+$/.test(n)?Number(n):numerals.indexOf(n.replace('两','二'))
const workspace=(q:Fields)=>JSON.stringify([q.runId,q.page,q.layer,q.compareCells??[],q.groupA,q.groupB,q.eventSet,q.version,q.metric])
// Inherit only read coordinates. Changing the selection, current grid or time cursor
// invalidates conversational references, even when the same grid IDs exist elsewhere.
function priorContext(history:unknown,q:Fields,version?:string){
  const last=Array.isArray(history)?history.at(-1)?.forest:undefined
  if(!last||!q.selection||last.selection!==q.selection||last.anchor!==q.cell||last.workspace!==workspace(q)||version!==undefined&&last.version!==version||
      last.workspaceFrame!==q.frame||!Array.isArray(last.ids)||last.ids.length>2||
      !last.ids.every((id:unknown)=>typeof id==='string'&&/^R\d\dC\d\d$/.test(id)))return
  return last as Context
}
export function forestIntent(text:string,q:Fields,history:unknown,version?:string):Intent|undefined{
  const explicit=includesGrid.test(text)
  if(!explicit&&!askCell.test(text)&&(!q.page&&!q.cell||q.page==='events'))return
  if(!explicit&&/分组|固定组|低海拔|高海拔|偏北|偏南|站点|项目站|站网|全流域|全站|林地恢复|林地.*更慢|偏干事件|跨区|各样区|土层|情景|修正|导入|提交|刷新|预报|RSEI|EEI|年降水|个月|月降水|全期评估|证据包/iu.test(text))return
  const ids=(text.match(gridPattern)??[]).map(id=>id.replace(/\s/g,'').toUpperCase())
  const last=priorContext(history,q,version)
  const steps=[...text.matchAll(/第\s*([零一二三四五六七八九十两\d]+)\s*期/g)].map(m=>numberFor(m[1]))
  if(steps.length===1){
    const second=text.match(/期\s*(?:和|、|与|还有|及)\s*([零一二三四五六七八九十两\d]+)\s*期/)
    if(second)steps.push(numberFor(second[1]))
  }
  const step=steps[0]
  const dates=text.match(/\d{4}-\d\d-\d\d/g)??[]
  const date=dates[0]
  const invalid=(error:string):Intent=>({topic:'cell',ids:[],error})
  if(/第\s*[-−+.]|第\s*\d+\.\d+\s*期/.test(text))return invalid('随访期次必须为有效的正整数。')
  if(!explicit&&last?.ids.length===2&&/交换顺序|反过来|倒过来|换序/.test(text))
    return {topic:'compare',ids:[...last.ids].reverse(),date,step:date?undefined:step??last.step}
  if(explicit&&ids.length!==(text.match(/R\s*\d+\s*C\s*\d+/ig)??[]).length)return invalid('请核对格号格式，例如 R16C11。')
  if(ids.length>2||new Set(ids).size!==ids.length)return invalid('请指定两个不同且在当前筛选中可见的林格。')
  if(dates.length>1||date&&steps.length||/第\s*[\d一二三四五六七八九]+[、和至到]/.test(text))
    return invalid('请按单个日期，或“第 2 期和第 8 期”的格式指定随访期。')
  const selected=askCell.test(text)
  const follow=/^(?:它|他|那|这两|再|还有|为什么|为啥|接着|依据|然后|怎么|原因|继续)|呢[？?]?$/.test(text)
  const speech=/答辩|口播|解说词|讲稿|汇报稿|汇报摘要|简要摘要|陈述稿|讲给评委|怎么向评委|给评委|一句话总结/.test(text)
  const batch=batchQuestion.test(text)&&!selected&&!ids.length
  const test=/回升线|回升阈值|容差|阈值检验|阈值敏感|换个阈值|稳健性/.test(text)&&/调整|改|如果|换|检验|严格|放宽|变|敏感|稳健|试算|调到|设为|[0０][.．]\d+/.test(text)
  const compare=ids.length>1||comparison.test(text)&&(explicit||selected||/两格|两者|这俩|对比格|两块|两个林格/.test(text))
  const related=last?.topic==='sensitivity'&&/[−-]\s*0\./.test(text)||explicit||selected||date||detailQuestion.test(text)||batch||speech||compare||test||
    /怎么判|恢复了吗|恢复了没|恢复没有|恢复情况|判错|判为|这两格|因果|干旱导致|已经恢复|接下来|下一步|该干什么|怎么核实|怎么核查|哪一期|是否恢复|复核建议|先补|补什么|试算|^它|^为什么[？?]?$|当前结论|这张图|看不懂|帮我解读|这个结果|判对了吗|^分析一下[。？?]?$/.test(text)
  if(!related&&!(last&&follow&&text.length<12&&!/站|年|月|降雨|降水|气温|算法|模型|怎么用|定位|打开/.test(text)))return
  if(!explicit&&!selected&&/林地占比|森林覆盖|气温|温度|月降雨|年降雨|年均|年NDVI|风险|碳|蒸散|土壤保持|水源涵养|气候台账/i.test(text))return
  if(!explicit&&!selected&&/NDVI|绿度|降水|降雨|土壤|气候|坡向|海拔/i.test(text)&&!detailQuestion.test(text)&&!speech&&!batch&&!test)return
  if(explicit&&!ids.length)return {topic:'cell',ids:['格号格式无效']}
  const inherited=!ids.length&&!selected&&!batch&&last&&(follow||step!==undefined||detailQuestion.test(text))
  const anchors=inherited?last.ids:[]
  const current=typeof q.cell==='string'?q.cell:undefined
  if(!selected&&!ids.length&&current&&Array.isArray(q.compareCells)&&(compare||!last&&(step!==undefined||date||follow))){
    const peers=q.compareCells.filter((id):id is string=>typeof id==='string'&&/^R\d\dC\d\d$/.test(id)&&id!==current)
    if(peers.length)ids.push(current,...peers)
  }
  if(compare&&ids.length===1){
    const other=!selected&&last?.ids.length===1&&last.ids[0]!==ids[0]?last.ids[0]:current
    if(other&&other!==ids[0])ids.unshift(other)
  }
  const scope=ids.length?ids:anchors.length?anchors:current?[current]:[]
  const wanted=step??(inherited&&Number.isInteger(last.step)&&!/本期|这期|当前期/.test(text)?last.step:undefined)
  if(test||/试算/.test(text)||last?.topic==='sensitivity'&&/[−-]\s*0\./.test(text)){
    const values=text.normalize('NFKC').replace(/[−–]/g,'-').match(/[+-]?\s*\d*\.\d+|[+-]\s*\d+(?!\.)/g)??[]
    const line=values.length?Number(values[0].replace(/\s/g,'')):undefined
    if(values.length>1||line===undefined&&/改为|设为|调到|改成/.test(text)||line!==undefined&&![-.01,-.02,-.03].includes(line))
      return invalid('回升线只支持 -0.01、-0.02、-0.03。请选择一档，未做近似替换。')
    return {topic:'sensitivity',ids:explicit||selected?scope:!batch&&last?.topic==='sensitivity'?last.ids:[],line}
  }
  if(steps.length>1){
    if(scope.length!==1||compare)return invalid('多期并问请先指定一个林格。')
    return {topic:'period',ids:scope,steps,step}
  }
  if(speech)return {topic:'speech',ids:selected||explicit?scope:[]}
  if(!compare&&!selected&&!explicit&&(batch||/优先|哪些|哪几|清单|补证顺序|补证名单/.test(text))){
    if(step!==undefined||date)return invalid('批次回升率按完整随访窗口统计。要核对指定期次，请提供林格号。')
    if(/未定|缺测|补证|先补|优先|待查|缺口/.test(text))return {topic:'gaps',ids:[]}
    return {topic:'batch',ids:[]}
  }
  if(!explicit&&!selected&&scope.length>1&&/^它/.test(text))return invalid('请明确要问 '+scope.join(' 还是 ')+'。')
  if(compare||scope.length===2)return {topic:'compare',ids:scope,step:wanted,date}
  const topic:Topic=date||step!==undefined||/本期|这期|当前期|子格|为什.*缺测|缺测原因|为啥.*缺测|断线/.test(text)?'period':
    /持续下降|怎么.*下降|判为下降|下降依据|下降判据/.test(text)?'decline':
    /海拔|坡向|坡度|土壤|地形|林种|林型|黏粒|粘粒|坐标|经纬/.test(text)?'terrain':
    /证明|导致|因果|归因|没恢复|完全恢复|就恢复|长期|真的恢复|代表什么|生态修复|等于|退化/.test(text)?'limits':
    /判据|规则|阈值|公式|怎么算|同季参照|基线|基准|标准|算法|数据源/.test(text)?'method':
    inherited&&last.topic==='period'&&follow?'period':'cell'
  return {topic,ids:scope,step:topic==='period'?wanted:undefined,date}
}

const show=(n:number|null)=>n===null?'缺测':String(n)
const stepLabel=(p:Point)=>p.step?'第 '+p.step+' 期':p.start
const span=(p:Point)=>p.start+' 至 '+p.end
const missing=(info:RunInfo,c:ResultCell)=>info.frames.flatMap((p,i)=>p.step&&p.step<=c.followed&&c.delta[i]===null?[p.step]:[])
const status=(c:ResultCell)=>c.confirm!==null?'第 '+c.confirm+' 期首次达线':statusNames[c.status]
const minimum=(info:RunInfo)=>info.spec.qa==='four'?4:3
function link(info:RunInfo,filter:Filter,id?:string,frame?:number,pane='map'){
  const params=new URLSearchParams({scene:'dashboard',board:'study',mode:'recovery',pane,runId:info.runId,layer:'progress'})
  for(const [k,v] of filterQuery(filter))params.set('grid_'+k,v)
  params.set('gridVersion',info.spec.version)
  if(id)params.set('cell',id)
  if(frame!==undefined)params.set('frame',String(frame))
  return '?'+params
}
function excludedReasons(obs:Evidence['observations'][number]){
  const counts=new Map<string,number>()
  for(const child of obs.children)for(const reason of child.reasons)counts.set(reason,(counts.get(reason)??0)+1)
  return [...counts].map(([reason,n])=>reason+' × '+n)
}
async function trace(reader:RecoveryReader,run:Run,cell:ResultCell,filter:Filter):Promise<CellTrace>{
  let evidence:Evidence|undefined
  try{evidence=await readEvidence(reader,run,cell.id)}
  catch(error){
    const problem=error as {name?:string;code?:string;status?:number}
    if(problem.code!=='ENOENT'&&problem.code!=='RECOVERY_MISSING'&&problem.status!==404)throw error
    // Previously prepared result cells may be available offline without child QA.
    // Never infer exclusions from the parent value or the number of valid pixels.
  }
  const points=run.info.frames.map(({phase,start,end,step},i)=>{
    const obs=evidence?.observations[i]
    return {phase,start,end,step,value:cell.level[i],base:cell.base[i],delta:cell.delta[i],valid:cell.validity[i],
      ...(obs?{years:obs.years,excluded:excludedReasons(obs),reference:obs.reference}:{})}
  })
  return {id:cell.id,status:cell.status,label:status(cell),rainId:cell.rainId,confirm:cell.confirm,followed:cell.followed,
    points,url:link(run.info,filter,cell.id),raw:!!evidence}
}

function explainPoint(p:Point,info:RunInfo){
  const valid='有效子格 '+p.valid+'/4'
  if(p.delta!==null)return valid+'。'+info.spec.index+' '+show(p.value)+' 减去同季参照 '+show(p.base)+'，偏差为 '+p.delta+'。'
  const quality=p.excluded?.length?'，排除标记为'+p.excluded.join('、'):''
  const base=p.base===null?'同季参照'+(p.years!==undefined?'只有 '+p.years+' 个有效年，至少需要 4 年':'不足')+'。':''
  return valid+(p.valid<minimum(info)?'，少于要求的 '+minimum(info)+' 个':'')+quality+'。'+base+'缺测保留为空，不按 0 计算。'
}
function explainDecision(c:ResultCell,info:RunInfo,points:Point[]){
  const limit=-info.spec.tolerance
  if(c.confirm!==null){
    const pair=points.filter(p=>p.step===c.confirm!-1||p.step===c.confirm)
    const later=points.find(p=>p.step&&p.step>c.confirm!&&p.delta!==null&&p.delta<limit)
    return '第 '+(c.confirm-1)+'、'+c.confirm+' 期的同季偏差分别为 '+pair.map(p=>show(p.delta)).join('、')+
      '，连续两期均 ≥ '+limit+'。'+(later?stepLabel(later)+' 降至 '+later.delta+'，再次低于回升线。':'')
  }
  const gaps=missing(info,c)
  if(c.status==='unknown')return '第 '+gaps.join('、')+' 期缺测。现有有效观测中，没有连续两期的同季偏差都 ≥ '+limit+'。'
  if(c.status==='censored')return '已完整随访 '+c.followed+' 期，未出现连续两期同季偏差均 ≥ '+limit+'。'
  if(c.status==='noDrop')return '事件内没有连续两个完整合成期的偏差都 ≤ '+(-info.spec.drop)+'。不进入回升时间统计。'
  if(c.status==='insufficient')return '事件内 '+c.total+' 期只有 '+c.valid+' 期有效。判定需要至少六成有效，且有连续两个有效期。'
  if(c.status==='cover')return '地类或质量在 '+(c.change??'观测窗口内')+' 发生变化，后续资料不能按原判据继续比较。'
  if(c.status==='recurrent')return '再次发生偏干事件，后续变化无法单独归入本次事件。'
  return '事件或随访超出可观测窗口，现有资料不足以完成判定。'
}
function nextCheck(c:ResultCell,info:RunInfo,points:Point[]){
  const candidate=windows(c,info)[0]?.[0]
  const p=candidate&&points.find(p=>p.step===candidate)
  if(p)return '先补查第 '+candidate+' 期（'+span(p)+'）的独立影像，记录来源、云掩膜和可判范围。'
  if(c.status==='unknown')return '有效窗口内没有只靠补查缺测期就能达线的组合，保留未定。'
  const fall=points.find(p=>p.step&&c.confirm!==null&&p.step>c.confirm&&p.delta!==null&&p.delta< -info.spec.tolerance)
  if(fall)return '核对第 '+fall.step+' 期的回落和后续影像，区分首次达线与持续恢复。'
  if(c.confirm!==null)return '核对首次达线的两期原值和后续观测，再用独立影像交叉验证。'
  if(c.status==='noDrop')return '对照事件内的连续有效期，保留为未检出下降的对照格。'
  return '核对事件时间、地类稳定性和有效期数，记录无法判断的原因。'
}

function windows(c:ResultCell,info:RunInfo){
  if(c.status!=='unknown')return []
  const pairs:number[][]=[]
  for(let i=1;i<info.frames.length;i++){
    const n=info.frames[i].step
    if(!n||n<2||n>c.followed)continue
    const pair=c.delta.slice(i-1,i+1)
    if(pair.some(d=>d!==null&&d< -info.spec.tolerance))continue
    const gaps=pair.flatMap((d,j)=>d===null?[n-1+j]:[])
    if(gaps.length&&!pairs.some(p=>String(p)===String(gaps)))pairs.push(gaps)
  }
  return pairs.sort((a,b)=>a.length-b.length||a[0]-b[0])
}
function entry(c:ResultCell,info:RunInfo,filter:Filter,cursor:number){
  const [priority=[],alternative]=windows(c,info)
  const first=info.frames.findIndex(p=>p.step===priority[0])
  const frame=first<0?cursor:first
  const reason=first<0?(c.status==='unknown'?'窗口内无可行组合，保留未定。':''):
    info.frames[first].start+' 至 '+info.frames[first+priority.length-1].end+
    (priority.length===1?'，相邻一期已达线。':'，两期都缺测。')
  return {id:c.id,label:status(c),status:c.status,gaps:missing(info,c),priority,alternative,frame,reason,url:link(info,filter,c.id,frame)}
}
function trials(info:RunInfo,cells:ResultCell[]){
  return ([.01,.02,.03] as const).map(tolerance=>{
    const rows=cells.map(c=>{
      const exposure=info.event.exposures.find(e=>e.rainId===c.rainId)!
      const {status,confirm,followed}=classify(info.frames,c.delta,exposure,c.change,{drop:info.spec.drop,tolerance})
      const label=confirm?'第 '+confirm+' 期首次达线':statusNames[status]
      const change=status===c.status&&confirm===c.confirm?'':(c.confirm?'第 '+c.confirm+' 期首次达线':statusNames[c.status])+' → '+label
      return {id:c.id,status,confirm,followed,change}
    })
    return {line:-tolerance,rows,label:tolerance===info.spec.tolerance?'主试验':'试算',
      confirmed:rows.filter(r=>r.confirm!==null).length,unknown:rows.filter(r=>r.status==='unknown').length}
  })
}
type Narrative=Pick<ForestBrief,'title'|'detail'|'next'|'limit'>
function batchBrief(topic:Topic,info:RunInfo,s:ReturnType<typeof subset>,wholeMeeting:boolean):Narrative{
  const t=s.totals
  const unknown=t.statuses.unknown
  const fraction=t.declined?t.confirmed+' / '+t.declined+(t.declined<5?'（小样本，仅列数量）':'（'+(100*t.confirmed/t.declined).toFixed(1)+'%）'):'没有持续下降格'
  const unresolved='随访缺测未定 '+unknown+' 格'
  const unit=wholeMeeting?'本次会审':'当前筛选'
  const others=Object.entries(t.statuses).filter(([status,count])=>count&&['cover','truncated','recurrent','censored'].includes(status))
    .map(([status,n])=>statusNames[status as Status]+' '+n+' 格')
  const caution='首次达线不代表持续恢复，缺测不能判为未恢复。'
  const shared=t.declined?'这些下降格分布在 '+t.declineRain+' 个雨格中，不能据此证明因果关系。':'没有可用于计算回升比例的分母。'
  const next=unknown?'优先核对未定格中可能补成连续两期的缺口，记录独立影像日期和质量。':'核对原始合成期和分母，再引用筛选结果。'
  const ratio=t.declined?'首次达线 '+fraction:'没有持续下降格，回升比例不可计算'
  if(topic==='speech'){
    const intro=wholeMeeting?'本次事件纳入 '+info.totals.included+' 个林格，'+info.totals.judged+' 格可判。':
      '当前筛选纳入 '+t.included+' 个林格，'+t.judged+' 格可判。'
    return {title:unit+' · 汇报摘要',detail:info.name+'在 '+info.event.start+' 至 '+info.event.end+' 出现相对偏干时段。'+intro+
      '其中 '+t.declined+' 格持续下降；'+outcomeText(s.cells.filter(c=>c.decline!==null))+'。'+caution+shared,next,limit:'本段为研究草稿，引用时保留时段、筛选和资料版本。'}
  }
  if(topic==='gaps')return {title:unit+'有 '+unknown+' 格需补查随访缺口',
    detail:(unknown?s.cells.filter(c=>c.status==='unknown').slice(0,12).map(c=>c.id).join('、')+(unknown>12?' 等':'')+'尚不能确定是否达线。':'没有随访缺测未定的林格。')+
    '共 '+t.included+' 格，持续下降 '+t.declined+' 格，'+ratio+'。',next,limit:caution}
  return {title:unit+' · '+ratio,detail:'纳入 '+t.included+' 格，可判 '+t.judged+' 格。按持续下降的 '+t.declined+' 格统计，'+
    unresolved+'。'+(others.length?others.join('，')+'。':'')+shared,next,limit:caution}
}

function singleBrief(intent:Intent,info:RunInfo,c:ResultCell,trace:CellTrace,frame:number):Narrative{
  const {points}=trace
  const p=points[frame]
  const title=c.id+' · '+trace.label
  const decision=explainDecision(c,info,points)
  const cursor=stepLabel(p)+(p.delta===null?'缺测。':'偏差 '+p.delta+'。')
  const next=nextCheck(c,info,points)
  const caution=c.confirm!==null?'首次达线只反映同季绿度，不能证明持续恢复。':'缺测不能当作未恢复，也不能由此判断恢复速度。'
  const line=-info.spec.tolerance
  const periodRule='判定持续下降要求事件内连续两个有效期偏差 ≤ '+(-info.spec.drop)+'。回升要求随访连续两期偏差 ≥ '+line+'。'
  if(intent.topic==='decline'){
    const event=points.filter(p=>p.phase==='event')
    const pair=c.decline===null?[]:event.slice(c.decline-2,c.decline)
    return {title:c.id+' · '+(pair.length?'事件内持续下降':statusNames[c.status]),
      detail:(pair.length?pair.map(v=>span(v)+' 偏差 '+show(v.delta)).join('，')+'，连续两期均 ≤ '+(-info.spec.drop)+'。':decision)+
        '事件内 '+c.valid+'/'+c.total+' 期有效。',next,limit:'下降判定只用事件期。随访另行核对回升，不能据此归因。'}
  }
  if(intent.topic==='period'&&intent.steps){
    return {title:c.id+' · 随访逐期核对',detail:intent.steps.map(n=>{
      const point=points.find(v=>v.step===n)!
      return stepLabel(point)+'（'+span(point)+'）'+explainPoint(point,info)
    }).join('\n'),next,limit:caution}
  }
  if(intent.topic==='period'){
    const result=p.delta===null?'缺测':p.step?(p.delta>=line?'达到单期回升线':'低于回升线'):'偏差 '+p.delta
    const note=p.step&&p.step>c.followed?'本期在判定窗口外，不改写此前结论。':
      p.phase==='cross'?'这期跨越事件边界，不纳入连续期判定。':p.phase==='before'?'本期用于事件前对照。':''
    return {title:c.id+' · '+stepLabel(p)+' '+result,detail:span(p)+'，'+explainPoint(p,info)+note,next,
      limit:'全程结论为'+trace.label+'。'+(p.delta===null?'缺测不能视为未恢复。':'单期读数不足以判定连续达线。')}
  }
  if(intent.topic==='terrain')return {title:c.id+' · '+(forestNames[c.forestType]??'林格')+'背景',
    detail:'海拔 '+c.z.toFixed(1)+' m，坡度 '+c.slope.toFixed(1)+'°，坡向 '+(c.aspect===null?'未知':c.aspect.toFixed(1)+'°')+
      '（'+c.face+'），表土黏粒 '+(c.clay===null?'未匹配':c.clay.toFixed(1)+'%')+'。中心点 '+c.lon.toFixed(5)+'° E，'+c.lat.toFixed(5)+'° N。',
    next:'核对高程样本、坡向一致度和土点匹配距离，再与同一事件的林格比较。',limit:'地形与土壤是空间背景，不能据此证明恢复差异的原因。'}
  if(intent.topic==='limits')return {title:c.id+' · '+trace.label,
    detail:'缺测不能解释成未恢复。现有数据不能证明干旱导致退化，也不能证明森林已经完全恢复。'+decision,next,
    limit:'还需独立影像、现场记录与可比的对照样本。'}
  if(intent.topic==='method')return {title:c.id+' · '+info.spec.index+' 同季偏差判据',
    detail:'合成期观测值减去 '+referenceLabel+' 年同一时段的中位数。每期至少 '+minimum(info)+' 个有效子格，参照至少 4 个有效年。'+periodRule,
    next,limit:'本格结论为'+trace.label+'。'+caution}
  if(intent.topic==='speech')return {title:c.id+' · 汇报摘要',detail:info.name+' '+info.event.start+' 至 '+info.event.end+
    ' 的偏干事件中，'+c.id+' 的结论是'+trace.label+'。'+decision+caution,next,limit:'研究草稿，须由复核人核对原始依据。'}
  return {title,detail:decision+(p.delta===null||p.step!==null&&p.step!==c.confirm?cursor:''),next,limit:caution}
}

function pairBrief(info:RunInfo,cells:ResultCell[],traces:CellTrace[],frame:number):Narrative{
  const [a,b]=cells
  const [left,right]=traces.map(t=>t.points[frame])
  const joint=left.delta!==null&&right.delta!==null
  const diff=joint?'差值（'+a.id+' − '+b.id+'）为 '+Number((left.delta!-right.delta!).toFixed(6))+'。':'本期没有成对有效值，不能计算差值。'
  const common=traces[0].points.reduce((last,p,i)=>p.step!==null&&p.step<=Math.min(a.followed,b.followed)&&p.delta!==null&&traces[1].points[i].delta!==null?i:last,-1)
  const alt=traces[0].points[common]
  const comparison=joint?'':alt?'另看共同有效的'+stepLabel(alt)+'（'+span(alt)+'），差值（'+a.id+' − '+b.id+'）为 '+
    Number((alt.delta!-traces[1].points[common].delta!).toFixed(6))+'。':'判定窗口内没有共同有效的随访期。'
  const shared=a.rainId===b.rainId?'两格共用雨格 '+a.rainId+'，不能视为两次独立降水事件。':'两格对应不同雨格，需核对各自的降水背景。'
  const target=cells.findIndex(c=>c.status==='unknown')===1?1:0
  return {title:traces.map(t=>t.id+' '+t.label).join('，'),
    detail:stepLabel(left)+'同季偏差分别为 '+show(left.delta)+'、'+show(right.delta)+'。'+diff+comparison+shared,
    next:cells[target].id+' · '+nextCheck(cells[target],info,traces[target].points),
    limit:cells.some(c=>c.confirm===null)?'结局未全部确认，不能据此排列恢复快慢。':'可比较首次达线期次，不能由两格推断区域恢复速度。'}
}

function clarify(answer:string,suggestions:string[]=['当前林格怎么判定？','当前筛选哪些格要补证？']){
  return {mode:'local' as const,answer,evidence:[] as Link[],suggestions}
}
export async function forestAnswer(intent:Intent,q:Fields,reader:RecoveryReader,run:Run,filter:Filter){
  const {info}=run
  const s=subset(run,filter)
  if(intent.error)return clarify(intent.error,intent.error.includes('只支持')?[-.01,-.02,-.03].map(line=>'回升线改为 '+line):undefined)
  if(q.version&&q.version!==info.spec.version)return clarify('资料版本不一致，请重新载入。')
  if(intent.steps?.some(n=>!info.frames.some(p=>p.step===n)))return clarify('有期次超出随访窗口，请核对后重问。')
  if(intent.date&&(!Number.isFinite(Date.parse(intent.date))||new Date(intent.date).toISOString().slice(0,10)!==intent.date))
    return clarify('日期无效，请核对合成期起止日期。')
  if(!s.cells.length)return clarify('当前筛选没有林格。请清空格号或调整筛选后再问。',[])
  if(intent.ids.length>2)return clarify('请指定两个不同且可见的林格。')
  const batch=intent.topic==='batch'||intent.topic==='gaps'||intent.topic==='speech'&&!intent.ids.length
  if(!batch&&intent.topic!=='sensitivity'&&!intent.ids.length)return clarify('请先在当前试验中选择一个林格，或直接输入完整格号。')
  const cells:ResultCell[]=[]
  for(const id of intent.ids){
    const row=s.cells.find(c=>c.id===id)
    if(!row)return clarify(id+' 不在本次筛选范围内，请核对格号和筛选条件。')
    cells.push(row)
  }
  if(intent.topic==='compare'&&(cells.length!==2||cells[0]===cells[1]))
    return clarify('请给出两个不同格号，或在当前林格旁选择一个对比格。',s.cells.filter(c=>c!==cells[0]).slice(0,3).map(c=>'与 '+c.id+' 比较'))
  const cursor=typeof q.frame==='number'?q.frame:info.frames.length-1
  const frame=intent.date?info.frames.findIndex(p=>p.start<=intent.date!&&p.end>=intent.date!):
    intent.step===undefined?cursor:info.frames.findIndex(p=>p.step===intent.step)
  if(!Number.isInteger(frame)||!info.frames[frame])return clarify('当前试验没有这一期次。请核对随访期或重新选择时间。')
  const traces=await Promise.all(cells.map(c=>trace(reader,run,c,filter)))
  const audit=cells.length?[]:s.cells
  // Bound concurrent reads. A missing partition permits summary-only use, a mismatch never does.
  let unavailable=0
  for(let offset=0;offset<audit.length;offset+=6){
    const checked=await Promise.all(audit.slice(offset,offset+6).map(c=>trace(reader,run,c,filter)))
    unavailable+=checked.filter(t=>!t.raw).length
  }
  const selected=cells[0]
  const wholeMeeting=q.page==='meeting'&&s.selection===info.runId+'?status=drop'
  const fixed=(cells.length?cells:s.cells).filter(c=>c.decline!==null)
  const tests=intent.topic==='sensitivity'?trials(info,fixed):undefined
  const scope=cells.length?cells.map(c=>c.id).join('、'):(wholeMeeting?'本次会审':'当前筛选')+' '+s.cells.length+' 格'
  const narrative:Narrative=tests?{
    title:scope+' · 回升线试算'+(intent.line!==undefined?' '+intent.line:''),
    detail:fixed.length?tests.map(t=>t.label+' '+t.line+'，首次达线 '+t.confirmed+' / '+fixed.length+'，缺测未定 '+t.unknown+' 格'+
      (fixed.length===1&&t.rows[0].confirm?'，第 '+t.rows[0].confirm+' 期首次达线':'')+'。').join(' '):'没有持续下降格，比例不可计算。',
    next:'对照变化格的相邻两期偏差。试算只改变连续两期须达到的回升线。',
    limit:'固定当前持续下降格，主试验、台账和签发结果不变。首次达线不代表持续恢复。'
  }:batch?batchBrief(intent.topic,info,s,wholeMeeting):traces.length===2?pairBrief(info,cells,traces,frame):
    singleBrief(intent,info,selected,traces[0],frame)
  const roster=batch?s.cells.filter(c=>intent.topic!=='gaps'||c.status==='unknown').map(c=>entry(c,info,filter,frame)):[]
  if(intent.topic==='gaps'){
    roster.sort((a,b)=>(a.priority.length||99)-(b.priority.length||99)||a.frame-b.frame||a.id.localeCompare(b.id))
    narrative.detail=roster.map(r=>r.id+' '+(r.priority.length?'补查第 '+r.priority.join('、')+' 期，':'')+r.reason).join(' ' )||narrative.detail
    narrative.limit='补查只表示优先级。未定不等于未恢复，另源影像不得填入 MODIS 原始空值。'
  }
  const activeTest=tests?.find(t=>t.line===intent.line)
  if(activeTest){
    for(const trace of traces){
      const result=activeTest.rows.find(r=>r.id===trace.id)
      if(!result)continue
      trace.confirm=result.confirm
      trace.status=result.status
      trace.label=result.confirm?'第 '+result.confirm+' 期首次达线':statusNames[result.status]
      trace.followed=result.followed
    }
  }
  const site=info.name+' · '+info.event.start+' 至 '+info.event.end
  const context:Context={workspace:workspace(q),version:info.spec.version,selection:s.selection,anchor:typeof q.cell==='string'?q.cell:undefined,
    workspaceFrame:typeof q.frame==='number'?q.frame:undefined,ids:intent.ids,step:intent.step,topic:intent.topic}
  const forest:ForestBrief={...narrative,context,site,index:info.spec.index,line:activeTest?.line??-info.spec.tolerance,mainLine:-info.spec.tolerance,minimum:minimum(info),
    frame,runId:info.runId,traces,roster,tests,requested:intent.line,scope,algorithm:info.algorithm,drop:-info.spec.drop}
  const evidence:Link[]=traces.map(t=>({label:t.id+' · 原始证据',detail:span(t.points[frame])+' · '+explainPoint(t.points[frame],info),url:t.url+'&frame='+frame}))
  evidence.push({label:'偏干事件与判据',detail:site+' · CHIRPS v2 · '+rainRules[info.spec.rain]+' · MOD13Q1 '+info.spec.index+
    ' · '+qaNames[info.spec.qa]+' · '+referenceLabel+' 年同季参照 · 主回升线 '+forest.mainLine+(activeTest?' · 本轮回升线 '+activeTest.line:''),url:link(info,filter,selected?.id,frame,'report')},
    {label:'核对研究范围',detail:s.totals.included+' 格 · '+s.totals.rain+' 个雨格 · '+s.totals.soils+' 个土点 · '+s.selection,
      url:link(info,filter,selected?.id,frame,q.page==='meeting'?'meeting':'map')})
  const unverified=traces.filter(t=>!t.raw)
  const contrast=selected?s.cells.find(c=>c.status==='unknown'&&c!==selected&&c.rainId===selected.rainId)??
    s.cells.find(c=>c.status==='confirmed'&&c!==selected&&c.rainId===selected.rainId)??s.cells.find(c=>c!==selected):undefined
  const nextQuestions=tests?tests.map(t=>'这批林格回升线改成 '+t.line):batch?[
    ...(roster[0]?['解释 '+roster[0].id+' 的判定依据']:[]),
    intent.topic==='gaps'?'这批林格的回升率是多少？':'哪些林格要优先补证？',
    '给我一段简要汇报摘要'
  ]:[
    ...(traces[0].points[frame].step?['为什么 '+selected.id+' 第 '+traces[0].points[frame].step+' 期是这个结果？']:[]),
    ...(contrast?['比较 '+selected.id+' 和 '+contrast.id]:[]),
    '哪些林格需要补证？','给我一段简要汇报摘要'
  ]
  return {mode:'local' as const,answer:[narrative.title,narrative.detail,narrative.limit,'下一步建议 '+narrative.next].join('\n'),
    evidence,forest:{...forest,contrast:contrast?.id},study:{tool:'recovery',runId:info.runId,selection:s.selection,totals:s.totals,unit:'林格',spec:info.spec},
    suggestions:nextQuestions,notice:unavailable?unavailable+' 格原始子格资料未备，仅使用已备汇总。联网后请重新核对。':unverified.length?unverified.map(t=>t.id).join('、')+' 的原始子格资料暂不可用。本次仅展示已备结果，联网后可重新核对排除原因。':undefined}
}
