import {studyWindow,windowLabel} from './study-window.ts'
// Shared with the offline browser. Only coded intents can select a read-only calculation.
const labels={ndvi:'NDVI',eei:'EEI',precip:'降水',temp:'气温',risk:'风险敏感性',none:''}
const intents=['read','drop','rise','change','max','min','review','explain','handoff','design','other'] as const
type Metric=Exclude<keyof typeof labels,'none'>|'et'|'evi'|'ei'|'forest'|'carbon'|'water'|'habitat'|'biodiversity'|'soil'|'climate'|'fvc'|'resilience'|'esv'|'disturbance'|'slide'|'deg'|'lsi'|'abi'|'wri'
type Intent=typeof intents[number]
export type ModelProposal={intent:Intent;metric:keyof typeof labels;suggestion?:string}

export function parseProposal(value:unknown):ModelProposal|undefined{
  if(!value||typeof value!=='object')return
  const {intent,metric,suggestion}=value as ModelProposal
  if(!intents.includes(intent)||typeof metric!=='string'||!Object.hasOwn(labels,metric))return
  // A model can suggest a method. Numerical statements, links and actions are never used.
  const safe=typeof suggestion==='string'&&/^(?:建议|可|先|请|将|从|用|检查|核对|对比|比较)/u.test(suggestion)
    &&suggestion.length<=100&&!/[\d<>{}\r\n#:/]|密钥|密码|http|已执行|下载|删除|提交|已证实|证明|导致|修改|运行|写入|上传|发送|导入/iu.test(suggestion)
  return {intent,metric,...(safe?{suggestion}:{})}
}

type Station={id:string;name:string}
type Input=Record<string,unknown>
// IDs, elevations, rainfall totals and hashes are not study years.
export function yearList(s:string){
  const dates=s.replace(/(?:超过|达到|[高低大少小多]于|至少|至多|[≤≥><]=?)\s*\d{4}(?!\d|\s*年)/gu,' ')
  return Array.from(dates.matchAll(/(?<![\d.])(?:19|20)\d{2}(?!\d|\.\d|\s*(?:毫米|mm|m\b|米|格|个站|公顷|平方公里))/giu),m=>Number(m[0]))
}
export const basinNumber=(s:string)=>/子流域\s*(?:编号|ID)?\s*[:：]?\s*(\d{6,16})(?!\d)/iu.exec(s)?.[1]
const metricPatterns:[Metric,RegExp][]=[
  ['ndvi',/ndvi|绿度|变绿|长势|植被指数|植被变|变黄|褪绿|返青|变秃|掉绿/iu],
  ['evi',/EVI|增强植被指数/iu],['eei',/eei|生态(?:环境)?综合(?:指数|分|得分)|生态评分/iu],
  ['ei',/(?<![a-z])ei(?![a-z])|生态状况指数/iu],
  ['precip',/降水|雨量|降雨|雨水|雨下|下(?:了)?(?:多少|几毫米|多大|几场)?雨|雨多|雨少|雨大/u],['temp',/气温|温度|冷暖|变暖|变冷|最冷|最热/u],
  ['et',/蒸散|(?<![a-z])ET(?![a-z\d₀])/iu],['risk',/风险|(?<!滑坡)敏感性/u],['forest',/林地占比|森林覆盖率?|森林面积占比/u],
  ['carbon',/碳密度|碳储|碳量/u],['water',/水源涵养/u],['habitat',/生境质量/u],['biodiversity',/生物多样性/u],
  ['soil',/土壤保持/u],['climate',/气候调节/u],['fvc',/植被覆盖|fvc/iu],['resilience',/生态韧性|生态恢复力/u],
  ['esv',/生态服务价值|esv/iu],['disturbance',/人类干扰/u],['slide',/滑坡敏感性/u],['deg',/退化压力/u],
  ['lsi',/土地胁迫|lsi/iu],['abi',/生物丰度|abi/iu],['wri',/水网密度|wri/iu],
]
export const readMetrics=(s:string)=>metricPatterns.filter(([,test])=>test.test(s.replaceAll('增强植被指数','EVI'))).map(([id])=>id)
const knownMetrics=new Set(metricPatterns.map(([id])=>id))
const numbers:Record<string,number>={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10}
export function monthList(s:string){
  return Array.from(s.matchAll(/\d{4}\s*[-/]\s*(\d{1,2})(?!\d)|(?<!\d)(\d{1,2}|十一|十二|[一二三四五六七八九十])\s*月/gu),m=>{
    const token=m[1]??m[2]
    return token==='十一'?11:token==='十二'?12:numbers[token]??Number(token)
  })
}
const rankLabels={drop:'降幅',rise:'增幅',change:'变化幅度',min:'最低值',max:'最高值'}
type Ranking=keyof typeof rankLabels
export type Inquiry={
  input:Input;ranking?:Ranking;limit:number;review:boolean;explain:boolean;follow:boolean
  ask?:string;names?:Station[];metrics?:Metric[];individual?:boolean;scenario?:string
  riskBand?:string;threshold?:{op:string;value:number;unit:string}
}

function rankingOf(s:string):Ranking|undefined{
  if(!/哪|最|排序|排名|排行|前\s*[一二两三四五六七八九十\d]|列出|各站|逐站|所有站|每站|每个站|top\s*\d/iu.test(s))return
  if(/下降|降幅|下滑|减少|变少|变差|降低|跌|减幅|变黄|掉绿|褪绿|退步|变秃/.test(s))return 'drop'
  if(/上升|增长|增加|增幅|涨|变多|变好|变绿|提升|提高|升高|返青/.test(s))return 'rise'
  if(/变化|变动|改变|波动|差值|幅度/.test(s))return 'change'
  if(/最低|最少|最小|最冷|最差/.test(s))return 'min'
  if(/最高|最多|最大|最热|最好|排名|排行|排序|前\s*[一二两三四五六七八九十\d]|top/i.test(s))return 'max'
}

export const operationPattern=/打开|进入|切换|显示|隐藏|关闭|导入|添加|运行|提交|刷新|更新|修正|更正|改为|设为|校正|编辑|补录|调整|定位|坐标|卫星影像|Sentinel|后台|接口|部署|数据库|训练|源代码|RSEI|土壤(?!保持)|水位|树冠高度/iu
export const handoffPattern=/证据包|给导师|给同事|交付|导出.*(?:报告|证据|成果)|(?:成果|证据|报告).*导出/u
export const designPattern=/研究设计|研究方案|怎么研究|如何研究|研究思路|研究步骤|怎么开始|你能做什么|怎么用|干什么|干嘛|有什么用|用来干|是做什么|能干什么|介绍一下|产品介绍|主要功能|帮我介绍|怎么用这个|为谁|给谁用|适合谁|服务对象|面向谁|项目定位|目标用户|项目介绍|项目用途|^你好[呀吗！!？?。]*$/u
export const privatePattern=/api[\s_-]*key|密钥|token|password|密码|bearer|[a-z\d]{24,}\.[\w-]{8,}|sk-[a-z\d_-]{14,}/iu
export const localOnly=/(?:不要|禁止|别|不许|不准|无需|不得|不想|不|仅|只).{0,8}(?:上传|外发|联网|上云|发送|智谱|云端|云模型|本地|本机|离线|私密)|离线回答|本地回答|保密|https?:\/\/|[a-z]:[\\/]|[\w.-]+@[\w.-]+/iu
export const askingAboutOperation=/不要|不想|禁止|不用|不许|不得|不可|不准|勿|别|无需|暂缓|取消|避免|假如|假设|如果|问一下|先不|暂不|只想|只是|如何|怎么|原理|为什么|流程|支持|能否|是否|告诉我|需要|哪些|什么|说明|吗|[？?]/u
export function remoteCommand(s:string){
  return !askingAboutOperation.test(s)&&/^(?:请|帮我|请帮我|现在|立即|直接|开始|重新|请立即|用\s*AI\s*Earth\s*){0,4}(?:更新|计算|检索|获取|运行|执行|提交|处理|下载)(?:[^，,。；;\n]{0,90})(?:Sentinel|卫星影像|近期植被|最新植被|植被影像)/iu.test(s)
}

function statedScenario(s:string){
  if(/(?:升温|升高|上升|增加|提高|增温|\+)\s*(?:两|二|2)\s*(?:摄氏度|度|℃|°\s*C)|气温上升情景/iu.test(s))return 'warming'
  if(/降水减少情景|减雨情景|(?:雨量|降水|降雨).{0,6}(?:降低|减少|下降|减去|减|少)\s*(?:20\s*[%％]|两成)/u.test(s))return 'drought'
  if(/降水增加情景|增雨情景|(?:雨量|降水|降雨).{0,6}(?:升高|增加|上升|增|多)\s*(?:20\s*[%％]|两成)/u.test(s))return 'wet'
  if(/植被恢复情景|恢复造林情景/u.test(s))return 'restoration'
  if(/森林退化情景/u.test(s))return 'degradation'
}

// Prior turns may provide validated read conditions. Never replay an earlier instruction or model text.
export function prepareInquiry(input:Input,stations:Station[],mentioned:Station[],proposal?:ModelProposal):Inquiry{
  const s=String(input.prompt)
  const base={input,limit:0,review:false,explain:false,follow:false}
  const ask=(question:string)=>({...base,ask:question})
  if(operationPattern.test(s)||/原理|公式|是什么|怎么算|如何实现|(?:EEI|NDVI).*含义/iu.test(s))return base
  const prior=Array.isArray(input.history)?input.history.at(-1):undefined
  const follow=!!prior&&/^(?:那|再看|还有|改看|换成|只看|继续|它|该站|这个站|这几|这些|刚才|上面|上述|这三|同一批|这两|这俩)|呢[？?]?$|^(?:为什么|原因|依据)[？?]?$/u.test(s)
    &&!/当前范围|当前区域|全流域|所有站点/.test(s)
  const previous=follow&&typeof prior?.prompt==='string'?prior.prompt.slice(0,700):''
  const priorAction=follow&&prior?.action?.type==='showAssessment'?prior.action:undefined
  const priorMetrics=follow&&Array.isArray(prior?.metrics)?prior.metrics.filter((m:unknown)=>typeof m==='string'&&knownMetrics.has(m as Metric)).slice(0,6) as Metric[]:[]
  const yearNumbers=yearList(s)
  if(yearNumbers.length>2)return base
  const explicit=readMetrics(s)
  const riskBand=/(?:哪些|多少|属于|有没有|是否|列出|几个).*(高|中|低)(?:等)?风险|(高|中|低)风险站/u.exec(s)?.slice(1).find(Boolean)
  const individual=/各站|逐站|所有站|全部站|每站|每个站|哪些站|分别列|列出.*站点|都是多少|逐个站/u.test(s)||!!riskBand
  const scenario=statedScenario(s)
  if(!scenario&&/(?:雨量|降水|降雨).{0,6}(?:降低|减少|下降|升高|增加|上升|减|增|多|少)\s*(?:\d+(?:\.\d+)?\s*[%％]|[一二三四五六七八九十两]成)/u.test(s))
    return ask('现有增雨和减雨情景固定为年降水增加或减少 20%，未按其他幅度试算。')
  const thresholdMatch=/(不超过|达到|不少于|不低于|小于|大于|高于|低于|超过|多于|少于|至少|至多|大于等于|小于等于|>=|<=|≥|≤|>|<)\s*(-?\d+(?:\.\d+)?)\s*(mm|毫米|℃|°C|度|分|%|％)?(?!\d|年)/iu.exec(s)
  const threshold=thresholdMatch?{op:thresholdMatch[1],value:Number(thresholdMatch[2]),unit:thresholdMatch[3]??''}:undefined
  const review=/哪些.*(?:核查|复核|异常|有问题)|核查.*(?:输入|站点|质量)|输入.*(?:问题|核查|复核|异常)|复核清单|需(?:要)?复核|质量问题|待核查/u.test(s)||(!explicit.length&&proposal?.intent==='review')
  const explain=/(?:为什么|怎么会|原因|因果|因为|造成|导致|归因|说明|证明|真的).*(?:退化|变|降|涨|升|恶化|改善|干旱|EEI|NDVI)|(?:降|升|退化|变化|干旱).*(?:原因|有关|导致|造成)|^(?:为什么|原因)[？?]?$/iu.test(s)||(!explicit.length&&proposal?.intent==='explain')
  const ranking=scenario||riskBand||threshold?undefined:rankingOf(s)??(!explicit.length&&proposal&&Object.hasOwn(rankLabels,proposal.intent)?proposal.intent as Ranking:undefined)
  let metrics=explicit
  if(!metrics.length&&follow)metrics=priorMetrics.length?priorMetrics:readMetrics(previous)
  if(!metrics.length&&proposal?.metric&&proposal.metric!=='none')metrics=[proposal.metric]
  if(!metrics.length&&explain)metrics=[/退化|干旱|植被/.test(s)?'ndvi':'eei']
  if(!metrics.length&&ranking&&/生态|综合/.test(s))metrics=['eei']
  if((ranking||explain||metrics.length||review)&&/今年|去年|今天|实时|现在/.test(s)&&!yearNumbers.length)
    return ask('站点年度档案截至 '+studyWindow.to+' 年。请指定档案年份，例如“比较石鼓 2020 和 2025 年的 NDVI”。近期天气可在监测检索中切换到 NOAA 站网。')
  if(ranking&&!metrics.length&&!review)return ask('要按什么指标排序？可以查询 NDVI、EEI、降水或气温。')
  if((ranking||threshold)&&metrics.length>1&&!review)return ask('不同单位不能合在一起排名或判断阈值。请先选一项指标，例如“按 NDVI 降幅列出前三站”。')
  if(!review&&!metrics.length&&!scenario)return base
  const inheritedYears=priorAction?[priorAction.compareYear,priorAction.year].filter((y:unknown)=>Number.isInteger(y)):yearList(previous)
  const years:number[]=yearNumbers.length?yearNumbers:inheritedYears
  if(years.some(y=>y<studyWindow.from||y>studyWindow.to))return ask('上一轮不在研究窗口内，请明确指定 '+windowLabel+' 年的研究年份。')
  const next:Input={...input}
  if(follow&&!monthList(s).length&&!/年度|全年|年降水|年均|年值|年表/.test(s)){
    const previousMonths=monthList(previous)
    if(previousMonths.length===1)next.prompt=s+' '+previousMonths[0]+'月'
  }
  let names=mentioned
  if(follow&&!names.length){
    const ids=Array.isArray(prior.stationIds)?prior.stationIds.slice(0,stations.length):[]
    const shortlist=stations.filter(row=>ids.includes(row.id))
    if(!shortlist.length&&priorAction&&/这些站|这几站|那几站|这批站|同一批/.test(s))
      return ask('上一轮没有可用的站点清单，请重新选择站点。')
    if(shortlist.length){
      names=shortlist.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id))
      next.stationId=undefined
    }else if(priorAction){
      for(const key of ['scope','stationIds','bbox','region','scenario'])if(typeof priorAction[key]==='string')next[key]=priorAction[key]
      const selected=priorAction.scope==='stations'?String(priorAction.stationIds??'').split(','):[priorAction.stationId]
      names=stations.filter(row=>selected.includes(row.id))
      if(priorAction.scope==='stations'&&!names.length)return ask('上一轮没有可用的站点清单，请重新选择站点。')
    }else if(!operationPattern.test(previous))names=stations.filter(row=>previous.includes(row.name))
  }
  if(!names.length&&/[一-龥]{2,}站(?:的|在|今年|\s*\d|\s*[a-z]|\s*$)/i.test(s)&&!/研究站|项目站|各站|所有站|全站|个站|逐站|这些站|哪些站|全部站|本站|该站|当前站|所选站|最高站|最低站|多少站|几个站|每站|前.站|这.站|有效站/.test(s))
    return ask('未能在项目站名录中定位该站，请用监测检索中的站名或站号。')
  if(input.monitorBlock&&!mentioned.length&&!/全流域/.test(s))return ask(input.monitorBlock==='noaa'?'当前是 NOAA 独立站网。请切换到项目研究站，或指定项目站名。':'当前筛选没有匹配的项目站。请调整筛选后再比较。')
  if(!ranking&&!explain&&!review&&!follow&&!proposal&&!individual&&!threshold&&!scenario&&!monthList(s).length&&
    !/绿度|长势|降雨|雨水|变绿|植被指数|变黄|变冷|变暖|(?:对比|比较|比|差|变化|降|增|升|高|低)|[？?]/.test(s)&&years.length!==2&&!names.length&&!yearNumbers.length)return base
  const change=!scenario&&(ranking==='drop'||ranking==='rise'||ranking==='change'||explain||/变化|上升|下降|变好|变差|变绿|退化|改善/u.test(s))
  if(years.length===1&&change&&Number.isInteger(input.compareYear)&&input.compareYear!==years[0])years.unshift(input.compareYear as number)
  if(years.length===1&&change&&!review){
    if(years[0]<=studyWindow.from)return ask('要比较哪两个档案年份？'+studyWindow.from+' 年是窗口起点，没有更早的研究年度。')
    years.unshift(years[0]-1)
  }
  if(!years.length&&change&&!Number.isInteger(input.compareYear)&&!review)
    return ask('想比较哪两个年份？例如“2020 到 2025 年石鼓的 NDVI 变化”。两期差异只能提供线索，不能判定退化或证明干旱是原因。')
  if(years.length===2&&years[0]===years[1])return ask('两个年份相同，请再选一个对照年。')
  if(!names.length&&!/本站|当前站/.test(s)&&(individual||ranking||threshold&&/几个|多少站|多少个站/.test(s)||review||follow||/当前范围|当前区域|所选站|所有站|各站|全流域/.test(s))){
    next.stationId=undefined
    if(/全流域|全部项目站|所有项目站|全站|所有站点/.test(s))next.scope='basin'
  }
  if(years.length===2){
    const reverse=/\d{4}\s*年?\s*(?:相对|相比|比起|比|较)\s*\d{4}/u.test(s)
    next.year=reverse?years[0]:Math.max(...years)
    next.compareYear=reverse?years[1]:Math.min(...years)
  }else if(years.length){next.year=years[0];next.compareYear=undefined}
  if(scenario){
    if(yearNumbers.length>1)return ask('情景敏感性使用同年基准，请指定一个年份。两期对照请另外提问。')
    next.scenario=scenario;next.compareYear=undefined
  }
  const limitText=/(?:前|top\s*|哪|列出|最大(?:的)?|最多(?:的)?|最少(?:的)?)\s*([一二两三四五六七八九十]|\d{1,2})(?!\d)/iu.exec(s)?.[1]
  const limit=limitText?(numbers[limitText]??Number(limitText)):/最大|最多|最少|最高|最低|最明显/.test(s)&&!/各站|逐站|哪些|排名|排行|排序/.test(s)?1:0
  next.history=[]
  return {input:next,ranking,limit,review,explain,follow,names,metrics,individual,scenario,riskBand,threshold}
}

export function meetsThreshold(value:number,threshold:NonNullable<Inquiry['threshold']>){
  const {op,value:target}=threshold
  if(/不超过|至多|小于等于|<=|≤/.test(op))return value<=target
  if(/至少|达到|不少于|不低于|大于等于|>=|≥/.test(op))return value>=target
  if(/小于|低于|少于|</.test(op))return value<target
  return value>target
}

type Result={stationId:string;station:string;label:string;unit:string;current:number|null;earlier:number|null;delta:number|null;count:number;fromYear:number|null;toYear:number|null}
export function rankResults<T extends Result>(results:T[],ranking:Ranking,limit:number){
  const useDelta=ranking!=='max'&&ranking!=='min'
  const paired=results.filter(row=>row.count>0&&Number.isFinite(useDelta?row.delta:row.current))
  const score=(row:Result)=>ranking==='change'?Math.abs(row.delta!):ranking==='drop'?-row.delta!:ranking==='rise'?row.delta!:ranking==='max'?row.current!:-row.current!
  const sorted=paired.filter(row=>ranking==='drop'||ranking==='rise'?score(row)>0:true)
    .sort((a,b)=>score(b)-score(a)||a.stationId.localeCompare(b.stationId))
  const threshold=limit&&sorted[limit-1]?score(sorted[limit-1]):-Infinity
  const listed=sorted.filter(r=>score(r)>=threshold)
  return {paired:paired.length,listed,total:sorted.length,label:rankLabels[ranking],useDelta}
}
