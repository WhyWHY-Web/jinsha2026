import {studyWindow,inStudyYear,windowLabel} from './study-window.ts'
import {forestAnswer,forestIntent} from './agent-forest.ts'
import type {Catalog,Filter} from './recovery-types.ts'
import {compareSupport,eventSetNames,eventSets,eventSummary,faces,filterQuery,limitations,parseFilter,selectCells,subset,summarize} from './recovery-common.ts'
import {briefStatusNames as statusNames} from './brief-facts.ts'
import {plans,screenStations,shortlist} from './annual-study.ts'
import type {Plan,StudyClimate} from './annual-study.ts'
import type {RecoveryReader} from './recovery-routes.ts'
import type {Dashboard} from '../src/data'
import {assessPeriod,type PeriodScope} from './period-assessment.ts'
import type {EcologyHistory} from './year-types.ts'

type Source=Pick<Dashboard,'stations'|'ndviHistory'>
export type StudyTools={
  stations?:{name:string}[]
  publicMode?:boolean
  recovery?:()=>Promise<RecoveryReader>
  readHistory?:()=>Promise<EcologyHistory>
  readAnnual?:(q:URLSearchParams,ledger:boolean)=>Promise<{data:Source;climate:StudyClimate;scope:string}>
}
type Link={label:string;detail:string;url?:string}
function answer(text:string,evidence:Link[]=[],study?:Record<string,unknown>){
  return {mode:'local' as const,answer:text,evidence,study,action:undefined}
}
function record(v:unknown):Record<string,unknown>{
  return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
}
function studyURL(q:URLSearchParams){
  return '?scene=dashboard&board=study&'+q
}
const relative=(value:number)=>Math.abs(value).toFixed(4)
const lowRule=/五年新低|[前近]五年(?:的)?最低|5年新低|五年最低/u
async function annual(prompt:string,study:Record<string,unknown>,input:Record<string,unknown>,tools:StudyTools){
  const specified=lowRule.test(prompt)?'low':/增雨且降绿|增雨降绿/.test(prompt)?'rain':/仅按降幅/.test(prompt)?'decline':undefined
  const plan=study.plan??input.plan??specified
  if(typeof plan!=='string'||!Object.hasOwn(plans,plan)||!tools.readAnnual)
    return answer('需要年度选站规则、范围、研究年及名额。请先在年度选站研究中选择条件。')
  if(specified&&specified!==plan)return answer('当前提问条件为“'+plans[plan as Plan]+'”。请先切换选站规则，锁定时需先解锁。')
  const year=Number(study.year??input.year),base=Number(study.base??input.compareYear??year-1)
  const budget=Number(study.budget??input.budget),drop=Number(study.drop??input.drop??.02)
  if(!inStudyYear(year)||!inStudyYear(base)||base>=year||!Number.isInteger(budget)||budget<1||budget>20||
     ![0,.01,.02,.03,.04,.05].includes(drop))
    return answer('无法核实名单。请选择 '+windowLabel+' 年内的基期、研究年、降幅和 1–20 个名额。')
  if(plan==='low'&&year<studyWindow.from+5)return answer('五年新低需要此前五个完整日历年均有记录，最早可检验 '+(studyWindow.from+5)+' 年。')
  const ledger=study.source==='ledger'||study.climateSource==='ledger'
  const q=new URLSearchParams({scope:typeof input.scope==='string'?input.scope:'basin'})
  for(const key of ['bbox','stationIds','region'])if(typeof input[key]==='string'&&input[key])q.set(key,input[key])
  const {data,climate,scope}=await tools.readAnnual(q,ledger)
  if(study.revision!=null&&study.revision!==climate.revision)return answer('选站时采用的气候修订已经变化。请解锁并刷新原清单，避免混用不同版本。')
  const selected=shortlist(screenStations(data,climate,{year,base,budget,drop}),plan as Plan)
  const visits=selected.slice(0,budget)
  for(const [k,v] of Object.entries({study:'field',plan,year,compareYear:base,drop,budget}))q.set(k,String(v))
  if(ledger)q.set('climateSource','ledger')
  const rows=visits.map(c=>c.station.name+(plan==='low'?'（低于此前五年最低值 '+relative(c.gap!)+'）':'（NDVI 下降 '+relative(c.ndvi!)+'）'))
  return answer(scope+' · '+year+' 年“'+plans[plan as Plan]+'”，'+budget+' 个名额，'+selected.length+' 个候选站。'+
    (rows.length?'外业名单为 '+rows.join('、')+'。':'无合格站点，不补名额。'),[
    {label:'查看原外业清单',detail:base+' → '+year+' · '+plans[plan as Plan]+' · '+data.stations.length+' 个站点 · '+
      (ledger?'气候台账':'年度档案修订 '+climate.revision)+' · MOD13Q1 年均 NDVI',url:studyURL(q)},
    ...visits.map((row,i)=>({label:row.station.name,detail:rows[i]+' · 当年 NDVI '+row.now.ndvi?.toFixed(4)+
      (plan==='low'?' · 前五年最低 '+row.floor?.toFixed(4):' · 降水变化 '+row.rain?.toFixed(1)+' mm'),
      url:studyURL(new URLSearchParams({...Object.fromEntries(q),study:'site',station:row.station.id}))})),
  ],{tool:'annual-selection',year,base,plan,budget,drop,revision:climate.revision,stationIds:visits.map(r=>r.station.id)})
}
async function periodAnswer(prompt:string,input:Record<string,unknown>,read:()=>Promise<EcologyHistory>){
  const history=await read()
  const period=record(record(input.view).period)
  const mentioned=history.stations.filter(s=>prompt.includes(s.name))
  if(mentioned.length>1)return answer('全期评估一次比较一个站点、一个分区或全部站点。请选择一个范围。')
  const id=mentioned[0]?.id??String(input.stationId??'')
  const scope:PeriodScope=/全站|全部站点|全流域/.test(prompt)?'all':/所在分区/.test(prompt)?'zone':
    /本站|当前站/.test(prompt)||mentioned.length?'station':period.scope==='station'||period.scope==='zone'?period.scope:'all'
  if(scope!=='all'&&!history.stations.some(s=>s.id===id))return answer('请先在历年变化地图上选择一个站点。')
  const summary=assessPeriod(history,scope,id)
  const {from,to}=studyWindow
  const fields={ndvi:['NDVI',4,''],precip:['年降水',1,' mm'],temp:['年均气温',2,' ℃'],eei:['EEI',3,' 分']} as const
  const links:Link[]=[],rows:string[]=[]
  for(const key of Object.keys(fields) as Array<keyof typeof fields>){
    const m=summary.metrics.find(v=>v.metric===key)!,[label,digits,unit]=fields[key]
    if(!m.n){rows.push(label+' 没有全期可比站点');continue}
    const show=(v:number)=>(v>0?'+':'')+v.toFixed(digits)+unit
    const q=new URLSearchParams({mode:'recovery',pane:'years',trendMetric:key,trendMode:'pair',trendBase:String(from),
      trendYear:String(to),trendScope:scope})
    if(scope!=='all')q.set('trendStation',id)
    rows.push(label+'（'+m.n+' 站）'+show(m.delta!)+' / '+show(m.stage!)+(m.opposite?'，方向相反':''))
    links.push({label:'核对 '+label+' 双图',url:studyURL(q),detail:summary.name+' · '+m.n+' 站等权 · '+
      m.first!.toFixed(digits)+' → '+m.last!.toFixed(digits)+unit+'，首末三年均值 '+m.early!.toFixed(digits)+' → '+m.late!.toFixed(digits)+unit})
  }
  links.push({label:'年度评估依据',detail:summary.method+' · 修订 '+summary.revision+' · 年度评估 SHA-256 见全期评估 CSV，'+
    '首年 '+summary.years[0].sha256+'，末年 '+summary.years.at(-1)!.sha256})
  return answer(windowLabel+' 年，'+summary.name+'共 '+summary.stations.length+' 站，分布在 '+summary.basins+' / '+summary.basinCount+
    ' 个子流域。按每项全期有值的站点等权计算，以下分别是首尾年差 / 末三年与首三年均值差。\n'+rows.join('\n')+
    '\nNDVI 代表缓冲区绿度。EEI 的背景固定，年际差由降水驱动。差值不能直接代表流域面积变化、长期趋势或因果关系。',
    links,{tool:'period-assessment',scope,revision:summary.revision,years:summary.years})
}
function acrossEvents(prompt:string,catalog:Catalog,selection:unknown){
  const set=eventSets.find(k=>k===selection)??'all'
  const s=eventSummary(catalog.primary,set)
  const url=studyURL(new URLSearchParams({mode:'recovery',pane:'events',eventSet:set}))
  const links:Link[]=[{label:'跨区回升对照 · '+eventSetNames[set],detail:'P20 连续两月 · NDVI 主试验 · '+s.rows.length+' 个时段组合',url}]
  if(/\d{4}|海拔|坡向|黏粒|土壤|EVI|P15|P25/.test(prompt)||catalog.areas.some(a=>prompt.includes(a.name.slice(0,-2))))
    return answer('跨区表按主试验的完整时段汇总。要按特定样区、年份或分组核查，请先在表内打开相应时段的林格证据。',links)
  const status=/缺测|缺失/.test(prompt)?'unknown':/完整随访未达/.test(prompt)?'censored':'confirmed'
  const matches=s.rows.filter(r=>r.statuses[status])
  for(const r of matches){
    const q=new URLSearchParams({mode:'recovery',runId:r.runId,layer:'progress',grid_status:status,frame:String(r.lastFrame),eventSet:set})
    links.push({label:r.name+' '+r.start+' 至 '+r.end,detail:statusNames[status]+' '+r.statuses[status]+' 格，持续下降 '+r.declined+' 格。运行 '+r.runId,url:studyURL(q)})
  }
  return answer(eventSetNames[set]+'，共 '+s.areas+' 个样区、'+s.rows.length+' 个组合。纳入 '+s.included+' 格次，可判 '+s.judged+
    '，持续下降 '+s.declined+'，首次达线 '+s.confirmed+'，随访缺测未定 '+s.unknown+'。其中 '+matches.length+' 个组合有“'+statusNames[status]+
    '”记录。同一林格可跨时段重复出现，缺测和再旱会影响判定，暂不排列恢复速度。',links,
    {tool:'primary-events',eventSet:set,unit:'格次',algorithm:catalog.algorithm,...s})
}
function recoveryEvent(prompt:string,catalog:Catalog,area?:string){
  const years=prompt.match(/(?:19|20)\d{2}/g)??[]
  if(!years.length)return
  const months=Array.from(prompt.matchAll(/\d{4}\s*[-/]\s*(\d{1,2})(?!\d)|(?<!\d)(\d{1,2})\s*月/gu),m=>(m[1]??m[2]).padStart(2,'0'))
  const start=years[0]+(months[0]?'-'+months[0]:'')
  const end=months[1]?(years[1]??years[0])+'-'+months[1]:years[1]
  const matches=catalog.primary.filter(row=>(!area||row.area===area)&&row.start.startsWith(start)&&(!end||row.end.startsWith(end)))
  if(matches.length===1)return {runId:matches[0].runId}
  const links=matches.map(r=>({label:r.name+' '+r.start+' 至 '+r.end,detail:'NDVI 主试验 · 运行 '+r.runId,
    url:studyURL(new URLSearchParams({mode:'recovery',runId:r.runId,pane:'report'}))}))
  return {reply:answer(matches.length?'找到 '+matches.length+' 个时段，请按样区和起止月份选择事件。':'主试验中没有对应的偏干时段，请核对样区和起止月份。',links)}
}

function relapsedCells(info:{spec:{tolerance:number};frames:{phase:string;step:number|null}[]},cells:{id:string;status:string;confirm:number|null;delta:(number|null)[]}[]){
  return cells.flatMap(cell=>{
    if(cell.status!=='confirmed'||cell.confirm===null)return []
    const hit=info.frames.findIndex((frame,i)=>frame.phase==='after'&&frame.step!==null&&frame.step>cell.confirm!&&cell.delta[i]!==null&&cell.delta[i]!<-info.spec.tolerance)
    return hit<0?[]:[{id:cell.id,confirm:cell.confirm,relapseStep:info.frames[hit].step!,relapseDelta:cell.delta[hit]!}]
  })
}
async function loadDefaultRun(tools:StudyTools,requested:string,prompt:string){
  const catalog=await tools.recovery?.().then(r=>r.catalog()).catch(error=>{
    if(error.name==='AbortError'||error.name==='SyntaxError')throw error
    return undefined
  })
  if(!catalog?.primary?.length)return
  const areaMatch=catalog.areas.find(a=>prompt.includes(a.name)||prompt.includes(a.name.replace(/南侧|周边|样区/g,'')))
  const preferredShigu=catalog.primary.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')
  const areaRuns=areaMatch?catalog.primary.filter(p=>p.area===areaMatch.area):[]
  const areaPick=areaMatch?.area==='shigu'&&preferredShigu?preferredShigu:areaRuns.at(-1)
  const runId=requested&&catalog.primary.some(p=>p.runId===requested)?requested
    :(areaPick?.runId??preferredShigu?.runId??catalog.primary[0].runId)
  const reader=await tools.recovery!()
  const [info,cells]=await Promise.all([reader.info(runId),reader.cells(runId)])
  return {catalog,runId,info,cells}
}
export async function studyAnswer(prompt:string,input:Record<string,unknown>,tools:StudyTools){
  const study=record(input.study)
  const years=prompt.match(/(?:19|20)\d{2}/g)??[]
  const full=years.length===2&&Number(years[0])===studyWindow.from&&Number(years[1])===studyWindow.to
  if(tools.readHistory&&(full||!years.length&&/全期|整个研究期|近十年|这十年|十年来|十年间|历年/.test(prompt)||/这十年|近十年|十年来|十年间|2015.*2025/.test(prompt))&&
    /生态环境|生态变化|全期评估|生态状况|植被|绿度|NDVI|降水|降雨|气温|温度|生态|变好|变差|变化|趋势|怎么样/iu.test(prompt)&&!/干旱|林格|外业名单|恢复力|预测|RSEI/iu.test(prompt))
    return periodAnswer(prompt,input,tools.readHistory)
  if(/(?:生态恢复力|生态韧性|恢复力代理|韧性代理|resilience)/iu.test(prompt)&&/降水|降雨|雨量|变化|为什么|怎么算|公式|计算/u.test(prompt)){
    return answer('EEI v1 的生态韧性采用固定覆盖比例。公式为 clip(0.30 + 0.55f + 0.20g − 0.15b, 0.08, 1)，f、g、b 分别为林地、草地灌丛和建成区比例。降水未进入该项，所以覆盖比例相同时该项保持不变。评估干旱后的实际绿度回升，需查林格持续下降与后续连续两期达到回升线的记录。',[
      {label:'固定背景与 EEI 公式',detail:'stationEcology · jinsha-legacy-ecology-v1 · 各覆盖值为 0 至 1 的比例',url:'?scene=ecology&year='+studyWindow.to+'&scope=basin'},
      {label:'查看事件恢复判据',detail:'逐期绿度偏差与同季参照',url:'?board=study&mode=recovery&pane=report'},
    ],{tool:'resilience-formula'})
  }
  if(/外业名单|外业清单|选站规则|哪些站.*外业|选站名单|五年新低.*(?:哪些|名单|站点|结果)|核查哪些站/u.test(prompt))
    return annual(prompt,study,input,tools)
  const query=record(study.recovery??input.recovery),requested=String(query.runId??input.runId??'')
  const draftBrief=/(?:帮我|请)?(?:写|生成|拟|草拟|起草|整理)一?[段份篇条]?.*(?:简报|汇报|通报)|给领导看的?简报|简报草稿/u.test(prompt)&&!/核查|检查|校验|审稿|答辩|汇报摘要/.test(prompt)
  const worryGrids=/让人担心|令人担心|最担心|还担心|需要担心|重点关注|最值得关注|哪些林格.*(?:担心|未定|回落|风险|问题)|哪几个林格/u.test(prompt)&&!/R\d\dC\d\d/i.test(prompt)
  const droughtOverview=/(?:这次|这场|本次|当年|石鼓)?干旱.*(?:影响|严重|恢复了吗|恢复情况|怎么样)|森林.*干旱.*(?:影响|严重)/u.test(prompt)&&!/恢复更慢|R\d\dC\d\d|坡向|海拔|黏粒|回升线/iu.test(prompt)
  if(tools.recovery&&(draftBrief||worryGrids||droughtOverview)){
    const loaded=await loadDefaultRun(tools,requested,prompt)
    if(loaded){
      const {info,cells,runId}=loaded
      const t=info.totals
      const unknownCells=cells.filter(c=>c.status==='unknown')
      const relapsed=relapsedCells(info,cells)
      const period=info.name+'（'+info.event.start+' 至 '+info.event.end+'）'
      const unknownSummary=unknownCells.map(c=>{
        const miss=info.frames.flatMap((f,i)=>f.step&&f.step<=c.followed&&c.delta[i]===null?[f.step]:[])
        return c.id+(miss.length?'（第 '+miss.join('、')+' 期缺测）':'')
      }).join('、')
      const relapsedSummary=relapsed.map(r=>`${r.id}（第 ${r.confirm} 期首达，第 ${r.relapseStep} 期回落至 ${r.relapseDelta.toFixed(5)}）`).join('、')
      if(draftBrief){
        const draft=`${period}偏干事件监测显示，${t.included} 个事前林地像元格中 ${t.judged} 格纳入可判，其中 ${t.declined} 格事件期内持续降绿；第 ${info.frames.filter(f=>f.step).length} 期随访累计 ${t.confirmed} 格首次达到回升线${relapsed.length?`（其中 ${relapsed.map(r=>r.id).join('、')} 后续曾回落低于回升线，需持续跟踪）`:''}，${t.statuses.unknown} 格因随访缺测暂未定，不能直接判为未恢复。`
        return {...answer(`已依据 ${period} 实测统计生成简报草稿（可直接点击下方按钮送去“简报核查”核对是否有说过头表述）：\n${draft}`,[
          {label:period+' · 原始核查汇总',detail:`纳入 ${t.included} · 可判 ${t.judged} · 持续下降 ${t.declined} · 首次达线 ${t.confirmed} · 缺测未定 ${t.statuses.unknown}`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'report'}))},
        ],{tool:'draft-brief',runId,totals:t}),action:{type:'sendToReview',draft}}
      }
      if(worryGrids){
        const parts=[`以 ${period} 主试验为例，${t.declined} 个持续降绿林格中最需要重点跟踪的共 ${unknownCells.length+relapsed.length} 格（${unknownCells.length} 格未定 + ${relapsed.length} 格首达后回落）：`]
        if(unknownCells.length)parts.push(`1. 随访缺测未定 ${unknownCells.length} 格：${unknownSummary}。缺测是因为光学像元受云雨或气溶胶屏蔽，不等于未恢复，也不能推断已恢复。`)
        if(relapsed.length)parts.push(`2. 首达后回落 ${relapsed.length} 格：${relapsedSummary}。这说明“首次达线”不等于长期稳态完全恢复。`)
        return answer(parts.join('\n'),[
          {label:period+' · 重点随访林格',detail:`未定 ${unknownCells.length} 格 + 回落 ${relapsed.length} 格 · 共 ${unknownCells.length+relapsed.length} 格`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'meeting',grid_status:'drop'}))},
        ],{tool:'worry-grids',runId,unknown:unknownCells.map(c=>c.id),relapsed})
      }
      if(droughtOverview){
        const summary=`以 ${period} 主试验为例：${t.included} 个事前稳定林地小格中有 ${t.judged} 格具备完整对照、纳入可判，其中 ${t.declined} 格事件期内出现连续两期降绿；第 8 期随访结果显示，${t.confirmed} 格曾经首次达到回升线${relapsed.length?`（但其中 ${relapsed.map(r=>r.id).join('、')} 其后曾回落低于回升线，总计 ${relapsed.length} 格反复）`:''}，另外 ${t.statuses.unknown} 格（${unknownCells.map(c=>c.id).join('、')}）因随访关键期影像缺失而“未定”。\n边界提示：该结论只反映所选样区、MOD13Q1 像元格与当前偏干窗口的变化，不代表全流域所有森林或因果归因。`
        return answer(summary,[
          {label:period+' · 事件与恢复统计',detail:`纳入 ${t.included} · 可判 ${t.judged} · 持续下降 ${t.declined} · 首次达线 ${t.confirmed}（回落 ${relapsed.length}）· 未定 ${t.statuses.unknown}`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'report'}))},
        ],{tool:'drought-overview',runId,totals:t,relapsed})
      }
    }
  }
  const across=query.eventSet!==undefined||/各样区|跨区|所有样区|全部样区/.test(prompt)
  if(across&&/回升|恢复|偏干|随访|格次|下降/.test(prompt)){
    const catalog=await tools.recovery?.().then(reader=>reader.catalog()).catch(error=>{
      if(error.name==='AbortError'||error.name==='SyntaxError')throw error
      return undefined
    })
    if(!catalog?.primary)return answer('跨区主试验清单尚未载入，请刷新后重试。')
    if(query.eventSet!==undefined&&!eventSets.some(s=>s===query.eventSet))return answer('时段筛选条件无效，请重新选择。')
    return acrossEvents(prompt,catalog,query.eventSet)
  }
  const aspect=/坡向/.test(prompt)&&!/比较|分组|慢|影响|差异|抗旱|恢复|偏北|偏南/.test(prompt)
  let forest=forestIntent(prompt,query,input.history)
  const mentionedGrid=prompt.match(/R\d\dC\d\d/i)?.[0].toUpperCase()
  if(!requested&&(forest||mentionedGrid)){
    const catalog=await tools.recovery?.().then(r=>r.catalog()).catch(()=>undefined)
    const defaultRunId=catalog?.primary?.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')?.runId??'14bd85748b407ac0b91c13b462f01f43'
    const stepMatch=prompt.match(/第\s*(\d+)\s*期/)
    const frameHint=stepMatch?Number(stepMatch[1])+5:undefined
    const cellLabel=mentionedGrid??'R16C11'
    return {
      mode:'local' as const,
      answer:`当前锁定在「全流域汇总」，未载入单格逐期档案，因此暂时无法回答 ${cellLabel} 的逐期结果。切到「石鼓南侧林格证据（约 463 m 森林小格）」即可逐格、逐期回答。`,
      evidence:[{label:'石鼓南侧偏干事件主试验',detail:'2021-11 至 2022-01 · 173 格中 165 格可判，持续降绿 9 格可逐格核对',url:studyURL(new URLSearchParams({mode:'recovery',pane:'meeting',runId:defaultRunId,cell:cellLabel}))}],
      action:{type:'switchScope',switchTarget:{target:'forest',runId:defaultRunId,cell:cellLabel,frame:frameHint,rerunPrompt:prompt}},
      study:{tool:'scope-redirect'}
    }
  }
  if(!forest&&!aspect&&!/(?:干旱|偏干|旱后|林地|林格|海拔|坡向|黏粒|土壤).*(?:慢|快|恢复|回升|抗旱|下降|受抑|确认|可判|分组)|恢复.*(?:慢|快|林格|回升期)|偏干事件|确认回升|当前.*林格|哪个.*抗旱|(?:高海拔|低海拔|偏北|偏南|R\d\dC\d\d).*(?:林格|坡|绿度|恢复|偏差|确认|样本)|(?:比较|对比).*(?:A.*B|固定组)/iu.test(prompt))return
  const noAspect='站点台账没有坡向字段，坡度也无法换算成坡向。'
  if(!tools.recovery)return answer((aspect?noAspect:'')+'未连接林格研究快照，无法核对事件和有效样本。')
  try{
    const reader=await tools.recovery(),catalog=await reader.catalog()
    const excluded=catalog.excluded?.find(a=>prompt.includes(a.name.slice(0,-2)))
    if(excluded)return answer(excluded.name+'，'+excluded.classified+' 格中有 '+excluded.forest+' 个森林格，无法判定恢复。'+excluded.reason)
    const named=catalog.areas.filter(a=>prompt.includes(a.name.slice(0,-2)))
    const unsupported=tools.stations?.find(s=>prompt.includes(s.name)&&!named.some(a=>a.name.startsWith(s.name)))
    if(unsupported)return answer((aspect?noAspect:'')+unsupported.name+'没有对应的林格试验样区。可核对'+catalog.areas.map(a=>a.name).join('、')+'。')
    if(named.length>1)return answer('请先选一个样区核对事件。跨区比较可查询“各样区确认回升多少格次”。')
    const mentioned=named[0]
    const event=!requested?recoveryEvent(prompt,catalog,mentioned?.area):undefined
    if(event?.reply)return event.reply
    const id=requested||event?.runId||mentioned?.defaultRun||catalog.areas[0]?.defaultRun
    if(!id||!/^[a-f0-9]{32}$/.test(id))return answer('需要选择有效的林格试验。')
    const info=await reader.info(id)
    if(info.runId!==id||info.algorithm!==catalog.algorithm||!catalog.areas.some(a=>a.area===info.spec.area&&a.version===info.spec.version))
      return answer('运行号与当前数据版本不一致，请重新选择研究事件。')
    if(forest)forest=forestIntent(prompt,query,input.history,info.spec.version)
    if(mentioned&&mentioned.area!==info.spec.area)return answer('当前试验位于'+info.name+'，请先切换到'+mentioned.name+'核对。')
    if(requested&&years.length&&!forest?.date){
      const match=recoveryEvent(prompt,catalog,info.spec.area)
      if(match?.reply)return match.reply
      if(match?.runId&&match.runId!==id)return answer('提问的时段与当前试验不一致，请先切换时段，锁定时先解锁。')
    }
    const q=new URLSearchParams(typeof query.where==='string'?query.where:'')
    const f=parseFilter(q)
    const cells=await reader.cells(id)
    if(cells.length!==info.totals.included)return answer('林格清单与试验版本不一致，请重新载入。')
    if(query.selection&&id+'?'+filterQuery(f)!==query.selection)return answer('当前筛选指纹不一致，请重新载入后提问。')
    if(forest)return await forestAnswer(forest,query,reader,{info,cells},f)
    const low=/低海拔/.test(prompt),high=/高海拔/.test(prompt)
    const namedFaces=faces.filter(face=>prompt.includes(face))
    const altitude=low===high?undefined:low?'low':'high'
    const face=namedFaces.length===1?namedFaces[0]:undefined
    const lowClay=/低黏粒|低粘粒/.test(prompt),highClay=/高黏粒|高粘粒/.test(prompt)
    const soil=lowClay===highClay?undefined:lowClay?'clayLow':'clayHigh'
    if((altitude&&f.altitude&&f.altitude!==altitude)||(face&&f.face&&f.face!==face)||(soil&&f.soil&&f.soil!==soil))
      return answer('提问中的分层与当前筛选不一致。请核对海拔、坡向或黏粒条件，锁定时先解锁。')
    if(altitude)f.altitude=altitude
    if(face)f.face=face
    if(soil)f.soil=soil
    const s=subset({info,cells},f)
    const params=new URLSearchParams({mode:'recovery',runId:id})
    for(const [k,v] of filterQuery(f))params.set('grid_'+k,v)
    const frame=Number(query.frame)
    if(Number.isInteger(frame)&&info.frames[frame])params.set('frame',String(frame))
    const explicit=prompt.match(/R\d\dC\d\d/i)?.[0].toUpperCase()
    const cell=s.cells.find(c=>c.id===(explicit??query.cell))
    if(explicit&&!cell)return answer(explicit+' 不在本次筛选范围内，请先在空间证据中核对样区与筛选。')
    if(cell)params.set('cell',cell.id)
    for(const key of ['groupA','groupB'] as const)
      if(typeof query[key]==='string')params.set(key,filterQuery(parseFilter(new URLSearchParams(query[key]))).toString())
    const url=(page:string)=>studyURL(new URLSearchParams({...Object.fromEntries(params),pane:page}))
    const meta={tool:'recovery',runId:id,selection:s.selection,totals:s.totals,unit:'林格',spec:info.spec}
    if(aspect){
      const detail=cell?cell.id+' 的格网北顺时针方向为 '+(cell.aspect===null?'未知':cell.aspect.toFixed(1)+'°')+
        '，归为'+cell.face+'，方向一致度 '+(cell.dirR?.toFixed(3)??'未知')+'。':'可在空间证据中选择林格核对方向与一致度。'
      return answer((explicit?'':noAspect)+info.name+'按 35 m 高程计算格聚合到约 '+Math.round(info.provenance.grid[4])+' m 原生分类格。'+detail+
        (cell?'该值仅适用于这个林格。':''),[{label:'林格地形证据',detail:detail+' · Horn 梯度 · EPSG:'+info.provenance.site.utm,url:url('map')}],meta)
    }
    const t=s.totals,e=info.event
    const lowSouth=selectCells(cells,{altitude:'low',face:'偏南',boundary:f.boundary})
    const label=[f.altitude?(f.altitude==='low'?'< ':'≥ ')+(f.boundary??2500)+' m':'',f.face,
      f.soil?(f.soil==='unknown'?'未匹配土点':f.soil==='clayLow'?'黏粒 < 25%':'黏粒 ≥ 25%'):''].filter(Boolean).join('、')
    const period=info.name+' '+e.start+' 至 '+e.end
    const different=s.cells.length!==cells.length
    let text=period+'，'+e.exposures.length+' 个雨量格符合研究期内相对偏干判据。'+info.counts.candidates+' 个事前候选林格中，'+
      (label?label+' 范围':different?'当前筛选':'本次')+'纳入 '+t.included+' 格，可判 '+t.judged+' 格，持续下降 '+t.declined+' 格，确认回升 '+t.confirmed+' 格。'
    if(t.declined)text+='随访缺测未定 '+t.statuses.unknown+' 格。第 8 期累计确认 '+t.confirmed+' / '+t.declined+' 格，缺口全部达标的上限为 '+t.curve[2].possible+' 格。'
    if(!lowSouth.length&&(!f.face||f.face==='偏南')&&f.altitude!=='high')text+='海拔低于 '+(f.boundary??2500)+' m 的偏南坡无样本。'
    text+=limitations(t).join('')
    const evidence:Link[]=[
      {label:'事件与触发线',detail:period+' · '+info.spec.rain+' · CHIRPS v2 · '+e.exposures.length+' 雨格',url:url('events')},
      {label:'林格分组与缺测',detail:t.included+' 格 · '+t.rain+' 雨格 · '+t.soils+' 土点 · '+info.spec.index+' · '+id,url:url('groups')},
      {label:'筛选与判据',detail:s.selection,url:url('report')},
    ]
    if(cell){
      const point=info.frames[frame]
      const reading=point?' · '+point.start+' 偏差 '+(cell.delta[frame]?.toFixed(4)??'缺测'):''
      if(explicit||/当前格|选中格|这个林格/.test(prompt))text+=cell.id+' 为'+cell.face+'坡向组，'+statusNames[cell.status]+reading+'。'
      evidence.push({label:cell.id+' · 逐格核对',detail:statusNames[cell.status]+reading,url:url('map')})
    }
    function group(label:string,filter:Filter){
      const rows=selectCells(cells,filter),t=summarize(rows),q=new URLSearchParams(params)
      for(const k of [...q.keys()])if(k.startsWith('grid_')||k==='cell')q.delete(k)
      for(const [k,v] of filterQuery(filter))q.set('grid_'+k,v)
      if(rows[0])q.set('cell',rows[0].id)
      const impact=t.judged<5?'': '，事件偏差中位数 '+t.impact!.toFixed(4)
      const detail=t.included?'纳入 '+t.included+'，可判 '+t.judged+'，持续下降 '+t.declined+'，确认 '+t.confirmed+
        ' 格，'+t.rain+' 个雨格，'+t.soils+' 个土点'+impact:'0 个样本，无法估计'
      evidence.push({label,detail,url:studyURL(q)})
      return {rows,detail}
    }
    if(/A.*B|固定组/i.test(prompt)){
      if(!params.has('groupA')||!params.has('groupB'))text+='请先固定 A、B 两组。'
      else{
        const a=group('A 组',parseFilter(new URLSearchParams(params.get('groupA')!)))
        const b=group('B 组',parseFilter(new URLSearchParams(params.get('groupB')!)))
        const support=compareSupport(a.rows,b.rows)
        text+='另看固定组。A 组'+a.detail+'。B 组'+b.detail+'。两组重叠 '+support.overlap+' 格。'+support.notes.map(n=>n+'。').join('')
      }
    }else if(/分组|海拔|坡向|黏粒|粘粒|土壤|偏南|偏北/.test(prompt)){
      const results:string[]=[]
      const line=(label:string,partial:Filter)=>{
        const {detail}=group(label,{...f,...partial})
        results.push(label+' · '+detail)
      }
      if(!f.altitude&&/海拔|分组/.test(prompt)){
        line('低于 '+(f.boundary??2500)+' m',{altitude:'low'})
        line('至少 '+(f.boundary??2500)+' m',{altitude:'high'})
      }
      if(!f.face&&/坡向|偏北|偏南/.test(prompt))for(const face of namedFaces.length?namedFaces:faces)
        line(face==='东西'?'偏东或偏西':face,{face})
      if(!f.soil&&/黏粒|粘粒|土壤/.test(prompt)){
        line('表土黏粒 < 25%',{soil:'clayLow'})
        line('表土黏粒 ≥ 25%',{soil:'clayHigh'})
        if(t.missingSoils)line('未匹配土点',{soil:'unknown'})
      }
      if(results.length)text+='\n分层逐项统计，同一林格可能出现在不同维度中。\n'+results.join('。\n')+'。'
    }
    return answer(text,evidence,meta)
  }catch(e){
    if((e as Error).name==='AbortError')throw e
    if((e as {code?:string}).code==='RECOVERY_VERSION'||(e as {status?:number}).status===409)
      return answer('原始证据与试验结果的版本不一致，已停止判定。请重新载入当前事件。')
    if((e as Error).name==='SyntaxError')return answer('研究资料解析失败，已停止引用。请重新载入原始资料。')
    return answer('未能核对选中的事件、版本或林格资料。请在研究台重新载入试验，暂不比较恢复时间。')
  }
}
