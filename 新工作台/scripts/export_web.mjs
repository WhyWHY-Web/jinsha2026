import {exportRecovery} from '../server/recovery.ts'
import {climateYears,studyWindow,studyYears,windowId} from '../server/study-window.ts'
import {ecologyHistory} from '../server/assessment-history.ts'
import {packNetwork} from '../public-export/display-network.js'
import {buildSiteCache,pageHints} from './site_cache.mjs'
import {readRainReference} from '../server/rain-reference.ts'
import {releaseArchives} from '../server/archives.ts'
import {loadRseiSupport} from '../server/ecology.ts'
import {projectedFlood,sourceProjection} from './project_release.mjs'
import {auditRelease} from './release_audit.mjs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { agentSourceFiles } from '../server/agent-sources.ts'
import { forecastSummary } from '../server/forecast-model.ts'
import { build as bundle } from 'vite'

const workbench = fileURLToPath(new URL('../',import.meta.url))
const { values } = parseArgs({options:{output:{type:'string'},origin:{type:'string'},source:{type:'string'}}})
const output = resolve(values.output || join(workbench,'releases','web-'+new Date().toISOString().replace(/[:.]/g,'-')))
const origin = new URL(values.origin || 'http://127.0.0.1:8732')
if (origin.protocol!=='http:' || !['127.0.0.1','localhost'].includes(origin.hostname) || origin.username || origin.password) {
  throw new Error('The export source must be the local workbench API')
}
const source = values.source ? resolve(values.source,'data') : fileURLToPath(new URL('../../系统/data/',import.meta.url))
const data = join(workbench,'data')
const snapshot = join(output,'snapshot')
const runtime = join(output,'runtime')

async function exists(path) { return stat(path).catch(()=>null) }
async function save(path,payload) {
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,payload)
}
const saveJson = (name,content) => save(join(snapshot,name),JSON.stringify(content))
const readJson = async path => JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''))
async function copyFile(from,...segments) {
  const target=join(output,...segments)
  await mkdir(dirname(target),{recursive:true})
  await cp(from,target)
}

async function endpoint(route) {
  const response=await fetch(new URL('/api/'+route,origin),{signal:AbortSignal.timeout(15000)})
  if (!response.ok) {
    const hint=response.status===503?'Check the local service log and read access to the source files and archive manifests.':'Check the local workbench service and its version.'
    throw new Error('Local API '+route+' returned '+response.status+'. '+hint)
  }
  return response.json()
}

async function browserModule(name, substitutions) {
  let code=await readFile(join(workbench,'server',name+'.ts'),'utf8')
  code=code.replaceAll('./study-window.ts','./study-window.js')
  for (const [input,replacement] of substitutions) code=code.replaceAll(input,replacement)
  code=stripTypeScriptTypes(code).split('\n').map(line=>line.trimEnd()).join('\n')
  if (/from\s*['"]node:|process\.env|from\s*['"][^'"\n]*\.ts['"]/u.test(code)) {
    throw new Error('Browser module '+name+' contains unsupported platform imports')
  }
  await save(join(runtime,name+'.js'),code)
}

async function copyTerrarium(input, outputLayer, predicate) {
  for (const zoom of await readdir(input, {withFileTypes:true})) {
    if (!zoom.isDirectory() || !/^\d{1,2}$/.test(zoom.name) || !predicate(Number(zoom.name))) continue
    for (const x of await readdir(join(input,zoom.name),{withFileTypes:true})) {
      if (!x.isDirectory() || !/^\d+$/.test(x.name)) continue
      for (const file of await readdir(join(input,zoom.name,x.name),{withFileTypes:true})) {
        if (!file.isFile() || !/^\d+\.png$/.test(file.name)) continue
        await copyFile(join(input,zoom.name,x.name,file.name),'assets','source',outputLayer,zoom.name,x.name,file.name)
      }
    }
  }
}

async function bundleSeries(stations) {
  const rawAnnual=climateYears(await readJson(join(source,'climate_annual.json')))
  const metrics = ['ndvi','temperature','precipitation','evapotranspiration','discharge','rsei']
  const series = {}
  const jobs = ['' , ...stations.map(row=>row.id)].flatMap(station=>metrics.map(metric=>[station,metric]))
  for (let i=0;i<jobs.length;i+=12) {
    await Promise.all(jobs.slice(i,i+12).map(async ([station,metric])=>{
      const query=new URLSearchParams({metric,...(station?{station}:{})})
      const result=await endpoint('series?'+query)
      if(station && ['temperature','precipitation'].includes(metric)) {
        const name=stations.find(row=>row.id===station)?.name
        const field=metric==='temperature'?'temp_c':'precip_mm'
        result.values=rawAnnual.filter(row=>row.station===name).map(row=>({year:row.year,value:row[field]})).sort((a,b)=>a.year-b.year)
        result.source='NASA POWER MERRA-2 · 公开基准档案'
      }
      series[station.toLowerCase()+'|'+metric] = result
    }))
  }
  await saveJson('api/series.json',series)
}

async function bundleArchives() {
  const ids = new Set()
  for (const {manifest,bytes} of await releaseArchives(data)) {
    await save(join(snapshot,'archives',manifest.id+'.csv.gz'),bytes)
    ids.add(manifest.id)
  }
  return ids
}

async function compileUi() {
  const vite=join(workbench,'node_modules','vite','bin','vite.js')
  const build=spawnSync(process.execPath,[vite,'build','--base','./','--outDir',output],{cwd:workbench,stdio:'inherit',env:{...process.env,VITE_PUBLIC_BUILD:'1'}})
  if (build.status!==0) throw new Error('Vite public build failed')
}

async function startPublicSite(){
  const path=join(output,'index.html')
  const markup=await readFile(path,'utf8')
  const script=/<script\b[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/u.exec(markup)
  if (!script || !script[1].startsWith('./assets/')) throw new Error('Public app needs a relative generated entry URL')
  // Collapse the public API's module waterfall. Fetch the UI concurrently but
  // execute it only once the read-only transport has been installed.
  const [result]=await bundle({configFile:false,publicDir:false,base:'./',build:{
    target:'es2022',write:false,lib:{entry:join(runtime,'public-api.js'),formats:['es'],fileName:'service'},
    rolldownOptions:{output:{codeSplitting:false,minify:true}},
  }})
  const [service]=result.output
  if(result.output.length!==1||!service.isEntry||service.imports.length)throw Error('Public API must be self-contained')
  const start=[
    "document.documentElement.dataset.jinshaMode='public';",service.code,
    'await import('+JSON.stringify('../'+script[1].slice(2))+');',
  ].join('\n')
  const name='start-'+createHash('sha256').update(start).digest('hex').slice(0,16)+'.js'
  await save(join(runtime,name),start)
  const manifest=JSON.parse(await readFile(join(output,'.vite','manifest.json'),'utf8'))
  const entryPreloads=[]
  const seenPreload=new Set([script[1]])
  const collectPreload=key=>{
    const item=manifest[key]
    if(!item)return
    const href='./'+item.file
    if(!seenPreload.has(href)&&!markup.includes(item.file)){
      seenPreload.add(href)
      entryPreloads.push('<link rel="modulepreload" crossorigin href="'+href+'">')
    }
    for(const dep of item.imports??[])collectPreload(dep)
  }
  for(const item of Object.values(manifest))if(item.isEntry)for(const dep of item.imports??[])collectPreload(dep)
  const boot=['<link rel="modulepreload" crossorigin href="'+script[1]+'">',...entryPreloads,
    '<script type="module" src="./runtime/'+name+'"></script>'].join('\n    ')
  const hints=await pageHints(output)
  // A classic script after a stylesheet waits for that stylesheet to arrive.
  // Start route requests with the entry, before the first external CSS link.
  await writeFile(path,markup.replace(script[0],boot+'\n    '+hints))
  return 'runtime/'+name
}

if (await exists(output)) {
  if ((await readdir(output)).length) throw new Error('Choose an empty output directory: '+output)
} else await mkdir(output,{recursive:true})

// Never export workspace state. Every file in the deployment is named below.
const [dashboard,catalog,science,options] = await Promise.all([
  endpoint('dashboard'), endpoint('catalog'), endpoint('scientific'), endpoint('ecology/options'),
])
if (!science.archive?.rows || !options.scenarios?.length) throw new Error('Local ecological or soil services are incomplete')
await compileUi()

const publicMap=dashboard.map
delete publicMap.modelTerrain
publicMap.fallbackImageUrl='/assets/source/blue-marble.webp'
publicMap.imagerySource='NASA Blue Marble · GIBS'
delete publicMap.imageryUrl
delete publicMap.lowResolutionImageUrl
await copyFile(join(data,'public-map','blue-marble.webp'),'assets','source','blue-marble.webp')
if (publicMap.context) await copyFile(join(data,'map-context','relief.webp'),'assets','source','context-relief.webp')
await copyTerrarium(join(data,'terrain'),'terrain',z=>z>=5&&z<=9)
const zoom10=await exists(join(source,'tiles_dem','10'))
if (zoom10?.isDirectory()) await copyTerrarium(join(source,'tiles_dem'),'terrain',z=>z===10)
else publicMap.terrainMaxZoom=9
if (publicMap.regionalTerrain) await copyTerrarium(join(data,'regional-dem'),'regional-dem',z=>z>=5&&z<=7)
const publicArchiveIds=await bundleArchives()
const visibleCatalog=catalog.datasets.filter(item=>!item.queryable||publicArchiveIds.has(item.id))
dashboard.catalog=visibleCatalog

await Promise.all([
  saveJson('api/dashboard.json',dashboard),saveJson('api/catalog.json',{datasets:visibleCatalog}),saveJson('api/scientific.json',science),
  (async()=>saveJson('api/agent-sources.json',await Promise.all(agentSourceFiles.map(async file=>({file,text:(await readFile(join(workbench,file),'utf8')).slice(0,120000)})))))(),
  bundleSeries(dashboard.stations),
  ...['engineering','water-quality','flood/replay'].map(async route=>saveJson('api/'+route+'.json',await endpoint(route))),
  (async()=>{const forecast=await endpoint('live/forecast');await Promise.all([
    saveJson('api/live/forecast.json',forecast),saveJson('api/live/forecast-summary.json',forecastSummary(forecast.snapshot))])})(),
  saveJson('api/live/observations.json',await endpoint('live/observations')),
  (async()=>{const status=await endpoint('live/status');await saveJson('api/live/status.json',{...status,mode:'snapshot',collecting:false,
    sources:status.sources.filter(source=>['forecast','ghcn'].includes(source.id))
      .map(source=>({...source,nextCheckAt:null,state:source.state==='fresh'?'offline':source.state}))})})(),
  ...['basin','river-network',...(publicMap.expandedRiverUrl?['expanded-rivers']:[])].map(async name=>{
    const route='layers/'+name+(name==='expanded-rivers'?'?detail=major':'')
    const layer=await endpoint(route)
    await saveJson('map/'+name+'.geojson',layer)
    if(name!=='expanded-rivers')await saveJson('map/display/'+name+'.json',packNetwork(layer))
  }),
  loadRseiSupport(data).then(value=>saveJson('derived/ecology/rsei-support.json',value)),
  copyFile(join(data,'scientific','profiles.json'),'snapshot','derived','scientific','profiles.json'),
  projectedFlood(data).then(bytes=>save(join(snapshot,'derived/flood/glofas-daily.json.gz'),bytes)),
  copyFile(join(data,'scientific','manifest.json'),'snapshot','derived','scientific','manifest.json'),
])

const projected=await sourceProjection(source)
await Promise.all(Object.entries(projected).map(([file,value])=>saveJson('source/'+file,value)))
await saveJson('source/rain-reference.json',await readRainReference(projected['stations.json'].stations))

// Build clean comparison frames directly from the archives, never the local
// service's personal revision history. Only the selected reference is fetched.
for(const base of ['previous',...studyYears]){
  const params=new URLSearchParams()
  if(base!=='previous')params.set('baseYear',String(base))
  const history=await ecologyHistory(source,params,0,()=>({}))
  await saveJson('derived/ecology/years/'+base+'.json',history)
}

for (const name of ['public-api.js','recovery-reader.js','snapshot-io.js','display-network.js','site-cache.js','browser-state.js','browser-workflow.js','browser-records.js']) await copyFile(join(workbench,'public-export',name),'runtime',name)
const browserIo = [['node:fs/promises','./snapshot-io.js'],['node:path','./snapshot-io.js']]
await browserModule('study-window',[])
await browserModule('recovery-common',[])
await browserModule('brief-facts',[['./recovery-common.ts','./recovery-common.js']])
await browserModule('recovery-routes',[['./recovery-common.ts','./recovery-common.js']])
await browserModule('assessment-integrity',[])
await browserModule('workflow-core',[])
await browserModule('climate-review-types',[])
await browserModule('observation-csv',[])
await browserModule('field-core',[['./observation-csv.ts','./observation-csv.js'],['./workflow-core.ts','./workflow-core.js']])
await browserModule('climate-review-core',[['./workflow-core.ts','./workflow-core.js'],['./climate-review-types.ts','./climate-review-types.js']])
await browserModule('assessment-review',[])
await browserModule('assessment-history',[['./ecology.ts','./ecology.js']])
await browserModule('ecology',[...browserIo,['./assessment-integrity.ts','./assessment-integrity.js'],['./assessment-review.ts','./assessment-review.js'],['./rain-reference.ts','./snapshot-io.js']])
await browserModule('forecast-model',[])
await browserModule('scientific',browserIo)
await browserModule('agent-knowledge',[])
await browserModule('annual-study',[])
await browserModule('year-types',[])
await browserModule('period-assessment',[['./year-types.ts','./year-types.js']])
await browserModule('recovery-engine',[['./recovery-common.ts','./recovery-common.js']])
await browserModule('agent-forest',[['./brief-facts.ts','./brief-facts.js'],['./recovery-common.ts','./recovery-common.js'],['./recovery-routes.ts','./recovery-routes.js'],['./recovery-engine.ts','./recovery-engine.js']])
await browserModule('agent-study',[['./brief-facts.ts','./brief-facts.js'],['./agent-forest.ts','./agent-forest.js'],['./annual-study.ts','./annual-study.js'],['./recovery-common.ts','./recovery-common.js'],['./period-assessment.ts','./period-assessment.js']])
await browserModule('agent-analysis',[])
await browserModule('agent',[
  ['./agent-analysis.ts','./agent-analysis.js'],
  ['./agent-study.ts','./agent-study.js'],['./ecology.ts','./ecology.js'],['./scientific.ts','./scientific.js'],['./workflow.ts','./snapshot-io.js'],['./agent-knowledge.ts','./agent-knowledge.js'],
  [/process\.env\.JINSHA_AGENT_MODEL\s*\?\?\s*"[^"]+"/g,'"off"'],
])
await rm(join(output,'sw.js'),{force:true})
await save(join(output,'.nojekyll'),'')
const sourceFiles=['package.json','package-lock.json','scripts/export_web.mjs','scripts/project_release.mjs','server/archives.ts','server/evidence.ts','server/ecology.ts','server/assessment-integrity.ts','server/agent.ts','server/agent-analysis.ts','server/agent-cloud.ts','server/agent-knowledge.ts','server/agent-sources.ts','server/forecast-model.ts',
  'server/workflow-core.ts','server/field-core.ts','server/observation-csv.ts','server/climate-review-core.ts','server/climate-review-types.ts',
  ...(await readdir(join(workbench,'public-export'))).map(file=>'public-export/'+file),
  ...(await readdir(join(workbench,'src'),{withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>'src/'+entry.name)]
sourceFiles.push('server/assessment-review.ts','server/rain-reference.ts','public/remote-sensing/manifest.json','data/recovery/manifest.json','server/study-window.ts','server/agent-study.ts','server/annual-study.ts','scripts/recovery_grid.py','scripts/fetch_recovery.py',
  ...(await readdir(join(workbench,'server'))).filter(f=>/^recovery.*\.ts$/.test(f)).map(f=>'server/'+f))
sourceFiles.push('server/assessment-history.ts','server/period-assessment.ts','server/year-types.ts',...(await readdir(join(workbench,'public','nearby','v1'))).map(file=>'public/nearby/v1/'+file))
sourceFiles.push('scripts/release_audit.mjs','scripts/site_cache.mjs','server/operations.ts','data/engineering/types.ts','index.html','vite.config.ts')
sourceFiles.push('server/agent-forest.ts')
sourceFiles.push('server/brief-facts.ts','server/ai-evidence.ts','server/ai-request.ts','server/claim-analysis.ts','server/trial-tools.ts',
  'worker/index.ts','worker/wrangler.toml','src/patrol/Patrol.tsx','src/patrol/study.ts','src/patrol/observations.json',
  'public/sw.js','src/data/station-snapshot-fallback.json',
  ...(await readdir(join(workbench,'public','trial'))).map(file=>'public/trial/'+file))
for(const font of ['public/fonts/NotoSansSC-Regular.woff2','public/fonts/NotoSansSC-Bold.woff2','public/fonts/NotoSansSC-Regular.ttf.gz']){
  if((await exists(join(workbench,font)))?.isFile())sourceFiles.push(font)
}
const sourceHashes=Object.fromEntries(await Promise.all(sourceFiles.map(async file=>[file,createHash('sha256').update(await readFile(join(workbench,file))).digest('hex')])))
const commit=spawnSync('git',['rev-parse','HEAD'],{cwd:workbench,encoding:'utf8'})
const recovery=await exportRecovery(data,saveJson,commit.status===0?commit.stdout.trim():null)
const boot=await startPublicSite()
console.log('Verified independent forest outcomes:',recovery)
const audit=await auditRelease(snapshot,{web:true})
const siteCache=await buildSiteCache(output,boot)
console.log('Versioned public cache:',siteCache)
console.log('Verified study years in published tables and compressed archives:',audit)
const status=spawnSync('git',['status','--porcelain','--','.'],{cwd:workbench,encoding:'utf8'})
await save(join(output,'RELEASE.json'),JSON.stringify({product:'金沙江生态研究工作台',studyWindow,windowId,recovery,version:(await readJson(join(workbench,'package.json'))).version,
  mode:'browser-workspace',audit,siteCache,builtAt:new Date().toISOString(),gitCommit:commit.status===0?commit.stdout.trim():null,
  sourceDirty:status.status===0?Boolean(status.stdout.trim()):null,sourceHashes},null,2))
await save(join(output,'SOURCES.txt'),['Satellite base: NASA EOSDIS GIBS, BlueMarble_ShadedRelief_Bathymetry (Visible Earth).',
  'AI assistance disclosure: interface and code developed with OpenAI Codex assistance; runtime Zhipu suggestions require human review. Original observations retain their stated data sources.',
  'Coverage: 97.6 E to 105.4 E; 25.9 N to 32.5 N. WMS Web Mercator subset; feathered edges.',
  'Relief: USGS SRTM / Mapzen Terrain Tiles, plus the project published Terrarium DEM.',
  'Soil: ISRIC SoilGrids v2.0, CC BY 4.0; land cover: ESA WorldCover v200, CC BY 4.0.',
  'HydroRIVERS: WWF and HydroSHEDS, open data terms. https://www.hydrosheds.org/products/hydrorivers',
  `Forest study: NASA ORNL DAAC MOD13Q1 & MCD12Q1 (sinusoidal grid), UCSB CHIRPS v2 via IRI, ${studyWindow.from}-${studyWindow.to}.`,
  'Per-batch URLs, hashes, reference frames, masks and methods: ./snapshot/recovery/catalog.json and individual run info.',
  'Additional data provenance and links: ./snapshot/api/catalog.json',
  'Near-view packages: ./nearby/v1/manifest.json; imagery mosaics and WebP encoding, elevation RGB samples unchanged.',
  'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0.',
  'Non-commercial research distribution: https://cloudless.eox.at/license-non-commercial',
].join('\n')+'\n')
console.log('Public browser workspace: '+output)
