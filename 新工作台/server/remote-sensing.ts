import { createHash,randomUUID } from 'node:crypto'
import { execFile,spawn,type ChildProcess } from 'node:child_process'
import { cp,mkdir,readFile,stat } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { WorkflowError } from './workflow.ts'
import { writeRuntimeJson } from './runtime-json.ts'
import type { RemoteArea,RemoteCheck,RemoteJob,RemoteResult,RemoteState,RemoteStatus } from './remote-types.ts'

const minimumCoverage=.05
const artifactId=/^[a-f0-9-]{36}$/
const artifactNames=['preview.png','ndvi.tif','item.json','result.json']
const usable=(result:RemoteResult|undefined)=>result?.quality==='valid' && result.statistics.coverage>=minimumCoverage

function lastCheck(job:RemoteJob):RemoteCheck {
  const result=job.result
  const status=job.status==='failed'?'failed':!usable(result)?'insufficient_coverage':job.unchanged?'unchanged':'published'
  return {at:job.updatedAt,status,detail:job.error ?? job.stage,coverage:result?.statistics.coverage,observedAt:result?.observedAt}
}

export function validateRemoteBounds(input:unknown):number[] {
  if(!Array.isArray(input) || input.length!==4 || input.some(value=>typeof value!=='number' || !Number.isFinite(value)))throw new WorkflowError('请提供四个有效的 WGS84 经纬度')
  const [w,s,e,n]=input
  if(w< -180 || e>180 || s< -80 || n>80 || w>=e || s>=n || e-w>.3 || n-s>.3)throw new WorkflowError('单任务范围最多 0.3° × 0.3°；大范围请分片处理')
  return input.map(value=>Number(value.toFixed(6)))
}

export function createRemoteSensingService(root:string,runtime:string,legacyRuntime?:string) {
  const automaticUpdates=process.env.JINSHA_LIVE_UPDATES!=='off'
  const python=process.env.JINSHA_GEO_PYTHON || 'python'
  const script=join(root,'tools','process_sentinel.py')
  const workerEnv={...process.env,PYTHONIOENCODING:'utf-8'}
  const workerArgs=['-X','utf8','-u',script]
  const processor=new Promise<RemoteStatus['processor']>(resolve=>{
    execFile(python,[...workerArgs,'--check'],{cwd:root,env:workerEnv,windowsHide:true,timeout:30_000},(error,stdout,stderr)=>{
      const available=!error && stdout.trim()==='sentinel-ready'
      resolve({available,detail:available?'Python 遥感处理环境可用':`请安装带 pip 的 Python 3，运行 python -m pip install -r "${join(root,'tools','requirements-sentinel.txt')}"。也可用 JINSHA_GEO_PYTHON 指定已配置的解释器。配置后重启工作台。检测信息为 ${(stderr.trim().split(/\r?\n/).at(-1) || error?.message || '处理器响应无效').slice(0,400)}`})
    })
  })
  let state:RemoteState={jobs:[],areas:[]},running=false,closed=false,child:ChildProcess|null=null,writeTail=Promise.resolve()
  const file=join(runtime,'state.json')
  const ready=(async()=>{
    await mkdir(runtime,{recursive:true})
    let migrate=false
    try{state=JSON.parse(await readFile(file,'utf8'))}catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
      if(legacyRuntime && resolve(legacyRuntime)!==resolve(runtime)){
        try{state=JSON.parse(await readFile(join(legacyRuntime,'state.json'),'utf8'));migrate=true}catch(legacyError){
          if((legacyError as NodeJS.ErrnoException).code!=='ENOENT')throw legacyError
        }
      }
    }
    if(migrate && legacyRuntime){
      const ids=new Set([...state.areas,...state.jobs].flatMap(entry=>entry.result?[entry.result.artifactId]:[]))
      for(const id of ids){
        if(!artifactId.test(id))continue
        try{await cp(join(legacyRuntime,id),join(runtime,id),{recursive:true})}
        catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
      }
    }
    const seedRoot=join(root,'public','remote-sensing')
    let seed:RemoteStatus|undefined
    try {seed=JSON.parse(await readFile(join(seedRoot,'manifest.json'),'utf8'))}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
    for(const area of seed?.areas ?? []) {
      const result=area.result
      if(!result || !usable(result) || !artifactId.test(result.artifactId))continue
      // Published samples also work on a fresh offline installation.
      for(const name of artifactNames) {
        const target=join(runtime,result.artifactId,name)
        try{await stat(target)}catch(error){
          if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
          await mkdir(join(runtime,result.artifactId),{recursive:true})
          await cp(join(seedRoot,result.artifactId,name),target)
        }
      }
      const existing=state.areas.find(entry=>entry.id===area.id)
      if(!existing)state.areas.push({...area,automatic:false})
      else if(!usable(existing.result))existing.result=result
    }
    for(const area of state.areas){
      const completed=state.jobs.filter(job=>job.areaId===area.id && ['succeeded','failed'].includes(job.status))
      const latest=completed.at(-1)
      if(!area.lastCheck && latest)area.lastCheck=lastCheck(latest)
      if(!usable(area.result))area.result=completed.findLast(job=>usable(job.result))?.result
    }
    for(const job of state.jobs)if(job.status==='running'){job.status='queued';job.stage='服务重启后恢复任务'}
    if(migrate)await persist()
  })()
  function persist() {
    writeTail=writeTail.catch(()=>{}).then(()=>writeRuntimeJson(file,state))
    return writeTail
  }
  async function artifactReady(result:RemoteResult) {
    if(!artifactId.test(result.artifactId))return false
    try {
      const files=await Promise.all(artifactNames.map(name=>stat(join(runtime,result.artifactId,name))))
      return files.every(file=>file.isFile() && file.size>0)
    } catch(error) {
      if((error as NodeJS.ErrnoException).code==='ENOENT')return false
      throw error
    }
  }
  async function execute(job:RemoteJob,area:RemoteArea) {
    const stage=(label:string)=>{
      const at=new Date().toISOString()
      if(job.stage!==label)job.events=[...(job.events ?? []),{at,stage:label}].slice(-32)
      job.stage=label
      job.updatedAt=at
    }
    job.status='running';stage('启动真实遥感处理')
    try {
      await persist()
      const cached=state.jobs.findLast(item=>item.areaId===area.id && item.result)?.result ?? area.result
      const previous=cached && await artifactReady(cached)?cached:undefined
      const completion=await new Promise<{result:NonNullable<RemoteJob['result']>;unchanged:boolean}>((resolve,reject)=>{
        child=spawn(python,workerArgs,{
          cwd:root,windowsHide:true,env:workerEnv,stdio:['pipe','pipe','pipe'],
        })
        let buffer='',errors='',result:{result:NonNullable<RemoteJob['result']>;unchanged:boolean}|undefined,workerError=''
        const worker=child
        const timeout=setTimeout(()=>{workerError='遥感取数超过 8 分钟；保留上次有效结果，可重试';worker.kill()},8*60_000)
        worker.stdout!.setEncoding('utf8');worker.stderr!.setEncoding('utf8')
        worker.stdout!.on('data',(chunk:string)=>{
          buffer+=chunk
          if(buffer.length>1_000_000){workerError='处理器响应超过限制';worker.kill();return}
          let end:number
          while((end=buffer.indexOf('\n'))>=0) {
            const line=buffer.slice(0,end);buffer=buffer.slice(end+1)
            try {
              const update=JSON.parse(line)
              if(typeof update.stage==='string'){stage(update.stage);void persist().catch(console.error)}
              if(typeof update.error==='string')workerError=update.error
              if(update.complete)result=update.complete
            }catch{/* GDAL diagnostics are not progress events. */}
          }
        })
        worker.stderr!.on('data',(chunk:string)=>{errors=(errors+chunk).slice(-8000)})
        worker.on('error',error=>{clearTimeout(timeout);reject(new Error('遥感处理器未能启动：'+error.message+'；请配置 JINSHA_GEO_PYTHON 并安装 rasterio、numpy、requests、Pillow'))})
        worker.on('close',code=>{clearTimeout(timeout);child=null;if(code===0 && result)resolve(result);else reject(new Error(workerError || errors || '处理器未返回有效成果'))})
        worker.stdin!.on('error',()=>{})
        worker.stdin!.end(JSON.stringify({jobId:job.id,bbox:job.bbox,output:join(runtime,job.id),previous}))
      })
      const candidate=completion.result
      const coverage=candidate?.statistics?.coverage
      if(!candidate || !artifactId.test(candidate.artifactId) || !Number.isFinite(coverage) || coverage<0 || coverage>1 || !['valid','insufficient_coverage'].includes(candidate.quality) || (candidate.quality==='valid')!==(coverage>=minimumCoverage))throw new Error('遥感成果结构校验失败')
      if(usable(candidate)){
        if(!await artifactReady(candidate))throw new Error('遥感成果文件缺失或为空')
        area.result=candidate
      }
      job.result=completion.result;job.unchanged=completion.unchanged;job.status='succeeded'
      stage(!usable(candidate)?'有效覆盖低于 5% 发布阈值':completion.unchanged?'源端没有更新影像，保留原观测时间':'真实影像处理完成，成果已发布')
      area.nextCheckAt=new Date(Date.now()+6*3_600_000).toISOString()
    } catch(error) {
      if(closed){
        job.status='queued';stage('服务重启后恢复任务')
      }else{
        job.status='failed';job.error=String((error as Error).message).slice(0,2000);stage('任务失败')
        area.nextCheckAt=new Date(Date.now()+3_600_000).toISOString()
      }
    } finally {
      job.updatedAt=new Date().toISOString()
      if(job.status!=='queued'){area.lastCheckedAt=job.updatedAt;area.lastCheck=lastCheck(job)}
      await persist()
    }
  }
  async function drain() {
    if(running || closed)return
    running=true
    try {
      await ready
      if(!(await processor).available)return
      while(!closed) {
        const job=state.jobs.find(job=>job.status==='queued')
        if(!job)break
        const area=state.areas.find(area=>area.id===job.areaId)
        if(!area){job.status='failed';job.error='区域配置不存在';await persist();continue}
        await execute(job,area)
      }
    } finally {running=false}
  }
  async function enqueue(area:RemoteArea) {
    const pending=state.jobs.find(job=>job.areaId===area.id && ['queued','running'].includes(job.status))
    if(pending)return pending
    const at=new Date().toISOString()
    const job:RemoteJob={id:randomUUID(),areaId:area.id,name:area.name,bbox:area.bbox,status:'queued',stage:'等待区域处理',createdAt:at,updatedAt:at,
      events:[{at,stage:'等待区域处理'}]}
    state.jobs=state.jobs.filter(job=>['queued','running'].includes(job.status)).concat(state.jobs.filter(job=>!['queued','running'].includes(job.status)).slice(-49),job)
    await persist();void drain().catch(console.error);return job
  }
  const timer=automaticUpdates?setInterval(()=>{
    void ready.then(async()=>{
      if(!(await processor).available)return
      for(const area of state.areas)if(area.automatic && Date.parse(area.nextCheckAt)<=Date.now())await enqueue(area)
    }).catch(console.error)
  },60_000):null
  timer?.unref();void ready.then(()=>drain()).catch(console.error)
  return {
    async status():Promise<RemoteStatus>{await ready;return {...state,automaticUpdates,processor:await processor}},
    async submit(input:{name:string;bbox:unknown;automatic?:boolean}) {
      await ready
      const capability=await processor
      if(!capability.available)throw new WorkflowError(capability.detail,503)
      const bbox=validateRemoteBounds(input.bbox),id=createHash('sha256').update(JSON.stringify(bbox)).digest('hex').slice(0,16)
      let area=state.areas.find(area=>area.id===id)
      if(!area){area={id,name:input.name.slice(0,80),bbox,automatic:input.automatic!==false,nextCheckAt:new Date().toISOString()};state.areas.push(area)}
      else if(input.automatic!==undefined)area.automatic=input.automatic
      return enqueue(area)
    },
    async areaAutomatic(id:string,automatic:boolean){await ready;const area=state.areas.find(area=>area.id===id);if(!area)throw new WorkflowError('区域不存在',404);area.automatic=automatic;await persist();return area},
    async artifact(id:string,name:string) {
      await ready
      if(!artifactId.test(id) || !artifactNames.includes(name))throw new WorkflowError('成果文件无效',404)
      if(![...state.areas,...state.jobs].some(entry=>entry.result?.artifactId===id && usable(entry.result)))throw new WorkflowError('成果尚未发布',404)
      return join(runtime,id,name)
    },
    close(){closed=true;if(timer)clearInterval(timer);child?.kill()},
  }
}
