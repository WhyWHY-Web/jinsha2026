import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {studyWindow,studyYears} from './study-window.ts'
import {rainRules,recoveryError,seriesFor} from './recovery-common.ts'
import {buildRun,eventBook} from './recovery-engine.ts'
import type {
  AreaInfo,AreaSource,Catalog,Choice,EventBook,Observation,RainRule,Run,SourceCell,StudySpec,
} from './recovery-types.ts'

const digest=(input:Uint8Array|string)=>createHash('sha256').update(input).digest('hex')
const defaults={index:'NDVI',qa:'standard',mask:'baseline',drop:.03,tolerance:.02,lag:0} as const
const allowed={index:['NDVI','EVI'],qa:['standard','four','marginal'],mask:['baseline','stable'],
  drop:[.02,.03,.04],tolerance:[.01,.02,.03],lag:[0,1],rain:Object.keys(rainRules)}
const rules=Object.keys(rainRules) as RainRule[]
const primaryChoices=(area:AreaInfo)=>area.choices.filter(({spec})=>
  spec.rain==='p20'&&Object.entries(defaults).every(([k,v])=>spec[k as keyof StudySpec]===v))

export function normalizedSpec(raw:Record<string,unknown>,info:Pick<AreaInfo,'area'|'version'>):StudySpec{
  const params={...defaults,rain:'p20',...raw}
  if(Object.keys(raw).some(k=>![...Object.keys(allowed),'version','eventId','area'].includes(k)))
    recoveryError('仅接受试验参数。筛选、图层、位置和期次不参与计算。')
  if(raw.version!==info.version)recoveryError('输入版本已更新，请重新选择研究事件',409,'RECOVERY_VERSION')
  if(raw.area!==info.area||typeof raw.eventId!=='string')recoveryError('请选择已有的样区和事件')
  for(const [key,opts] of Object.entries(allowed))if(!(opts as unknown[]).includes(params[key as keyof typeof params]))
    recoveryError('判据不在支持范围 · '+key)
  const {index,qa,mask,drop,tolerance,lag,rain}=params
  return {area:info.area,version:info.version,eventId:raw.eventId,rain,index,qa,mask,drop,tolerance,lag} as StudySpec
}

type Area = {meta:AreaInfo;source:AreaSource;books:Record<RainRule,EventBook>}
export async function createRecoveryStore(dataRoot:string,canReview=true){
  const files=['study-window','recovery-common','recovery-engine','recovery-store','recovery-validation','recovery-holdouts']
  const algorithms=await Promise.all(files.map(async name=>
    (await readFile(new URL('./'+name+'.ts',import.meta.url),'utf8')).replaceAll('\r\n','\n')))
  const algorithm=digest(algorithms.join('\n'))
  const dir=join(dataRoot,'recovery')
  const areas=new Map<string,Area>(),choices=new Map<string,StudySpec>(),runs=new Map<string,Run>()
  const curves=new WeakMap<SourceCell,Map<string,Observation[]>>()
  function series(c:SourceCell,s:StudySpec){
    let byQA=curves.get(c)
    if(!byQA){byQA=new Map();curves.set(c,byQA)}
    const key=s.index+s.qa
    if(!byQA.has(key))byQA.set(key,seriesFor(c,s))
    return byQA.get(key)!
  }
  function register(spec:StudySpec):Choice{
    const runId=digest(JSON.stringify([studyWindow,algorithm,spec])).slice(0,32)
    choices.set(runId,spec)
    return {runId,spec}
  }
  // Only inputs explicitly named and fingerprinted for this release can reach the public catalog.
  const manifest:Record<string,string>=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'))
  const filesInDir=Object.keys(manifest)
  if(filesInDir.some(file=>!/^[a-z]+\.(?:json\.gz|screen\.json)$/.test(file)))
    throw new Error('林格发布清单包含不支持的文件')
  async function verifiedInput(file:string){
    const input=await readFile(join(dir,file))
    if(digest(input)!==manifest[file])throw new Error('林格输入校验失败 · '+file)
    return input
  }
  const excluded:Catalog['excluded']=[]
  for(const file of filesInDir.filter(name=>/^[a-z]+\.screen\.json$/.test(name)).sort()){
    const result=JSON.parse((await verifiedInput(file)).toString('utf8'))
    if(result.area+'.screen.json'!==file||result.forest!==0||JSON.stringify(result.window)!==JSON.stringify(studyWindow)||
      filesInDir.includes(result.area+'.json.gz'))throw new Error('样区排除记录与试验冲突 · '+file)
    excluded.push(result)
  }
  const names=filesInDir.filter(name=>/^[a-z]+\.json\.gz$/.test(name))
  names.sort((a,b)=>Number(b.startsWith('shigu.'))-Number(a.startsWith('shigu.'))||a.localeCompare(b))
  for(const name of names){
    const input=await verifiedInput(name)
    const source:AreaSource=JSON.parse(gunzipSync(input).toString('utf8'))
    if(name!==source.area+'.json.gz'||JSON.stringify(source.window)!==JSON.stringify(studyWindow)||
       source.cells.length!==source.counts.candidates||source.periods.length!==studyYears.length*23||
       source.gauges.some(g=>g.p.length!==studyYears.length*12)||source.cells.some(c=>c.raw.length!==source.periods.length||c.forest.length!==studyYears.length))
      throw new Error('研究输入版本或期数错误 · '+name)
    const version=digest(input),area=source.area
    const books=Object.fromEntries(rules.map(rule=>[rule,eventBook(source,version,rule)])) as Record<RainRule,EventBook>
    const presets:Choice[]=[]
    const first=books.p20.events.filter(e=>e.exposures.every(g=>g.exited&&!g.left))
      .sort((a,b)=>b.candidates-a.candidates||a.id.localeCompare(b.id))[0]??books.p20.events[0]
    if(!first)throw new Error('发布清单中缺少可复核的主试验 · '+area)
    for(const rain of rules)for(const e of books[rain].events){
      const define=(v:Partial<StudySpec>={})=>register(normalizedSpec({area,version,rain,eventId:e.id,...v},{area,version}))
      presets.push(define())
      if(rain==='p20'){
        presets.push(define({index:'EVI'}))
        if(e.candidates>=source.cells.length/2){
          for(const patch of [{qa:'four'},{qa:'marginal'},{mask:'stable'},{drop:.02},{drop:.04},
            {tolerance:.01},{tolerance:.03},{lag:1}] as const)presets.push(define(patch))
        }
      }
    }
    const {bounds,grid,viGrid,license,batches}=source.provenance
    const meta:AreaInfo={area,name:source.name,version,counts:source.counts,choices:presets,bounds,
      periods:source.periods.length,months:source.gauges[0].p.length,resolution:grid[4],viResolution:viGrid[4],
      license,updated:batches.map(b=>b.savedAt).sort().at(-1)!,
      defaultRun:presets.find(c=>c.spec.rain==='p20'&&c.spec.eventId===first.id)!.runId}
    areas.set(area,{meta,source,books})
  }
  if(!areas.has('shigu'))throw new Error('缺少石鼓验证数据')
  function area(id:string){
    return areas.get(id)??recoveryError('未找到研究区',422)
  }
  function run(runId:string){
    const cached=runs.get(runId)
    if(cached)return cached
    const spec=choices.get(runId)??recoveryError('未找到该运行或版本已更新，请重新选择',409,'RECOVERY_VERSION')
    const {source,books}=area(spec.area)
    const event=books[spec.rain].events.find(e=>e.id===spec.eventId)??recoveryError('该规则下无此偏干事件')
    const result=buildRun(source,event,spec,runId,algorithm,series)
    if(runs.size>=36)runs.delete(runs.keys().next().value!)
    runs.set(runId,result)
    return result
  }
  function submit(input:Record<string,unknown>){
    const a=area(String(input.area))
    const spec=normalizedSpec(input,a.meta)
    if(!a.books[spec.rain].events.some(e=>e.id===spec.eventId))recoveryError('该规则下无此偏干事件')
    const {runId}=register(spec)
    const cached=runs.has(runId)
    const {phase,progress}=run(runId).info
    return {runId,phase,progress,cached,spec}
  }
  const metadata=[...areas.values()].map(a=>a.meta)
  // One compact summary per primary exposure, independent of the active map filters.
  // Do not add sensitivity runs or open the 31 individual run files in a browser.
  const primary=metadata.flatMap(meta=>primaryChoices(meta).map(({runId})=>{
    const {event,totals,frames}=run(runId).info
    const {included,judged,declined,confirmed,rain,statuses}=totals
    return {area:meta.area,name:meta.name,runId,start:event.start,end:event.end,lastFrame:frames.length-1,
      included,judged,declined,confirmed,rain,statuses}
  }))
  const catalog:Catalog={mode:'service',excluded,algorithm,window:studyWindow,canReview,areas:metadata,primary}
  return {catalog,area,submit,run,series,register,algorithm}
}
export type RecoveryStore=Awaited<ReturnType<typeof createRecoveryStore>>

export function verifyPrimary(store:RecoveryStore){
  let count=0
  for(const meta of store.catalog.areas){
    const {validation}=store.area(meta.area).source
    const primary=primaryChoices(meta)
    const expected=new Map(validation.map(r=>[r[0]+'_'+r[1]+'/'+r[2],r]))
    if(!expected.size||expected.size!==validation.length)throw new Error('独立复算记录为空或重复 · '+meta.area)
    for(const {runId,spec} of primary){
      const run=store.run(runId)
      for(const c of run.cells){
        const key=spec.eventId+'/'+c.id
        const row=expected.get(key)
        if(!row||row[3]!==c.valid||row[4]!==c.total||
             (row[5]===null||c.impact===null?row[5]!==c.impact:Math.abs(row[5]-c.impact)>1e-7)
             ||row[6]!==c.decline||row[7]!==c.confirm||row[8]!==c.status)
          throw new Error('Python 与 Node 复算不一致 · '+meta.area+'/'+key)
        expected.delete(key)
        count++
      }
    }
    if(expected.size)throw new Error('未完成所有主试验复算')
  }
  return count
}
