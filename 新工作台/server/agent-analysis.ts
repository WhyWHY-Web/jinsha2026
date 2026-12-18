import {studyWindow,windowLabel} from './study-window.ts'
// Shared with the offline browser. Only coded intents can select a read-only calculation.
const labels={ndvi:'NDVI',eei:'EEI',precip:'降水',temp:'气温',risk:'风险敏感性',none:''}
const intents=['read','drop','rise','change','max','min','review','explain','handoff','design','other'] as const
type Metric=keyof typeof labels
type Intent=typeof intents[number]
export type ModelProposal={intent:Intent;metric:Metric;suggestion?:string}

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
const yearList=(s:string)=>[...new Set((s.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)??[]).map(Number))]
const metricPatterns:[Metric,RegExp][]=[
  ['ndvi',/ndvi|绿度|变绿|长势|植被指数|植被变|变黄/iu],['eei',/eei|生态(?:环境)?综合(?:指数|分|得分)|生态评分/iu],
  ['precip',/降水|雨量|降雨|雨水|雨下/u],['temp',/气温|温度|冷暖|变暖|变冷/u],['risk',/风险|敏感性/u],
]
const readMetrics=(s:string)=>metricPatterns.filter(([,pattern])=>pattern.test(s)).map(([key])=>key)
const numbers:Record<string,number>={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10}
const rankLabels={drop:'降幅',rise:'增幅',change:'变化幅度',min:'最低值',max:'最高值'}
type Ranking=keyof typeof rankLabels
export type Inquiry={input:Input;ranking?:Ranking;limit:number;review:boolean;explain:boolean;follow:boolean;ask?:string;names?:Station[];metrics?:Metric[]}

function rankingOf(s:string):Ranking|undefined{
  if(!/哪|最|排序|排名|排行|前\s*[一二两三四五六七八九十\d]|列出|各站|逐站|所有站|每站|每个站|top\s*\d/iu.test(s))return
  if(/下降|降幅|下滑|减少|变少|变差|降低|跌|减幅|变黄|退步/.test(s))return 'drop'
  if(/上升|增长|增加|增幅|涨|变多|变好|变绿|提升|提高|升高/.test(s))return 'rise'
  if(/变化|变动|改变|波动|差值|幅度/.test(s))return 'change'
  if(/最低|最少|最小|最冷/.test(s))return 'min'
  if(/最高|最多|最大|最热|排名|排行|排序|前\s*[一二两三四五六七八九十\d]|top/i.test(s))return 'max'
}

export const operationPattern=/打开|进入|切换|显示|隐藏|关闭|导入|添加|运行|提交|刷新|更新|修正|更正|改为|设为|校正|编辑|补录|调整|定位|坐标|卫星影像|Sentinel|后台|接口|部署|数据库|训练|源代码|RSEI|土壤|水位|蒸散|树冠高度/iu
export const handoffPattern=/证据包|给导师|给同事|交付|导出.*(?:报告|证据|成果)|(?:成果|证据|报告).*导出/u
export const designPattern=/研究设计|研究方案|怎么研究|如何研究|研究思路|研究步骤|怎么开始|你能做什么|怎么用|^你好[呀吗！!？?。]*$/u
export const privatePattern=/api[\s_-]*key|密钥|token|password|密码|bearer|[a-z\d]{24,}\.[\w-]{8,}/iu

// Prior answers only supply validated parameters. Never replay an earlier instruction or model text.
export function prepareInquiry(input:Input,stations:Station[],mentioned:Station[],proposal?:ModelProposal):Inquiry{
  const s=String(input.prompt)
  const base={input,limit:0,review:false,explain:false,follow:false}
  if(operationPattern.test(s)||/原理|公式|是什么|怎么算|如何实现|(?:EEI|NDVI).*含义/iu.test(s))return base
  const history=Array.isArray(input.history)?input.history.slice(-4).reverse():[]
  const follow=/^(?:那|再看|还有|改看|换成|只看|继续|它|该站|这个站|这几个站|这些站)|呢[？?]?$|^(?:为什么|原因|依据)[？?]?$/u.test(s)
    &&history.length>0&&!/当前范围|当前区域|全流域/.test(s)
  const prior=follow?history[0]:null
  const previous=typeof prior?.prompt==='string'?prior.prompt.slice(0,700):''
  const priorAction=prior?.action?.type==='showAssessment'?prior.action:undefined
  const priorMetrics=Array.isArray(prior?.metrics)?prior.metrics.filter((m:unknown)=>typeof m==='string'&&Object.hasOwn(labels,m)).slice(0,5) as Metric[]:[]
  const yearNumbers=yearList(s)
  if(yearNumbers.length>2)return base
  const review=/哪些.*(?:核查|复核|异常|有问题)|核查.*(?:输入|站点|质量)|输入.*(?:问题|核查|复核|异常)|复核清单|需复核|质量问题/u.test(s)||proposal?.intent==='review'
  const explain=/(?:为什么|怎么会|原因|因果|因为|造成|导致|归因|说明|证明|真的).*(?:退化|变|降|涨|升|恶化|改善|干旱|EEI|NDVI)|(?:降|升|退化|变化|干旱).*(?:原因|有关|导致|造成)|^(?:为什么|原因)[？?]?$/iu.test(s)||proposal?.intent==='explain'
  const ranking=rankingOf(s)??(proposal&&Object.hasOwn(rankLabels,proposal.intent)?proposal.intent as Ranking:undefined)
  let metrics=readMetrics(s)
  if(!metrics.length&&proposal?.metric&&proposal.metric!=='none')metrics=[proposal.metric]
  if(!metrics.length&&follow)metrics=priorMetrics.length?priorMetrics:readMetrics(previous)
  if(!metrics.length&&explain)metrics=[/退化|干旱|植被/.test(s)?'ndvi':'eei']
  if(!metrics.length&&ranking&&/生态|综合/.test(s))metrics=['eei']
  const ask=(question:string)=>({...base,ask:question})
  if((ranking||explain||metrics.length||review)&&/今年|去年|今天|实时|现在/.test(s)&&!yearNumbers.length)
    return ask('站点年度档案截至 '+studyWindow.to+' 年。请指定档案年份，例如“比较石鼓 2020 和 2025 年的 NDVI”。近期天气可在监测检索中切换到 NOAA 站网。')
  if(ranking&&!metrics.length&&!review)return ask('要按什么指标排序？可以查询 NDVI、EEI、降水或气温。')
  if(ranking&&metrics.length>1&&!review)return ask('不同单位不能合在一起排名。请先选一项指标，例如“按 NDVI 降幅列出前三站”。')
  if(!review&&!metrics.length)return base
  const inheritedYears=priorAction?[priorAction.compareYear,priorAction.year].filter((y:unknown)=>Number.isInteger(y)):yearList(previous)
  const years:number[]=yearNumbers.length?yearNumbers:inheritedYears
  if(years.some(y=>y<studyWindow.from||y>studyWindow.to))return ask('上一轮不在研究窗口内，请明确指定 '+windowLabel+' 年的研究年份。')
  const next:Input={...input}
  let names=mentioned
  if(follow&&!names.length){
    if(priorAction){
      for(const key of ['scope','stationIds','bbox','region','scenario'])if(typeof priorAction[key]==='string')next[key]=priorAction[key]
      const ids=priorAction.scope==='stations'?String(priorAction.stationIds??'').split(','):[priorAction.stationId]
      names=stations.filter(row=>ids.includes(row.id))
      if(priorAction.scope==='stations'&&!names.length)return ask('上一轮没有可用的站点清单，请重新选择站点。')
    }else if(!operationPattern.test(previous))names=stations.filter(row=>previous.includes(row.name))
  }
  if(!names.length&&/[一-龥]{2,}站(?:的|点|在|今年|\d)/.test(s)&&!/研究站|项目站|各站|所有站|全站|个站|逐站|这些站|哪些站|全部站|本站|该站|当前站|站点/.test(s))
    return ask('未能在项目站名录中定位该站，请用监测检索中的站名或站号。')
  if(input.monitorBlock&&!mentioned.length&&!/全流域/.test(s))return ask(input.monitorBlock==='noaa'?'当前是 NOAA 独立站网。请切换到项目研究站，或指定项目站名。':'当前筛选没有匹配的项目站。请调整筛选后再比较。')
  if(!ranking&&!explain&&!review&&!follow&&!proposal&&
    !/绿度|长势|降雨|雨水|变绿|植被指数|变黄|变冷|变暖|(?:对比|比较|比|差|变化|降|增|升|高|低)|[？?]/.test(s)&&years.length!==2)return base
  const change=ranking==='drop'||ranking==='rise'||ranking==='change'||explain||/变化|上升|下降|变好|变差|变绿|退化|改善/u.test(s)
  if(years.length===1&&change&&Number.isInteger(input.compareYear)&&input.compareYear!==years[0])years.unshift(input.compareYear as number)
  if(years.length===1&&change&&!review){
    if(years[0]<=studyWindow.from)return ask('要比较哪两个档案年份？'+studyWindow.from+' 年是窗口起点，没有更早的研究年度。')
    years.unshift(years[0]-1)
  }
  if(!years.length&&change&&!Number.isInteger(input.compareYear)&&!review)
    return ask('想比较哪两个年份？例如“2020 到 2025 年石鼓的 NDVI 变化”。两期差异只能提供线索，不能判定退化或证明干旱是原因。')
  if(years.length===2&&years[0]===years[1])return ask('两个年份相同，请再选一个对照年。')
  if(!names.length&&(ranking||review||follow||/当前范围|当前区域|所有站|各站|全流域/.test(s))){
    next.stationId=undefined
    if(/全流域|全部项目站|所有项目站/.test(s))next.scope='basin'
  }
  if(years.length===2){
    const reverse=/\d{4}\s*年?\s*(?:相对|相比|比起|比|较)\s*\d{4}/u.test(s)
    next.year=reverse?years[0]:Math.max(...years)
    next.compareYear=reverse?years[1]:Math.min(...years)
  }else if(years.length){next.year=years[0];next.compareYear=undefined}
  const limitText=/(?:前|top\s*|哪|列出|最大(?:的)?|最多(?:的)?|最少(?:的)?)\s*([一二两三四五六七八九十]|\d{1,2})(?!\d)/iu.exec(s)?.[1]
  const limit=limitText?(numbers[limitText]??Number(limitText)):/最大|最多|最少|最高|最低|最明显/.test(s)&&!/各站|逐站|哪些|排名|排行|排序/.test(s)?1:0
  // Preserve the actual question for citations, never expose history to the operation dispatcher.
  next.history=[]
  return {input:next,ranking,limit,review,explain,follow,names,metrics}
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
