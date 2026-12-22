import {
  childEvidence,makeGroups,parseFilter,rainRules,recoveryError,resampleImpact,selectCells,seriesFor,subset,summarize,
} from './recovery-common.ts'
import {referenceYears,studyWindow} from './study-window.ts'
import type {Catalog,HoldoutReport,EventBook,Evidence,RainRule,ResultCell,Run,RunInfo,SourceCell,Terrain} from './recovery-types.ts'
import type {Check} from './recovery-validation.ts'

export type RecoveryReader={
  catalog:()=>Promise<Catalog>
  events:(area:string,rule:RainRule)=>Promise<EventBook>
  terrain:(area:string)=>Promise<Terrain>
  info:(id:string)=>Promise<RunInfo>
  cells:(id:string)=>Promise<ResultCell[]>
  source:(area:string,id:string)=>Promise<SourceCell>
  holdouts:()=>Promise<HoldoutReport>
  validation:(run:Run)=>Promise<Check[]>
  submit?:(body:Record<string,unknown>)=>Promise<unknown>
  reviews?:(run:Run,body:Record<string,unknown>|null)=>Promise<unknown>
}

function integer(value:string|null,initial:number,min:number,max:number){
  if(value===null)return initial
  if(!/^\d+$/.test(value)||+value<min||+value>max)recoveryError('页码、游标或合成期超出范围')
  return +value
}
export async function evidence(reader:RecoveryReader,run:Run,id:string):Promise<Evidence>{
  const {spec,frames,event,runId}=run.info
  const cell=run.cells.find(c=>c.id===id)??recoveryError('当前事件不含此林格',404)
  const [s,book]=await Promise.all([reader.source(spec.area,id),reader.events(spec.area,spec.rain)])
  if(s.id!==id||s.rainId!==cell.rainId||book.area!==spec.area||book.rule!==spec.rain||book.version!==spec.version)recoveryError('逐格证据版本不符，刷新后重试',409,'RECOVERY_VERSION')
  const {forest,cover,landQA,landWater}=s
  const exposure=event.exposures.find(e=>e.rainId===s.rainId)!
  const months=book.gauges.find(g=>g.id===s.rainId)!.months
  const series=seriesFor(s,spec)
  const observations=frames.map((p,j)=>{
    const row=series[p.i]
    if(!row||row.baseline!==cell.base[j]||row.delta!==cell.delta[j]||row.value!==cell.level[j]||row.valid!==cell.validity[j])
      recoveryError('合成期结果和原始证据不一致，已停止显示',409,'RECOVERY_VERSION')
    const children=s.raw[p.i].map((r,k)=>childEvidence(r,s.childIndices[k],p.start,spec))
    const reference=referenceYears.map(y=>series[(y-studyWindow.from)*23+p.slot].value)
    return {...p,...row,children,reference}
  })
  return {runId,cell,exposure,months,forest,cover,landQA,landWater,observations}
}
function verifyVersion(info:RunInfo,id:string,catalog:Catalog){
  if(info.runId!==id||info.algorithm!==catalog.algorithm||!catalog.areas.some(a=>a.area===info.spec.area&&a.version===info.spec.version))
    recoveryError('运行与当前数据版本不匹配，请重新载入',409,'RECOVERY_VERSION')
}
export async function recoveryRoute(reader:RecoveryReader,path:string,q:URLSearchParams,body:Record<string,unknown>|null=null) {
  if(body&&path!=='runs'&&path!=='reviews')recoveryError('此入口仅支持查询',405)
  const catalog=await reader.catalog()
  if(path==='catalog')return catalog
  const folds=async()=>{
    const data=await reader.holdouts()
    if(data.algorithm!==catalog.algorithm||catalog.areas.length!==Object.keys(data.versions).length||
      catalog.areas.some(a=>data.versions[a.area]!==a.version))
      recoveryError('跨区验证与样区版本不一致，请刷新',409,'RECOVERY_VERSION')
    return data
  }
  if(path==='holdouts')return folds()
  if(path==='events'||path==='terrain'){
    const area=q.get('area')??'shigu'
    const meta=catalog.areas.find(a=>a.area===area)??recoveryError('未找到研究区')
    if(q.has('version')&&q.get('version')!==meta.version)recoveryError('研究区数据已更新',409,'RECOVERY_VERSION')
    if(path==='terrain')return {area,version:meta.version,terrain:await reader.terrain(area)}
    const rule=q.get('rain')??'p20'
    if(!Object.hasOwn(rainRules,rule))recoveryError('未找到偏干判据')
    const book=await reader.events(area,rule as RainRule)
    if(book.version!==meta.version)recoveryError('气候资料版本不符',409,'RECOVERY_VERSION')
    return book
  }
  if(path==='runs'&&body){
    if(!reader.submit)recoveryError('只读快照仅可查阅预计算试验',403)
    return reader.submit(body)
  }
  const match=/^runs\/([a-f0-9]{32})(?:\/(cells|groups|export|validation)(?:\/(R\d\dC\d\d))?)?$/.exec(path)
  if(!match&&path!=='reviews'||match?.[3]&&match[2]!=='cells')recoveryError('研究路径或运行号无效',404)
  if(path==='reviews'&&!reader.reviews)recoveryError('只读快照不提供服务端复核记录',403)
  const id=match?.[1]??String(body?.runId??q.get('runId')??'')
  if(!/^[a-f0-9]{32}$/.test(id))recoveryError('请指定运行号')
  const info=await reader.info(id)
  verifyVersion(info,id,catalog)
  if(!match?.[2]&&path!=='reviews')return info
  const run={info,cells:await reader.cells(id)}
  if(path==='reviews')return reader.reviews!(run,body)
  if(match?.[3])return evidence(reader,run,match[3])
  const filtered=subset(run,parseFilter(q)),{cells,...summary}=filtered
  const groups=()=>makeGroups(cells,filtered.filter)
  if(match?.[2]==='groups')return {...summary,groups:groups()}
  if(match?.[2]==='validation'||match?.[2]==='export'){
    const checks=await reader.validation(run)
    const cohort=new Map(cells.map(c=>[c.id,c]))
    const alternatives=checks.map(({rows,controlMonths,...description})=>{
      const selected=rows.flatMap(([id,impact,decline,status,confirm,possible])=>{
        const c=cohort.get(id)
        return c?[{...c,impact,decline,status,confirm,possible}]:[]
      })
      if(controlMonths){
        const starts=new Map<string,number>()
        for(const c of selected){
          const start=controlMonths[c.rainId]
          if(!start)recoveryError('同格对照缺少对应雨格的起始月',409,'RECOVERY_VERSION')
          starts.set(start,(starts.get(start)??0)+1)
        }
        description.event=starts.size?[...starts].sort().map(([s,n])=>s+' 起 '+n+' 格').join('、'):null
      }
      return {...description,totals:description.event?summarize(selected):null}
    })
    const blocks=[...new Set(cells.map(c=>c.rainId))].sort((a,b)=>a-b)
      .map(rainId=>({rainId,totals:summarize(cells.filter(c=>c.rainId!==rainId))}))
    const boundaries=[2400,2500,2600].map(boundary=>({boundary,
      low:summarize(selectCells(cells,{boundary:boundary as 2500,altitude:'low'})),
      high:summarize(selectCells(cells,{boundary:boundary as 2500,altitude:'high'}))}))
    const validation={alternatives,blocks,boundaries,impactRange:resampleImpact(cells)}
    const holdouts=await folds()
    if(match?.[2]==='validation')return {...summary,...validation,holdouts}
    return {...filtered,info,groups:groups(),validation,holdouts,units:{
      z:'m',slope:'°',aspect:'° · 格网北顺时针',clay:'0–30 cm %',soilM:'m',delta:info.spec.index+' 同历序偏差',
      confirm:'事件后完整合成期序号，空值不可估计',lon:'°E',lat:'°N',deficit:'mm · 重叠 P3 缺口之和',
      impactRange:'事件中位偏差 · 按有可判格的 CHIRPS 雨格整块有放回抽样 · 最近秩分位数，仅作描述',
    }}
  }
  const cursor=integer(q.get('cursor'),0,0,cells.length),limit=integer(q.get('limit'),100,1,500)
  const period=integer(q.get('period'),-1,0,info.frames.length-1)
  const page=cells.slice(cursor,cursor+limit).map(({polygon,soilPoint,...c})=>period<0?c:
    {...c,delta:[c.delta[period]],validity:[c.validity[period]],level:[c.level[period]],base:[c.base[period]]})
  return {...summary,cells:page,period:period<0?null:period,next:cursor+page.length<cells.length?cursor+page.length:null}
}
