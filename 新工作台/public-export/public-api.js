import {windowIssue,inStudyDate,inStudyYear} from './study-window.js'
import {ecologyHistory} from './assessment-history.js'
import { climateReconciliation, studyArchive, ledgerSeries, ecologyOptions, ecologyRsei, ecologyRseiSeries, ecologyRseiLayer, ecologyRseiPair, assessWithRevisions } from './ecology.js'
import { agentCapabilities,runEcologyAgent } from './agent.js'
import { searchProductSources } from './agent-knowledge.js'
import { abortable,readFile } from './snapshot-io.js'
import {unpackNetwork} from './display-network.js'
import {enableSiteCache} from './site-cache.js'
import { forecastUsable, snapshotLiveStatus } from './forecast-model.js'
import { createBrowserWorkflow } from './browser-workflow.js'
import { researchClimate } from './workflow-core.js'
import { createBrowserRecords } from './browser-records.js'

const address = new URL(/* @vite-ignore */ '../', import.meta.url)
const openingCache=new URLSearchParams(location.search).has('print')?Promise.resolve():enableSiteCache(address).catch(()=>{/* Storage is optional. */})
const dataRoot = new URL('snapshot/', address)
const apiRoot = new URL('snapshot/api/', address)
const originalFetch = window.fetch.bind(window)
const sourceData = 'source'
const newData = 'derived'
const staticApis = new Set(['dashboard','catalog','engineering','water-quality','flood/replay','live/observations'])
const geography = {
  '/api/layers/basin':'basin.geojson',
  '/api/layers/river-network':'river-network.geojson',
  '/api/layers/expanded-rivers':'expanded-rivers.geojson',
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {status,headers:{'Content-Type':'application/json; charset=utf-8'}})
}

const error = (message,status) => json({error:message},status)
const read = async path => {
  const data=JSON.parse(await readFile(path))
  if(path.startsWith('recovery/') || path.startsWith('derived/ecology/years/')){
    openingCache.then(keep=>keep?.(path)).catch(()=>{/* Rendering must not depend on storage. */})
  }
  return data
}
const workflow = createBrowserWorkflow(read)
const {fieldData,climateReviews} = createBrowserRecords(read,async ()=>(await climateReconciliation(sourceData)).records)
const dashboard = () => read('api/dashboard.json')
const apiFile = (path, signal) => originalFetch(new URL(path+'.json',apiRoot),{signal})
const publicFile = path => new URL(path,address).href
async function publicStatus() {
  const [status,summary]=await Promise.all([read('api/live/status.json'),read('api/live/forecast-summary.json').catch(error=>{
    if(error?.code==='ENOENT')return null
    throw error
  })])
  return snapshotLiveStatus(status,summary)
}

function replaceMapPaths(value) {
  if (typeof value === 'string') {
    const url = value.split('?',1)[0]
    // The release audit verifies this is the same unrounded map boundary
    // used by the assessment. Reuse it across the two views.
    if(url==='/api/layers/basin')return publicFile('snapshot/source/basin/jinsha_basin.geojson')
    if (Object.hasOwn(geography,url)) return publicFile('snapshot/map/'+geography[url])
    if (value.startsWith('/assets/source/')) return address.href+value.slice(1)
    return value
  }
  if (Array.isArray(value)) return value.map(replaceMapPaths)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replaceMapPaths(item)]))
}

function splitCsv(line) {
  const fields = []
  let field = '', quoted = false
  for (let i=0;i<line.length;i++) {
    const next=line[i]
    if (next==='"') {
      if (quoted && line[i+1]==='"') { field+='"'; i++ }
      else quoted=!quoted
    } else if (next===',' && !quoted) { fields.push(field); field='' }
    else field+=next
  }
  fields.push(field)
  return fields
}

async function archivePage(id, params, signal) {
  const catalog = await read('api/catalog.json')
  const archive = catalog.datasets.find(item=>item.id===id && item.queryable)
  if (!archive) return error('未找到数据集',404)
  const limit = Number(params.get('limit') ?? 24)
  const offset = Number(params.get('offset') ?? 0)
  const year = params.get('year') || ''
  const query = (params.get('q') || '').trim().toLowerCase().slice(0,120)
  if (!Number.isInteger(limit) || limit<1 || limit>100 || !Number.isInteger(offset) || offset<0 || offset>1000000
    || year && !/^\d{4}$/.test(year)) return error('请检查年份或分页参数',400)
  const response = await originalFetch(new URL('archives/'+id+'.csv.gz',dataRoot),{signal})
  if (!response.ok || !response.body) return error('离线快照未包含该数据包',503)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream())
  const reader = stream.getReader()
  let fragment='', columns = [], dateIndex=-1, matches=0
  const rows=[]
  try {
    for (;;) {
      const {done,value} = await reader.read()
      const pieces = (fragment+(value ?? '')).split('\n')
      fragment = done ? '' : pieces.pop()
      for (const raw of pieces) {
        signal?.throwIfAborted()
        const line=raw.replace(/\r$/,'')
        if (!columns.length) {
          columns=splitCsv(line.replace(/^\uFEFF/,''))
          dateIndex=columns.findIndex(column=>['date','year','month'].includes(column.toLowerCase()))
          continue
        }
        if (!line || query && !line.toLowerCase().includes(query)) continue
        const row=splitCsv(line)
        if (row.length!==columns.length || dateIndex>=0&&!inStudyDate(row[dateIndex]))continue
        if (year && (dateIndex<0 ? String(archive.startYear)!==year : row[dateIndex].slice(0,4)!==year))continue
        if (matches++<offset) continue
        if (rows.length===limit) return json({archive,columns,rows,nextOffset:offset+limit})
        rows.push(row)
      }
      if (done) return json({archive,columns,rows,nextOffset:null})
    }
  } finally {
    await reader.cancel().catch(()=>{})
  }
}

async function readScience(basin) {
  const source = await read('api/scientific.json')
  if (!basin) return json(source)
  const available = source.basins.find(item=>item.id===basin)
  if (!available) return error('该范围没有可用的土壤档案',404)
  const profiles = await read('derived/scientific/profiles.json')
  return json({...source,scope:{kind:'subbasin',id:basin},profiles:profiles.subbasins[basin]})
}

async function browserAgent(body,signal) {
  if (typeof body?.prompt!=='string' || !body.prompt.trim() || body.prompt.length>700) return error('请使用 1–700 个字符输入问题',400)
  const { stations } = await dashboard()
  const {overrides,revision}=await workflow.snapshot()
  const reply = await runEcologyAgent(body,{sourceData,newData,stations,signal,overrides,publicMode:true,readStatus:publicStatus,
    readHistory:()=>ecologyHistory(sourceData,new URLSearchParams(),revision,overrides),
    recovery:async()=>(await import('./recovery-reader.js')).snapshotRecovery(read,signal),
    readAnnual:async(q,ledger)=>{
      const archive=await studyArchive(sourceData,q)
      const {stationSeries,revision}=await workflow.snapshot()
      const climate=ledger?await ledgerSeries(sourceData):researchClimate(await workflow.sources(),stationSeries,revision)
      return {...archive,climate}
    },readKnowledge:async prompt=>searchProductSources(prompt,await read('api/agent-sources.json'))})
  if(reply.action?.type==='refreshData')return json({...reply,answer:'此网址尚未连接在线采集服务，当前资料来自发布快照。数据修正、核查和现场导入可以直接在本网页完成。'})
  const evidence = reply.evidence.map(item=>{
    if (item.url==='/api/catalog') return {...item,url:publicFile('snapshot/api/catalog.json')}
    if(item.url?.startsWith('/api/ecology/assess?')){
      const params=new URL(item.url,location.origin).searchParams
      return {...item,url:'?scene=ecology&'+params}
    }
    if (item.url?.startsWith('/api/')) {
      const {url,...localEvidence} = item
      return localEvidence
    }
    return item
  })
  return json({...reply,evidence})
}

async function route(url, method, body, signal) {
  const key=url.pathname.slice('/api/'.length)
  const params=url.searchParams
  const issue=windowIssue(params) ?? (body?windowIssue(body):null)
  if(issue)return json(issue,422)
  if(key.startsWith('recovery/')){
    const {recoverySnapshotRoute}=await import('./recovery-reader.js')
    return json(await recoverySnapshotRoute(read,signal,key.slice('recovery/'.length),params,body))
  }
  if(key==='agent/capabilities') return json({...agentCapabilities,model:'off',mode:'browser-workspace'})
  if (method==='POST' && key==='ecology/agent') return browserAgent(body,signal)
  if (method==='POST') {
    if(key==='ecology/amendments/preview')return json(await workflow.preview(body))
    if(key==='ecology/amendments')return json(await workflow.commit(body),201)
    const revert=/^ecology\/amendments\/(\d+)\/revert$/.exec(key)
    if(revert)return json(await workflow.revert(Number(revert[1]),body))
    if(key==='ecology/climate-reviews')return json(await climateReviews.append(body),201)
    if(key==='field-data/preview')return json(await fieldData.preview(body.csv))
    if(key==='field-data/imports')return json(await fieldData.commit(body),201)
    if(key==='live/refresh' || key.startsWith('remote-sensing/'))return error('此网址尚未连接在线后台服务，无法运行采集或新增遥感处理。',503)
  }
  if (method!=='GET' && method!=='HEAD') return error('不支持该操作',405)
  if (key==='dashboard') {
    const data = await dashboard()
    return json({...data,map:replaceMapPaths(data.map)})
  }
  // Live snapshots are deliberately excluded from the offline cache. Allow the
  // normal retry handlers to re-check them when the connection returns.
  if(key.startsWith('live/')&&navigator.onLine===false)return error('网络已断开，暂时无法核对最新资料。',503)
  if(key==='live/status') {
    return json(await publicStatus())
  }
  if(key==='live/forecast') {
    const value=await read('api/live/forecast.json')
    const snapshot=params.get('batch') && params.get('batch')!==value.snapshot?.id ? null : value.snapshot
    const usable=!!snapshot && forecastUsable(snapshot)
    const sourceStatus=(await publicStatus()).sources.find(source=>source.id==='forecast')
    return json({...value,snapshot,usable,sourceStatus})
  }
  if (staticApis.has(key)) return apiFile(key,signal)
  if (key==='remote-sensing') return originalFetch(new URL('remote-sensing/manifest.json',address),{signal})
  if (key==='health') return json({ok:true,service:'jinsha-workbench',engine:'browser',mode:'browser-workspace'})
  if (params.get('detail')==='display' && (key==='layers/basin'||key==='layers/river-network')) {
    return json(unpackNetwork(await read('map/display/'+key.slice('layers/'.length)+'.json')))
  }
  if (Object.hasOwn(geography,url.pathname)) return originalFetch(replaceMapPaths(url.pathname),{signal})
  if (key==='ecology/options') return json(await ecologyOptions(sourceData))
  if (key==='ecology/history'){
    const base=params.has('baseYear')?Number(params.get('baseYear')):null
    if(base!==null&&!inStudyYear(base))return error('对照年份超出研究窗口',422)
    const {revision,overrides}=await workflow.snapshot()
    if(revision===0)return json(await read('derived/ecology/years/'+(base??'previous')+'.json'))
    return json(await ecologyHistory(sourceData,params,revision,overrides))
  }
  if (key==='ecology/climate-reconciliation') return json(await climateReconciliation(sourceData))
  if (key==='ecology/climate-reviews') return json(await climateReviews.list())
  if (key==='ecology/assess') {
    const {overrides}=await workflow.snapshot()
    return json(await assessWithRevisions(sourceData,params,overrides))
  }
  if (key==='ecology/rsei') return json(await ecologyRsei(sourceData,newData,params.get('scope') ?? 'basin'))
  if (key==='layers/rsei') return json(await ecologyRseiLayer(newData,Number(params.get('year')),params.get('mask') ?? 'common'))
  if (key==='layers/rsei-pair') return json(await ecologyRseiPair(newData,Number(params.get('startYear')),Number(params.get('endYear')),params.get('mask') ?? 'pair'))
  if (key==='ecology/amendments') return json(await workflow.list())
  if (key==='field-data') return json(await fieldData.list())
  if (key==='scientific') return readScience(params.get('basin'))
  if (key==='flood/series') {
    const year=params.get('year') || ''
    const id=params.get('station') || ''
    if (!id || !/^\d{4}$/.test(year)) return error('请提供站点和四位年份',400)
    const metadata=await read('api/flood/replay.json')
    const index=metadata.stations.findIndex(station=>station.id===id)
    if (index<0) return error('未找到该站点的日流量档案',404)
    const response=await originalFetch(new URL('derived/flood/glofas-daily.json.gz',dataRoot),{signal})
    if (!response.ok || !response.body) return error('离线快照未包含日流量档案',503)
    const unzipped = new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
    const grids=await unzipped.json()
    const { time, river_discharge }=grids[index].daily
    const rows=time.flatMap((date,i)=>date.startsWith(year+'-') ? [{date,value:river_discharge[i]}] : [])
    return json({station:metadata.stations[index],year:Number(year),source:metadata.source,sourceUrl:metadata.sourceUrl,unit:'m³/s',rows})
  }
  if (key==='stations') {
    const data = await dashboard()
    const query=(params.get('q') || '').trim().toLowerCase()
    return json({stations:data.stations.filter(row=>!query || [row.name,row.en,row.id,row.zone].some(value=>value?.toLowerCase().includes(query)))})
  }
  if (key==='series') {
    const lookup=await read('api/series.json')
    const slot=(params.get('station') || '').trim().toLowerCase()+'|'+(params.get('metric') || 'ndvi').trim().toLowerCase()
    const series=lookup[slot]
    const from=params.get('from'), to=params.get('to')
    if ([from,to].some(year=>year!=null && !/^\d{4}$/.test(year)) || from&&to&&Number(from)>Number(to)) return error('无效的年份区间',400)
    if (!series) return error('未找到时序或站点',404)
    let resolved=series.metric==='rsei'?{...series,...await ecologyRseiSeries(sourceData,newData,params.get('station')?'station:'+params.get('station'):params.get('scope') ?? (params.has('bbox')?'bbox':'basin'))}:series
    if(params.get('station') && ['temperature','precipitation'].includes(series.metric)) {
      const {stationSeries}=await workflow.snapshot()
      const amendments=stationSeries(params.get('station').trim().toLowerCase(),series.metric)
      if(amendments.size) {
        const values=new Map(resolved.values.map(row=>[row.year,row.value]))
        for(const [year,value] of amendments)values.set(year,value)
        resolved={...resolved,source:resolved.source+' · 工作台修正档案',values:[...values].map(([year,value])=>({year,value})).sort((a,b)=>a.year-b.year)}
      }
    }
    return json({...resolved,values:resolved.values.filter(row=>inStudyYear(row.year) && (!from||row.year>=Number(from))&&(!to||row.year<=Number(to)))})
  }
  if (key==='climate/months') {
    const year=params.get('year') || ''
    if (!/^\d{4}$/.test(year)) return error('请输入四位年份',400)
    const {stations}=await dashboard()
    const id=params.get('station') || ''
    const station=stations.find(row=>row.id===id)
    if (id&&!station) return error('未找到站点',404)
    const scope=station?.name || '流域面平均'
    const records=await read('source/climate_monthly.json')
    const rows=records.filter(row=>row.station===scope&&row.year===Number(year))
      .sort((a,b)=>a.month-b.month).map(row=>({month:row.month,value:row.precip_mm}))
    return json({rows,scope,source:'NASA POWER · MERRA-2',unit:'mm'})
  }
  if (key==='monitoring/climate-series') {
    const source=params.get('source') ?? 'annual'
    if(source==='ledger')return json(await ledgerSeries(sourceData))
    if(source!=='annual')return error('请选择年度档案或台账档案',422)
    const [data,{stationSeries,revision}]=await Promise.all([workflow.sources(),workflow.snapshot()])
    return json(researchClimate(data,stationSeries,revision))
  }
  if (key==='monitoring/annual') {
    const metric=params.get('metric') || 'ndvi',year=Number(params.get('year'))
    if (!Number.isInteger(year) || year<1900 || year>2100 || !['ndvi','temperature','precipitation','evapotranspiration','forest','eei','carbon','water','habitat','risk'].includes(metric)) return error('请选择有效的年度和监测指标',400)
    const {stations}=await dashboard()
    const {overrides,stationSeries}=await workflow.snapshot()
    const assessment=['eei','carbon','water','habitat','risk'].includes(metric)?await assessWithRevisions(sourceData,new URLSearchParams({scope:'basin',year:String(year),scenario:'baseline'}),overrides):null
    const lookup=!assessment && metric!=='forest'?await read('api/series.json'):null
    const values=Object.fromEntries(stations.map(station=>{
      const forest=station.cover?.['林地']
      let value=assessment?assessment.stations.find(row=>row.id===station.id)?.metrics[metric]:metric==='forest'?typeof forest==='number'?forest<=1?forest*100:forest:null:lookup[station.id.toLowerCase()+'|'+metric]?.values.find(row=>row.year===year)?.value
      if(['temperature','precipitation'].includes(metric))value=stationSeries(station.id,metric).get(year) ?? value
      return [station.id,typeof value==='number' && Number.isFinite(value)?value:null]
    }))
    return json({year,metric,values,source:assessment?'jinsha-legacy-ecology-v1 · 同年基准经验评估':metric==='forest'?'站点土地覆盖台账 · 固定背景':metric==='ndvi'?'MODIS MOD13Q1 · 站点缓冲区':'NASA POWER MERRA-2 · 年度档案（含已确认修正）'})
  }
  if (key==='layers/ndvi') {
    const year=params.get('year') || ''
    if (!/^\d{4}$/.test(year) || Number(year)<1000) return error('请选择 NDVI 档案年份',400)
    const [{ stations }, { ndvi }]=await Promise.all([dashboard(),read('source/gee/annual.json')])
    const values=Object.fromEntries(stations.flatMap(station=>{
      const point=ndvi[station.name]?.find(([label])=>Number(label)===Number(year))
      return Number.isFinite(point?.[1]) ? [[station.id,point[1]]] : []
    }))
    return json({year:Number(year),values,source:'MODIS MOD13Q1 · 站点缓冲区'})
  }
  const archive=/^archives\/([a-zA-Z0-9_-]+)$/.exec(key)
  if (archive) return archivePage(archive[1],params,signal)
  return error('此公开数据快照没有该接口',404)
}

window.fetch = async (input, init) => {
  const url=new URL(input instanceof Request ? input.url : input,document.baseURI)
  if (url.origin!==location.origin || !url.pathname.startsWith('/api/')) return originalFetch(input,init)
  const method=(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const signal=init?.signal ?? (input instanceof Request ? input.signal : undefined)
  try {
    signal?.throwIfAborted()
    const raw=method==='POST' ? (typeof init?.body==='string'?init.body:input instanceof Request?await input.clone().text():'{}') : null
    if(raw && new TextEncoder().encode(raw).byteLength>16384)return error('提交内容过长',413)
    const body=raw?JSON.parse(raw):null
    if(method==='POST' && (!body || typeof body!=='object' || Array.isArray(body)))return error('需要一个 JSON 对象',400)
    const response=await abortable(route(url,method,body,signal),signal)
    signal?.throwIfAborted()
    return method==='HEAD' ? new Response(null,{status:response.status,headers:response.headers}) : response
  } catch (failure) {
    signal?.throwIfAborted()
    return failure instanceof SyntaxError ? error('请求格式不正确',400)
      : failure.status ? json({error:failure.message,code:failure.code},failure.status) : error('当前处于离线快照，该资料未在本地缓存',503)
  }
}
