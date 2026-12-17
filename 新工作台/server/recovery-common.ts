import {referenceYears,studyWindow} from './study-window.ts'
import type {
  BlockRange,Child,ChildEvidence,Extent,Filter,Group,Observation,PrimaryEvent,ResultCell,Run,SourceCell,Status,StudySpec,Totals,
} from './recovery-types.ts'

export const statusNames:Record<Status,string>={
  confirmed:'已确认回升',censored:'完整随访未达',unknown:'随访缺测未定',recurrent:'再次偏干',
  cover:'地类或质量变化',truncated:'观测窗截尾',insufficient:'事件资料不足',noDrop:'未检出持续下降',
}
export const faces=['偏北','偏南','东西','混合','缓坡'] as const
export const eventSets=['all','confirmed','unknown','censored'] as const
// The public snapshot prepares exactly the cell shown on first entry.
export function firstEvidenceCell(cells:ResultCell[]){
  return cells.find(c=>c.confirm!==null)??cells.filter(c=>c.decline!==null).sort((a,b)=>b.valid-a.valid||a.id.localeCompare(b.id))[0]??
    cells.find(c=>c.impact!==null)??cells[0]
}
export type EventSet=typeof eventSets[number]
export const eventSetNames={all:'全部组合',confirmed:'有确认回升',unknown:'有随访缺测',censored:'有完整随访未达'}
export function eventSummary(primary:PrimaryEvent[],set:EventSet='all'){
  const rows=set==='all'?primary:primary.filter(row=>row.statuses[set]>0)
  const sum=(key:'included'|'judged'|'declined'|'confirmed')=>rows.reduce((n,row)=>n+row[key],0)
  return {rows,areas:new Set(rows.map(r=>r.area)).size,included:sum('included'),judged:sum('judged'),
    declined:sum('declined'),confirmed:sum('confirmed'),unknown:rows.reduce((n,r)=>n+r.statuses.unknown,0)}
}
export const forestNames=['未知','常绿针叶林','常绿阔叶林','落叶针叶林','落叶阔叶林','混交林']
export const rainRules={p20:'P20 · 连续 2 月',p15:'P15 · 连续 2 月',p25:'P25 · 连续 2 月',three:'P20 · 连续 3 月',prior:'P20 · 仅事前参照'}
export const qaNames={standard:'优质 ≥3 格',four:'优质 4 格',marginal:'含边缘质量 ≥3 格'}
export const reasons=['可靠性不合格','VI 质量不合格','非陆地','高气溶胶','邻云','混合云','雪冰','阴影','合成日越界','NDVI 无效','EVI 无效','质量填充值','边缘质量']
export const round6=(n:number)=>Math.round(n*1e6)/1e6
export const present=(n:number|null):n is number=>n!==null
export function median(series:(number|null)[]):number|null {
  const a=series.filter(present).sort((a,b)=>a-b)
  return a.length ? Math.round((a[(a.length-1)>>1]+a[a.length>>1])*5e7)/1e8 : null
}
export function recoveryError(message:string,status=422,code='RECOVERY_INPUT'):never {
  throw Object.assign(new Error(message),{status,code})
}
export function qualityMask(spec:StudySpec){
  return 8191 & ~(spec.index==='NDVI'?1024:512) & ~(spec.qa==='marginal'?4096:0)
}
export function observation(children:Child[],spec:StudySpec) {
  const mask=qualityMask(spec),values:number[]=[]
  for(const row of children)if(!(row[5]&mask))values.push(row[spec.index==='NDVI'?1:2])
  return {valid:values.length,value:values.length>=(spec.qa==='four'?4:3)?round6(median(values)!/1e4):null}
}
export function seriesFor(cell:SourceCell,spec:StudySpec):Observation[] {
  const source=cell.raw.map(group=>observation(group,spec))
  const bases=Array.from({length:23},(_,slot)=>{
    const values=[]
    for(const year of referenceYears)values.push(source[(year-studyWindow.from)*23+slot].value)
    const years=values.filter(present).length
    return {years,baseline:years>=4?median(values):null}
  })
  return source.map(({value,valid},i)=>{
    const {years,baseline}=bases[i%23]
    return {years,baseline,value,valid,delta:present(value)&&present(baseline)?round6(value-baseline):null}
  })
}
export function childEvidence(row:Child,id:number,start:string,spec:StudySpec):ChildEvidence {
  const [day,ndvi,evi,quality,reliability,flags]=row
  const date=flags&256?null:new Date(Date.UTC(+start.slice(0,4),0,day)).toISOString().slice(0,10)
  return {date,id,ndvi,evi,quality,reliability,flags,reasons:reasons.filter((_,i)=>flags&qualityMask(spec)&(1<<i))}
}

const filterChoices={
  altitude:['low','high'],face:faces,soil:['clayLow','clayHigh','unknown'],status:[...Object.keys(statusNames),'drop','judged'],
  boundary:['2400','2500','2600'],forestType:['1','2','3','4','5'],
}
export const filterKeys=[...Object.keys(filterChoices),'rainId','bbox','search']
export function parseFilter(q:URLSearchParams):Filter {
  const result:Record<string,unknown>={}
  for(const [name,options] of Object.entries(filterChoices)){
    const v=q.get(name)
    if(!v)continue
    if(!(options as readonly string[]).includes(v))recoveryError('筛选参数无效 · '+name)
    result[name]=name==='boundary'||name==='forestType'?+v:v
  }
  const rain=q.get('rainId'),bbox=q.get('bbox'),search=q.get('search')
  if(rain){
    if(!/^(?:[0-9]|[12]\d|3[0-5])$/.test(rain))recoveryError('雨量格编号无效')
    result.rainId=+rain
  }
  if(search){
    if(!/^[RC0-9]{1,6}$/i.test(search))recoveryError('请输入林格编号，如 R10C08')
    result.search=search.toUpperCase()
  }
  if(bbox){
    const a=bbox.split(',')
    const [w,s,e,n]=a.map(Number)
    if(a.length!==4||a.some(x=>!x.trim()||!Number.isFinite(+x))||w>=e||s>=n||w< -180||e>180||s< -90||n>90)
      recoveryError('请指定有效的经纬度矩形')
    result.bbox=[w,s,e,n] as Extent
  }
  return result as Filter
}
export function filterQuery(filter:Filter) {
  const q=new URLSearchParams()
  for(const key of filterKeys){
    const v=filter[key as keyof Filter]
    if(v!==undefined&&!(key==='boundary'&&v===2500))q.set(key,String(v))
  }
  return q
}
export function selectCells(rows:ResultCell[],f:Filter) {
  return rows.filter(c=>{
    if(f.altitude&&f.altitude!==(c.z<(f.boundary??2500)?'low':'high'))return false
    if(f.face&&c.face!==f.face)return false
    if(f.soil&&f.soil!==(c.clay===null?'unknown':c.clay<25?'clayLow':'clayHigh'))return false
    if(f.status&&(f.status==='drop'?c.decline===null:f.status==='judged'?c.impact===null:c.status!==f.status))return false
    if(f.bbox&&(c.lon<f.bbox[0]||c.lon>f.bbox[2]||c.lat<f.bbox[1]||c.lat>f.bbox[3]))return false
    if(f.search&&!c.id.includes(f.search.toUpperCase()))return false
    return (f.rainId===undefined||c.rainId===f.rainId)&&(!f.forestType||f.forestType===c.forestType)
  })
}
export function summarize(rows:ResultCell[]):Totals {
  const statuses=Object.fromEntries(Object.keys(statusNames).map(k=>[k,0])) as Totals['statuses']
  for(const r of rows)statuses[r.status]++
  const impacts=rows.map(c=>c.impact).filter(present)
  const drops=rows.filter(c=>c.decline!==null)
  const confirmed=drops.map(c=>c.confirm).filter(present).sort((a,b)=>a-b)
  return {
    included:rows.length,judged:impacts.length,declined:drops.length,confirmed:confirmed.length,
    rain:new Set(rows.map(c=>c.rainId)).size,soils:new Set(rows.map(c=>c.soilId).filter(Boolean)).size,
    declineRain:new Set(drops.map(c=>c.rainId)).size,missingSoils:rows.filter(c=>!c.soilId).length,
    impact:median(impacts),median:drops.length>=5&&confirmed.length*2>=drops.length?confirmed[Math.ceil(drops.length/2)-1]:null,
    statuses,curve:[2,4,8].map(step=>({step,confirmed:confirmed.filter(n=>n<=step).length,
      possible:drops.filter(c=>c.possible!==null&&c.possible<=step).length})),
  }
}
// A descriptive stability check only. Resample entire CHIRPS blocks, never
// individual cells. Sorted block IDs and a fixed seed make both hosts agree.
export function resampleImpact(rows:Pick<ResultCell,'impact'|'rainId'>[]):BlockRange {
  const blocks=new Map<number,number[]>()
  let judged=0
  for(const {rainId,impact} of rows){
    if(impact===null||!Number.isFinite(impact)||!Number.isSafeInteger(rainId)||rainId<0)continue
    if(!blocks.has(rainId))blocks.set(rainId,[])
    blocks.get(rainId)!.push(impact)
    judged++
  }
  const result:BlockRange={blocks:blocks.size,minimum:5,judged,seed:20251231,replicates:0,quantiles:[.025,.975],range:null}
  if(blocks.size<result.minimum)return result
  const groups=[...blocks.keys()].sort((a,b)=>a-b).map(id=>blocks.get(id)!)
  let seed=result.seed
  const distribution:number[]=[]
  result.replicates=1000
  for(let k=0;k<result.replicates;k++){
    const draw:number[]=[]
    for(let i=0;i<groups.length;i++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0
      draw.push(...groups[Math.floor(seed/4294967296*groups.length)])
    }
    distribution.push(median(draw)!)
  }
  distribution.sort((a,b)=>a-b)
  const at=(p:number)=>distribution[Math.ceil(distribution.length*p)-1]
  result.range=[at(result.quantiles[0]),at(result.quantiles[1])]
  return result
}
export function makeGroups(rows:ResultCell[],filter:Filter,legacy=false,full=!legacy) {
  const groups:Group[]=[]
  for(const altitude of ['low','high'] as const)for(const face of faces){
    for(const soil of [undefined,'clayLow','clayHigh','unknown'] as const){
      // A hidden combination is outside the selection, not an observed zero.
      if(!legacy&&((filter.altitude&&altitude!==filter.altitude)||(filter.face&&face!==filter.face)||
        (filter.soil&&soil&&filter.soil!==soil)))continue
      if(full&&filter.soil&&!soil)continue
      const g=full?{...filter,altitude,face,soil}:{altitude,face,soil,boundary:filter.boundary}
      groups.push({filter:g,totals:summarize(selectCells(rows,g))})
    }
  }
  return groups
}
export function limitations(t:Totals) {
  const notes:string[]=[]
  if(!t.included)notes.push('选区内无候选林格。')
  else if(!t.judged)notes.push('没有能判断事件期变化的林格。')
  else if(!t.declined)notes.push('未检出持续下降，无法估计回升时间。')
  else {
    if(t.declined<5)notes.push('下降格不足 5 个，仅列原数。')
    if(t.declineRain<2)notes.push('下降格仅对应一个雨量格。')
    if(t.confirmed*2<t.declined)notes.push('确认不足下降格的一半，中位确认时间无法估计。')
    if(t.curve.some(p=>p.possible>p.confirmed))notes.push('随访缺口可能改变确认数。')
  }
  notes.push('雨量格和土点在林格间共享。独立事件及现场对照不足，暂不做快慢排名或因果推断。')
  return notes
}
export function compareSupport(a:ResultCell[],b:ResultCell[]) {
  // Check shared strata and overlap before showing even a descriptive difference.
  const common=(keys:string[],other:string[])=>{
    const test=new Set(other)
    return new Set(keys.filter(k=>test.has(k))).size
  }
  const strata=(rows:ResultCell[])=>rows.filter(c=>c.clay!==null&&c.decline!==null)
    .map(c=>[c.rainId,c.forestType,c.clay!<25].join('/'))
  const overlap=common(a.map(c=>c.id),b.map(c=>c.id))
  const shared=common(strata(a),strata(b))
  const notes:string[]=[]
  if(!a.length||!b.length)notes.push('有一组没有样本')
  if(overlap)notes.push('两组含相同林格')
  if(!shared)notes.push('下降格缺少相同雨格、林型和黏粒分组的共同支持')
  const [x,y]=[summarize(a),summarize(b)]
  if(Math.min(x.declined,y.declined)<5)notes.push('至少一组不足 5 个下降格')
  if(Math.min(x.declineRain,y.declineRain)<2)notes.push('空间重复不足')
  if(x.declined&&y.declined&&x.curve.some((p,i)=>p.possible/x.declined>=y.curve[i].confirmed/y.declined&&y.curve[i].possible/y.declined>=p.confirmed/x.declined))
    notes.push('缺测范围重叠')
  return {overlap,shared,notes}
}
export function subset(run:Run,f:Filter) {
  const cells=selectCells(run.cells,f)
  const totals=summarize(cells)
  // A stable, reversible filter fingerprint. It deliberately excludes UI state.
  return {runId:run.info.runId,filter:f,selection:run.info.runId+'?'+filterQuery(f),totals,cells,warnings:limitations(totals)}
}
