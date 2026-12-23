import {createHash} from 'node:crypto'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {studyWindow,studyYears} from '../server/study-window.ts'
import {defaultMeeting,firstEvidenceCell} from '../src/recovery-entry.ts'

const digest=bytes=>createHash('sha256').update(bytes).digest('base64')

// Native preload links do not execute off-screen React modules or install
// their styles. Do not block the first render on unrelated screens.
function prime(pages,first,last,meeting) {
  const seen=new Set([...document.querySelectorAll('link[href]')].map(link=>link.href))
  const prepare=key=>{
    if(!Object.hasOwn(pages,key))return
    for(const path of pages[key]){
      const link=document.createElement('link')
      link.href='./'+path
      if(seen.has(link.href))continue
      seen.add(link.href)
      const css=path.endsWith('.css')
      link.rel=css?'preload':'modulepreload'
      if(css)link.as='style'
      link.crossOrigin='anonymous'
      document.head.append(link)
    }
  }
  const q=new URLSearchParams(location.search)
  const scene=q.get('scene')||'dashboard'
  const home=!['board','boardMetric','remote','study','station','year','plan','drop','scope','budget','mode','pane','runId'].some(k=>q.has(k))
  const study=q.has('board')?q.get('board')==='study':!q.has('boardMetric')&&!q.has('remote')
  const start=scene!=='dashboard'?scene:home?'meeting':!study?'board':q.get('mode')==='recovery'?q.get('pane')||'map':'annual'
  prepare(start)
  // Start the default dataset alongside the app. Never turn an unchecked
  // value from the address bar into a preload URL.
  const preload=(path,priority='auto')=>{
    const link=document.createElement('link')
    link.rel='preload'
    link.as='fetch'
    link.fetchPriority=priority
    link.href='./snapshot/'+path+'.json'
    link.crossOrigin='anonymous'
    document.head.append(link)
  }
  preload('api/dashboard')
  const lowBandwidth=navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType)
  if(start==='meeting'&&meeting&&(!q.has('runId')||q.get('runId')===meeting.runId)){
    const root='recovery/runs/'+meeting.runId+'/'
    preload(root+'info')
    preload(root+'cells')
    if(!lowBandwidth)preload('recovery/'+meeting.area+'/terrain','low')
  }
  if(start==='engineering'||start==='dispatch')preload('api/engineering')
  if(start==='flood')preload('api/flood/replay')
  if(start==='years'){
    const mode=q.get('trendMode')||(q.get('trendStation')?'previous':'difference')
    const base=Number(q.get('trendBase'))
    const ref=Number.isInteger(base)&&base>=first&&base<=last?base:first
    preload('derived/ecology/years/'+(mode==='pair'||mode==='difference'?ref:'previous'))
    // Request only the visible 2D map, behind the table and page modules.
    if(!lowBandwidth){
      preload('map/display/basin','low')
      preload('map/display/river-network','low')
    }
  }
  if(['meeting','years','map','events','groups','validation','reviews','report'].includes(start))preload('recovery/catalog')
  const intent=event=>{
    const key=event.target.closest?.('[data-scene-target]')?.dataset.sceneTarget
    if(key&&!navigator.connection?.saveData)prepare(key)
  }
  document.addEventListener('pointerover',intent,{passive:true})
  document.addEventListener('focusin',intent)
}

function include(manifest,files,name){
  const item=manifest[name]
  if(!item)throw Error('Missing page module '+name)
  if(files.has(item.file))return
  files.add(item.file)
  for(const file of item.css??[])files.add(file)
  for(const part of item.imports??[])include(manifest,files,part)
}

export async function pageHints(output){
  const manifest=JSON.parse(await readFile(join(output,'.vite/manifest.json'),'utf8'))
  const common=new Set()
  for(const [key,item] of Object.entries(manifest))if(item.isEntry)include(manifest,common,key)
  const page=(...modules)=>{
    const files=new Set(common)
    for(const mod of modules)include(manifest,files,'src/'+mod+'.tsx')
    return [...files].filter(path=>!common.has(path))
  }
  const years=page('RecoveryWorkspace','YearExplorer')
  const study=page('RecoveryWorkspace','RecoveryStudies')
  const center=page('ResearchCenter')
  const operations=page('operations')
  const quality=page('QualityResponse')
  const routes={overview:page('MonitoringOverview'),ecology:page('AnalysisWorkspace','EcologyPane'),
    engineering:operations,dispatch:operations,quality,emergency:quality,flood:page('FloodPane'),
    warning:page('WarningPane'),forecast:page('AnalysisWorkspace','ForecastPane'),
    methods:center,results:center,board:page('EcologicalDashboard'),annual:page('EcologicalDashboard','StudyWorkspace'),dashboard:years,years,
    meeting:page('RecoveryWorkspace','Meeting'),map:page('RecoveryWorkspace','RecoveryCharts'),events:study,groups:study,validation:study,
    reviews:page('RecoveryWorkspace','FieldReview'),report:page('RecoveryWorkspace','RecoveryReport')}
  const catalog=JSON.parse(await readFile(join(output,'snapshot/recovery/catalog.json'),'utf8'))
  const meeting=defaultMeeting(catalog)
  const entry=meeting?{runId:meeting.runId,area:meeting.area}:null
  return '<script>('+prime.toString()+')('+JSON.stringify(routes)+','+studyWindow.from+','+studyWindow.to+','+JSON.stringify(entry)+')</script>'
}

// This allowlist covers static public files only. The dynamic API, browser
// records, live feeds, tiles and user downloads never enter the site cache.
export async function buildSiteCache(output,boot) {
  const read=file=>readFile(join(output,file))
  const manifest=JSON.parse(await read('.vite/manifest.json'))
  const files=new Set(['index.html',boot])
  const collect=name=>include(manifest,files,name)
  for(const [key,item] of Object.entries(manifest))if(item.isEntry)collect(key)
  for(const page of ['RecoveryWorkspace','Meeting','YearExplorer'])collect('src/'+page+'.tsx')
  const initial=Array.from(files)
  const data=[
    'api/dashboard.json','recovery/catalog.json','derived/ecology/years/'+studyWindow.from+'.json',
    'map/display/basin.json','map/display/river-network.json','derived/ecology/years/previous.json'
  ]
  const catalog=JSON.parse(await read('snapshot/recovery/catalog.json'))
  const runFiles=id=>['info','cells','validation'].map(part=>'recovery/runs/'+id+'/'+part+'.json')
  const addData=paths=>paths.forEach(p=>files.add('snapshot/'+p))
  const meeting=defaultMeeting(catalog)
  // Store the initial meeting's actual evidence before connectivity is lost.
  // Its area, rain rule and declining cells need not match the map's default run.
  if(!meeting)throw Error('Missing evidence meeting')
  const evidence={runId:meeting.runId,raw:[],results:[],required:[]}
  {
    const paths=runFiles(meeting.runId)
    const {spec}=JSON.parse(await read('snapshot/'+paths[0]))
    const {cells}=JSON.parse(await read('snapshot/'+paths[1]))
    const folder='recovery/'+spec.area+'/'
    const raw=cells.filter(c=>c.decline!==null).map(c=>folder+c.id+'.json')
    if(!raw.length)throw Error('Empty evidence roster')
    evidence.raw=raw.map(p=>'snapshot/'+p)
    evidence.results=['recovery/catalog.json',...paths.slice(0,2)].map(p=>'snapshot/'+p)
    addData([...paths,folder+'terrain.json',folder+spec.rain+'.json',...raw])
  }
  addData(['api/agent-sources.json'])
  addData(data)
  files.add('assets/source/context-relief.webp')
  for(const page of ['MonitoringOverview','AnalysisWorkspace','EcologyPane','AgentWindow','ResearchCenter','EcologicalDashboard',
    'RecoveryStudies','FieldReview','RecoveryReport','RecoveryCharts'])collect('src/'+page+'.tsx')
  const {area,defaultRun}=catalog.areas[0]
  const trial=runFiles(defaultRun)
  const {spec}=JSON.parse(await read('snapshot/'+trial[0]))
  const {cells}=JSON.parse(await read('snapshot/'+trial[1]))
  const selected=firstEvidenceCell(cells)
  addData([...trial,'recovery/holdouts.json','recovery/'+area+'/terrain.json','recovery/'+area+'/'+spec.rain+'.json',
    'api/series.json','api/catalog.json','api/scientific.json','derived/scientific/profiles.json','derived/ecology/rsei-support.json',
    'source/stations.json','source/climate.json','source/climate_annual.json','source/climate_monthly.json',
    'source/gee/annual.json','source/rain-reference.json','source/basin/jinsha_basin.geojson','source/rsei/rsei_all.json',
    'api/engineering.json','api/water-quality.json','api/flood/replay.json','derived/flood/glofas-daily.json.gz'])
  if(selected)addData(['recovery/'+area+'/'+selected.id+'.json'])
  files.add('remote-sensing/manifest.json')
  const priority=Array.from(files)
  const contours=[]
  for(const name of (await readdir(join(output,'assets'))).sort()){
    if(/\.(?:js|mjs|css)$/.test(name))files.add('assets/'+name)
    if(/^(?:2019-03-29|2021-03-28|2022-03-28|2025-03-27)-.+\.webp$/.test(name))files.add('assets/'+name)
    if(/^contours-[a-z]+-.+\.json$/.test(name))contours.push('assets/'+name)
  }
  for(const path of contours)if(path.startsWith('assets/contours-'+meeting.area+'-'))files.add(path)
  const warm=Array.from(files).filter(path=>!/(?:html2canvas|maplibre|\.worker[-.])/i.test(path))
  evidence.required=warm.filter(path=>path==='index.html'||path===boot||/^assets\/.*\.(js|css)$/.test(path)||
    /^assets\/(?:2019-03-29|2021-03-28|2022-03-28|2025-03-27)-.+\.webp$/.test(path)||
    path==='snapshot/api/dashboard.json'||path==='snapshot/api/agent-sources.json'||path==='snapshot/source/stations.json'||
    path.startsWith('snapshot/recovery/')&&!path.endsWith('/validation.json')&&!path.includes('holdouts')&&
      (path.startsWith('snapshot/recovery/'+meeting.area+'/')||evidence.results.includes(path)))
  // Fetch shared map backgrounds and small previews only on fast
  // connections after the main views. This does not start WebGL.
  const renderer=Array.from(files).filter(path=>/maplibre|jspdf|html2canvas/i.test(path))
  renderer.push('snapshot/map/river-network.geojson','snapshot/map/expanded-rivers.geojson','assets/source/blue-marble.webp')
  const remote=JSON.parse(await read('remote-sensing/manifest.json'))
  for(const {result} of remote.areas){
    if(/^[a-f0-9-]{36}$/.test(result?.artifactId))renderer.push('remote-sensing/'+result.artifactId+'/preview.png')
  }
  renderer.forEach(path=>files.add(path))
  // Explicitly selected heavy panels and trials are retained on first use.
  for(const path of contours)files.add(path)
  addData(studyYears.map(base=>'derived/ecology/years/'+base+'.json'))
  for(const {area,choices} of catalog.areas){
    for(const choice of choices)addData(runFiles(choice.runId))
    const folder='recovery/'+area+'/'
    const layers=await readdir(join(output,'snapshot',folder))
    addData(layers.filter(file=>/^(?:R\d\dC\d\d|terrain|p15|p20|p25|prior|three)\.json$/.test(file)).sort().map(file=>folder+file))
  }
  addData(['map/basin.geojson','map/river-network.geojson','map/expanded-rivers.geojson'])
  const hashes={},paths=Array.from(files)
  for(let i=0;i<paths.length;i+=32){
    const batch=await Promise.all(paths.slice(i,i+32).map(async path=>[path,'sha256-'+digest(await read(path))]))
    Object.assign(hashes,Object.fromEntries(batch))
  }
  const code=await readFile(new URL('../public-export/site-worker.js',import.meta.url),'utf8')
  const version=digest(JSON.stringify({hashes,warm,renderer,evidence,code})).slice(0,20)
  const config=JSON.stringify({version,boot,hashes,warm,renderer,evidence})
  await writeFile(join(output,'site-worker.js'),'const site='+config+';\n'+code)
  return {version,initial:initial.length,priority:priority.length,warm:warm.length,renderer:renderer.length,eligible:files.size}
}
