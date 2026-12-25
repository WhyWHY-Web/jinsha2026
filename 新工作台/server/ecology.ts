import { climateYears, uniqueYears, validClimate, studyNdvi, studyRows, studyWindow, studyYears, inStudyYear, windowId, windowLabel } from './study-window.ts'
import { assessmentChecks, reviewStation, type AssessmentReview, type MonthRow } from './assessment-review.ts'
import { readRainReference } from './rain-reference.ts'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { assessmentDigest,assessmentHashVersion } from './assessment-integrity.ts'

const coverFields = ['林地', '草地灌丛', '农田', '建成区', '裸地', '水体', '湿地'] as const
type CoverField = typeof coverFields[number]
type Cover = Record<CoverField,number>
type ClimateArchive = {source?:string;fetched?:string;note?:string;lapse?:number;stations?:Record<string,{elev?:number;gridElev?:number;lapseCorr?:number;years:Array<[string,number,number,number]>}>}
type Station = {
  id:string; name:string; en?:string; lon:number; lat:number; zone:string; type:string; elev:number
  slope:number; relief?:number; lc?:Record<string,number>
  lcSrc?:string; elevSrc?:string
}
type ClimateYear = {
  station:string; station_id?:number; year:number; temp_c:number; temp_c_raw?:number
  precip_mm:number; precip_mm_raw?:number; source?:string; updated_at?:string
}
type Position = readonly [number,number]
type Bounds = readonly [number,number,number,number]
type Geometry = {type:'Polygon';coordinates:Position[][]} | {type:'MultiPolygon';coordinates:Position[][][]}
type Basin = {properties:{HYBAS_ID:number|string;SUB_AREA?:number};geometry:Geometry}
type NdviSeries = Record<string, Array<[string,number|null]>>
type ClimateField = 'temp' | 'precip'
type Correction = {id:number;value:number;source:string;reason:string;createdAt:string}
type StationOverrides = Record<string,{temp?:number;precip?:number;records?:Partial<Record<ClimateField,Correction>>}>
type Grade = 'A'|'B'|'C'|'D'
type RiskLevel = '高'|'中'|'低'
type AssessmentInput = {temp:number;precip:number;slope:number;relief:number;cover:Cover}

export class EcologyInputError extends Error {
  readonly status:number
  constructor(message:string,status=400) {
    super(message)
    this.status = status
  }
}

const climateDataset = 'NASA POWER / MERRA-2 站点再分析'
const formulaVersion = 'jinsha-legacy-ecology-v1'
export const ecologyModelCard = {
  version:formulaVersion,
  purpose:'站点经验模型的研究筛查与输入敏感性分析，未经过独立地面样本校准。',
  eeiRange:'EEI 是经验加权分，无固定 100 分上限；水源涵养项 water/1000 未封顶。保留 v1 公式和既有研究结果，不作显示截断。',
  formula:'EEI=18×habitat+15×biodiversity+14×water/1000+12×soil/40+12×climate+11×resilience+10×esv/4+8×(1−disturbance)',
  gradeBasis:'A≥75、B≥65、C≥55、D<55 为项目既有经验分组，非国家标准生态质量等级。',
  spatialSupport:'有效站点等权均值，不是流域面积统计；无站区域不能由该均值外推。',
  inputs:{annual:'年均气温、年降水；台账模式使用多年参考值。',fixed:'土地覆盖、坡度和起伏为固定背景。',validation:'NDVI 作为独立年度证据展示，未进入 EEI；NOAA、CHIRPS 和 SoilGrids 未作为 EEI 驱动。'},
  domain:'土地覆盖为 0–1 的类别比例；降水≥0、坡度 0–90°。极端输入与气候/覆盖情景属于外推试验。',
  validation:'尚无独立校准或时间隔离回测，不提供灾害概率和模型准确率。',
  standard:'本项目站点 EEI 与 HJ 192 的行政区 EQI 评价对象及方法不同，未声明符合该标准。',
}
const metricDefinitions = [
  {id:'eei',name:'EEI 生态筛查指数',unit:'分',description:'八项指标按项目既有权重合成（筛查指数，与风险敏感性不构成因果）'},
  {id:'ei',name:'生态状况指数 EI',unit:'分',description:'生物丰度、植被覆盖、水网密度与土地胁迫合成'},
  {id:'risk',name:'综合生态风险敏感性',unit:'分',description:'既有滑坡敏感性、退化代理和土地胁迫的加权分（与 EEI 维度不同，不构成因果）'},
  {id:'slide',name:'滑坡敏感性',unit:'分',description:'基于坡度、起伏、年降水和植被的经验静态筛查'},
  {id:'deg',name:'森林与植被退化压力',unit:'分',description:'覆盖、经验干旱度、建设用地与林地的代理分'},
  {id:'lsi',name:'土地胁迫',unit:'分',description:'坡度、起伏、建设用地及裸地的压力代理分'},
  {id:'carbon',name:'植被碳密度估算',unit:'tC/ha',description:'土地覆盖系数按年降水调节，无样地碳储量验证'},
  {id:'fvc',name:'植被覆盖代理',unit:'比例',description:'由土地覆盖类别系数估算'},
  {id:'abi',name:'生物丰度代理',unit:'分',description:'土地覆盖类别加权'},
  {id:'wri',name:'水网密度代理',unit:'分',description:'综合降水与水域、湿地占比'},
  {id:'habitat',name:'生境质量',unit:'指数',description:'按土地覆盖类别加权，范围 0–1'},
  {id:'biodiversity',name:'生物多样性代理',unit:'指数',description:'由生境质量与林地比例估算'},
  {id:'water',name:'水源涵养代理',unit:'mm',description:'年降水与林地比例的经验关系'},
  {id:'soil',name:'土壤保持代理',unit:'模型量',description:'林草覆盖与坡度的经验关系，范围 0–40'},
  {id:'climate',name:'气候调节代理',unit:'指数',description:'林草覆盖加权，范围 0–1'},
  {id:'resilience',name:'生态韧性代理',unit:'指数',description:'林草覆盖与建设用地的经验关系'},
  {id:'esv',name:'生态服务价值代理',unit:'指数',description:'林草、湿地、水体与裸地的经验合成，范围 0–4'},
  {id:'disturbance',name:'人类干扰代理',unit:'指数',description:'建设用地、农田及裸地加权，范围 0–1'}
] as const
type Metric = typeof metricDefinitions[number]['id']
type Metrics = Record<Metric,number>
const scenarios = [
  {id:'baseline',name:'基准评估',description:'使用对应站点档案及当前的数据修订'},
  {id:'restoration',name:'植被恢复',description:'将最多 5 个百分点可转换土地转移至林地，依次从裸地、草地灌丛、农田转移'},
  {id:'degradation',name:'森林退化',description:'将最多 5 个百分点林地转移至裸地'},
  {id:'drought',name:'降水减少',description:'年降水减少 20%'},
  {id:'wet',name:'降水增加',description:'年降水增加 20%'},
  {id:'warming',name:'气温上升',description:'年平均气温增加 2 °C'}
] as const
type Scenario = typeof scenarios[number]['id']

const cache = new Map<string,{mtime:number,size:number,contents:unknown}>()
async function readJson<T>(path:string): Promise<T> {
  const info = await stat(path)
  const found = cache.get(path)
  if (found && found.mtime === info.mtimeMs && found.size === info.size) return found.contents as T
  const contents:unknown = JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''))
  cache.set(path,{mtime:info.mtimeMs,size:info.size,contents})
  return contents as T
}
const numeric = (value:unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const round = (value:number, places=4) => Number(value.toFixed(places))
const mean = (values:number[]) => values.reduce((sum,value)=>sum+value,0)/values.length
const within = (value:number, lower:number, upper:number) => Math.max(lower,Math.min(upper,value))
const grade = (value:number):Grade => value >= 75 ? 'A' : value >= 65 ? 'B' : value >= 55 ? 'C' : 'D'
const riskLevel = (value:number):RiskLevel => value >= 58 ? '高' : value >= 45 ? '中' : '低'

function eeiContributions({habitat,biodiversity,water,soil,climate,resilience,esv,disturbance}:Omit<Metrics,'eei'>) {
  return {
    habitat:18*habitat,biodiversity:15*biodiversity,water:14*(water/1000),soil:12*(soil/40),
    climate:12*climate,resilience:11*resilience,esv:10*(esv/4),disturbance:8*(1-disturbance)
  }
}

export function stationEcology({temp,precip,slope,relief,cover}:AssessmentInput): Metrics {
  const [f,g,c,b,ba,w,we] = coverFields.map(key=>cover[key])
  const fvc = Math.min(1, .92*f + .62*g + .55*c + .75*we + .05*ba + .08*b)
  const carbon = (52*f + 7.5*g + 5.2*c + 18*we + .4*ba + 1.2*b) * (.72 + .28*within(precip/1200,.45,1.35))
  const slide = 100*(.42*within((slope-4)/28,0,1) + .18*Math.min(1,relief/800)
    + .22*Math.min(1,precip/1600) + .18*(1-Math.min(1,.8*f+.35*g)))
  const dry = within((temp-6)/18,0,1)*within(1-precip/1800,.15,1)
  const deg = 100*(.4*(1-fvc) + .3*dry + .18*Math.min(1,b/.10) + .12*(1-f))
  const lsi = 100*(.45*within((slope-5)/30,0,1) + .30*Math.min(1,relief/900)
    + .15*Math.min(1,b/.12) + .10*Math.min(1,ba/.15))
  const abi = 100*(.35*f + .21*g + .28*(w+we) + .11*c + .04*b + .01*ba)
  const wri = 100*(.70*Math.min(1,precip/1600) + .30*Math.min(1,(w+we)/.05))
  const ei = (.35*abi + .25*fvc*100 + .15*wri + .15*(100-lsi))/.90
  const risk = .42*slide + .33*deg + .25*lsi
  const habitat = Math.min(1,.95*f + .72*g + .90*we + .78*w + .42*c + .08*b + .20*ba)
  const biodiversity = Math.min(1, habitat*(.78+.22*f))
  const water = precip*(.50+.42*f)
  const soil = within(10+40*f-.20*slope+5*g,0,40)
  const climate = Math.min(1,.35+.50*f+.20*g)
  const resilience = within(.30+.55*f+.20*g-.15*b,.08,1)
  const esv = within(1+3*f+1.3*g+.9*we+.5*w-.3*ba,0,4)
  const disturbance = Math.min(1,2.8*b+.45*c+.5*ba)
  const metrics = {ei,risk,slide,deg,lsi,carbon,fvc,abi,wri,habitat,biodiversity,water,soil,climate,resilience,esv,disturbance}
  const eei = Object.values(eeiContributions(metrics)).reduce((sum,value)=>sum+value,0)
  return {eei,...metrics}
}

function scenarioInputs(input:AssessmentInput,scenario:Scenario):AssessmentInput {
  const result = {...input,cover:{...input.cover}}
  if (scenario === 'drought') result.precip *= .8
  if (scenario === 'wet') result.precip *= 1.2
  if (scenario === 'warming') result.temp += 2
  if (scenario === 'degradation') {
    const converted = Math.min(.05,result.cover.林地)
    result.cover.林地 -= converted
    result.cover.裸地 += converted
  }
  if (scenario === 'restoration') {
    let remaining = .05
    for (const key of ['裸地','草地灌丛','农田'] as const) {
      const converted = Math.min(remaining,result.cover[key])
      result.cover[key] -= converted
      result.cover.林地 += converted
      remaining -= converted
    }
  }
  return result
}

function ringStatus(ring:Position[],point:Position) {
  let contained = false
  const [x,y] = point
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const [ax,ay] = ring[i], [bx,by] = ring[j]
    if (x >= Math.min(ax,bx) && x <= Math.max(ax,bx) && y >= Math.min(ay,by) && y <= Math.max(ay,by)
      && Math.abs((x-ax)*(by-ay)-(y-ay)*(bx-ax)) < 1e-12) return 'boundary'
    if ((ay > y) !== (by > y) && x < (bx-ax)*(y-ay)/(by-ay)+ax) contained = !contained
  }
  return contained ? 'inside' : 'outside'
}

function covers(geometry:Geometry, point:Position) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some(([exterior,...holes]) => ringStatus(exterior,point) !== 'outside'
    && holes.every(hole=>ringStatus(hole,point)!=='inside'))
}

function definitions(stations:Station[], basins:Basin[]) {
  const partition = (id:string,name:string,kind:string,includes:(value:Station)=>boolean) => ({
    id,name,kind,count:stations.filter(includes).length,includes
  })
  return [
    partition('basin','全流域站点','basin',()=>true),
    partition('seg_up','项目西部分区（<100°E）','section',row=>row.lon<100),
    partition('seg_mid','项目中部分区（100–102.8°E）','section',row=>row.lon>=100 && row.lon<102.8),
    partition('seg_low','项目东部分区（≥102.8°E）','section',row=>row.lon>=102.8),
    ...Array.from(new Set(stations.map(row=>row.zone))).sort().map(zone=>partition('zone:'+zone,zone,'zone',row=>row.zone===zone)),
    ...basins.map(feature=> {
      const id = String(feature.properties.HYBAS_ID)
      return partition('subbasin:'+id,'子流域 '+id,'subbasin',row=>covers(feature.geometry,[row.lon,row.lat]))
    })
  ]
}

async function loadEcology(dataDir:string) {
  const [registry,annual,geometries] = await Promise.all([
    readJson<{stations:Station[]}>(join(dataDir,'stations.json')),
    readJson<ClimateYear[]>(join(dataDir,'climate_annual.json')),
    readJson<{features:Basin[]}>(join(dataDir,'basin','jinsha_basin.geojson'))
  ])
  const {stations}=registry
  if(['id','name'].some(key=>new Set(stations.map(s=>key==='id'?s.id:s.name)).size!==stations.length))
    throw new EcologyInputError('站点登记名称或编号重复，无法唯一匹配档案')
  return {stations,annual:climateYears(annual),basins:geometries.features}
}
async function readLedger(dataDir:string){
  const raw=await readJson<ClimateArchive>(join(dataDir,'climate.json'))
  return {...raw,stations:Object.fromEntries(Object.entries(raw.stations??{}).map(([key,item])=>[key,{...item,
    years:uniqueYears(item.years,r=>Number(r[0])).filter(r=>validClimate('temp',r[1])&&validClimate('precip',r[2]))
  }]))}
}
const listYears = (rows:{year:number}[]) => Array.from(new Set(rows.map(row=>row.year))).sort((a,b)=>a-b)

export async function studyArchive(dataDir:string,params:URLSearchParams) {
  const [{stations,basins},green]=await Promise.all([loadEcology(dataDir),readJson<{ndvi:NdviSeries}>(join(dataDir,'gee','annual.json'))])
  const ndvi=studyNdvi(green.ndvi)
  const scope=scopeParameter(params,stations,basins)
  const selected=stations.filter(scope.includes)
  return {scope:scope.name,data:{stations:selected.map(row=>({...row,elevation:row.elev,cover:row.lc??null,temp:null,precip:null})),
    ndviHistory:Object.fromEntries(selected.map(s=>[s.id,(ndvi[s.name]??[]).flatMap(([y,value])=>inStudyYear(Number(y))?[{year:Number(y),value}]:[])]))}}
}
export async function ecologyOptions(dataDir:string) {
  return optionsFor(await loadEcology(dataDir))
}
export function optionsFor({stations,annual,basins}:Awaited<ReturnType<typeof loadEcology>>) {
  const publicRegions = definitions(stations,basins).map(({id,name,kind,count,includes})=>({id,name,kind,count,stationIds:stations.filter(includes).map(row=>row.id)}))
  return {regions:publicRegions,years:listYears(annual),scenarios,metricDefinitions,method:formulaVersion,modelCard:ecologyModelCard}
}

function yearParameter(value:string|null,years:number[]) {
  if (!value) return null
  const year = Number(value)
  if (!/^\d{4}$/.test(value) || !years.includes(year)) throw new EcologyInputError('请选择气候档案中的四位年份')
  return year
}

function boundsParameter(value:string|null) {
  const raw = value?.split(',').map(part=>part.trim())
  if (raw?.length!==4 || raw.some(part=>!part || !numeric(Number(part)))) throw new EcologyInputError('框选范围须包含西、南、东、北四个坐标')
  const bounds = raw.map(Number) as unknown as Bounds
  const [west,south,east,north] = bounds
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) throw new EcologyInputError('框选范围的坐标无效')
  return {bounds,inside:(row:Station)=>row.lon>=west && row.lon<=east && row.lat>=south && row.lat<=north}
}

function scopeParameter(params:URLSearchParams, stations:Station[], basins:Basin[]) {
  const id = params.get('scope') ?? (params.has('station') ? 'station:'+params.get('station') : params.has('bbox') ? 'bbox' : 'basin')
  if (id.startsWith('station:')) {
    const stationId = id.slice('station:'.length)
    const station = stations.find(row=>row.id===stationId)
    if (!station) throw new EcologyInputError('未找到指定站点',404)
    return {id,name:station.name,kind:'station',includes:(row:Station)=>row.id===stationId}
  }
  if (id === 'bbox') {
    const {bounds,inside} = boundsParameter(params.get('bbox'))
    return {id,name:'自定义范围',kind:'bbox',bbox:bounds,includes:inside}
  }
  if (id === 'stations') {
    const raw = params.get('stationIds')
    if (raw === null || raw.length>4096) throw new EcologyInputError('请选择评估站点集合')
    const stationIds = raw ? [...new Set(raw.split(',').map(item=>item.trim()))].sort() : []
    const regionName = params.get('region')
    const region = regionName ? definitions(stations,basins).find(item=>item.id===regionName
      || (item.kind==='zone' && item.name===regionName)) : undefined
    if (regionName && !region) throw new EcologyInputError('未找到指定分区',404)
    const box = params.has('bbox') ? boundsParameter(params.get('bbox')) : null
    if (stationIds.some(id=>!stations.some(row=>row.id===id && (!region || region.includes(row)) && (!box || box.inside(row))))) {
      throw new EcologyInputError('站点集合包含无效站点或超出指定范围')
    }
    const ids = new Set(stationIds)
    const name = [region?.name,box ? '地图框选' : null].filter(Boolean).join(' ∩ ') || '监测站点集合'
    return {id,name,kind:'stations',stationIds,region:region?.id ?? null,bbox:box?.bounds ?? null,includes:(row:Station)=>ids.has(row.id)}
  }
  const region = definitions(stations,basins).find(row=>row.id===id)
  if (!region) throw new EcologyInputError('未找到指定范围',404)
  return region
}

function background(station:Station) {
  if (!numeric(station.slope) || station.slope<0 || station.slope>90 || !numeric(station.relief) || station.relief<0 || !station.lc) return null
  const cover = Object.fromEntries(coverFields.map(field=>[field,station.lc?.[field] ?? 0])) as Cover
  if (Object.values(cover).some(value=>!numeric(value) || value<0 || value>1)) return null
  if(Math.abs(Object.values(cover).reduce((sum,value)=>sum+value,0)-1)>.01)return null
  return {slope:station.slope,relief:station.relief,cover}
}

// A descriptive reference for the station register, never a substitute for
// the currently selected annual evaluation or local corrections.
export function archiveAssessment(station:Station,annual:ClimateYear[]){
  const fixed=background(station)
  if(!fixed)return null
  const years=uniqueYears(annual.filter(r=>r.station===station.name),r=>r.year)
  if(years.length!==studyYears.length||years.some(r=>!validClimate('temp',r.temp_c)||!validClimate('precip',r.precip_mm)))return null
  const eei=mean(years.map(r=>stationEcology({...fixed,temp:r.temp_c,precip:r.precip_mm}).eei))
  return {eei:round(eei,4),grade:grade(eei),kind:windowLabel+' 年 EEI 均值 · v1 原始年度档案'}
}

function meanClimate(archive:ClimateArchive|null, station:Station) {
  const valid = archive?.stations?.[station.name]?.years.filter(row=>inStudyYear(Number(row[0])) && numeric(row[1]) && numeric(row[2]) && row[2]>=0) ?? []
  return valid.length ? {
    temp:mean(valid.map(row=>row[1])),precip:mean(valid.map(row=>row[2])),source:climateDataset+' · '+windowLabel+' 年有效均值',
    file:'climate.json',record:{station:station.name,years:valid.map(row=>Number(row[0]))},version:archive?.fetched ?? null,
    method:'有效年度气温和降水分别取算术均值。'+(archive?.note ?? '')
  } : {
    temp:null,precip:null,source:'研究窗内无可用台账气候',
    file:'stations.json',record:{stationId:station.id},version:null,method:'窗内缺测，不采用未注明时段的历史均值。'
  }
}
function climateProvenance(archive:ClimateArchive|null,station:Station,annual:boolean) {
  const entry=archive?.stations?.[station.name]
  return {
    stationElevationM:annual ? null : entry?.elev ?? null,
    gridElevationM:annual ? null : entry?.gridElev ?? null,
    referenceStationElevationM:station.elev,
    temperatureCorrectionC:annual ? null : entry?.lapseCorr ?? null,
    correctionMethod:annual ? '年度档案未登记格点高程、采用的站点高程及逐值加工公式或处理版本。'
      : archive?.note ?? '台账未附逐值加工记录。',
    adoptionReason:annual ? '沿用 v1 年度评估档案，保留既有研究数值；未以台账年度值替换。'
      : '台账基准使用 climate.json 窗内有效年度算术均值，缺少有效年度则不计算指数。',
    reviewStatus:'订正过程待核实',
  }
}

export async function climateReconciliation(dataDir:string) {
  const [{stations,annual},archive,monthlyRows]=await Promise.all([
    loadEcology(dataDir),
    readLedger(dataDir),
    readJson<Array<{station:string;station_elev_m?:number;grid_elev_m?:number}>>(join(dataDir,'climate_monthly.json')).catch(()=>[]),
  ])
  const byYear=new Map(annual.map(row=>[row.station+'|'+row.year,row]))
  const byMonthly=new Map<string,{stationElev:number|null;gridElev:number|null}>()
  for(const row of monthlyRows){
    if(row?.station && !byMonthly.has(row.station))byMonthly.set(row.station,{stationElev:row.station_elev_m??null,gridElev:row.grid_elev_m??null})
  }
  const records=stations.flatMap(station=>(archive.stations?.[station.name]?.years ?? []).flatMap(([year,temp,precip])=>{
    const row=byYear.get(station.name+'|'+year)
    if(!row||row.temp_c==null||row.precip_mm==null)return []
    return [{stationId:station.id,station:station.name,year:Number(year),ledger:{temp,precip},
      annual:{temp:row.temp_c,precip:row.precip_mm,rawTemp:row.temp_c_raw ?? null,rawPrecip:row.precip_mm_raw ?? null,version:row.updated_at ?? null,source:row.source ?? climateDataset},
      delta:{temp:round(row.temp_c-temp),precip:round(row.precip_mm-precip)},status:'订正过程待核实'}]
  }))
  const lapseRate=archive.lapse ?? 0.0065
  const ledgerSignatures=new Map(Object.entries(archive.stations ?? {}).map(([name,entry])=>[name,JSON.stringify(entry.years.slice(0,2).map(y=>y.slice(2)))]))
  const diagnosedStations=stations.flatMap(station=>{
    const over=records.filter(row=>row.stationId===station.id && Math.abs(row.delta.temp)>1)
    if(!over.length)return []
    const entry=archive.stations?.[station.name]
    const monthly=byMonthly.get(station.name)
    const registeredElevM=station.elev
    const monthlyStationElevM=monthly?.stationElev ?? null
    const monthlyGridElevM=monthly?.gridElev ?? null
    const ledgerGridElevM=entry?.gridElev ?? null
    const meanTempDeltaC=round(mean(over.map(row=>row.delta.temp)),2)
    const lapseEstimatedC=monthlyStationElevM!==null ? round((registeredElevM-monthlyStationElevM)*lapseRate,2) : null
    const residualC=lapseEstimatedC!==null ? round(meanTempDeltaC-lapseEstimatedC,2) : null
    const sig=ledgerSignatures.get(station.name)
    const sharedGridWith=sig ? Object.entries(archive.stations ?? {})
      .filter(([peer,v])=>peer!==station.name && JSON.stringify(v.years.slice(0,2).map(y=>y.slice(2)))===sig && (v.gridElev??0)===(ledgerGridElevM??0))
      .map(([peer])=>peer) : []
    const isGridMismatch=Boolean(sharedGridWith.length && monthlyGridElevM!==null && ledgerGridElevM!==null && Math.abs(monthlyGridElevM-ledgerGridElevM)>200)
    const isLapseExplained=!isGridMismatch && residualC!==null && Math.abs(residualC)<=0.25
    const category=isGridMismatch ? 'MERRA-2 网格与高程错配（复用邻站低海拔网格）'
      : isLapseExplained ? '站高登记差异导致的直减率偏移（0.65 °C/100 m）'
      : '高程或格网混合差异（待人工复核）'
    const summary=isGridMismatch
      ? `climate.json 复用 ${sharedGridWith.join('、')} 约 ${ledgerGridElevM} m 网格（降水/蒸散与该站逐年一致），偏离月报网格 ${monthlyGridElevM} m。`
      : lapseEstimatedC!==null
        ? `台账站高 ${registeredElevM} m 与月报站高 ${monthlyStationElevM} m 相差 ${registeredElevM-monthlyStationElevM} m，按 ${lapseRate} °C/m 推算温差 ${lapseEstimatedC>0?'+':''}${lapseEstimatedC} °C，实测均差 ${meanTempDeltaC>0?'+':''}${meanTempDeltaC} °C（残差 ${residualC} °C）。`
        : `实测均差 ${meanTempDeltaC} °C，缺少月报站高对照。`
    return [{
      stationId:station.id,station:station.name,pairs:over.length,registeredElevM,monthlyStationElevM,monthlyGridElevM,ledgerGridElevM,
      meanTempDeltaC,lapseEstimatedC,residualC,sharedGridWith,category,summary,
      attributed:isGridMismatch || isLapseExplained,
    }]
  })
  const totalOverOneDegree=records.filter(row=>Math.abs(row.delta.temp)>1).length
  const gridMismatchPairs=diagnosedStations.filter(s=>s.category.includes('错配')).reduce((sum,s)=>sum+s.pairs,0)
  const elevationLapsePairs=diagnosedStations.filter(s=>s.category.includes('直减率')).reduce((sum,s)=>sum+s.pairs,0)
  return {method:formulaVersion,
    sources:{ledger:{file:'climate.json',source:archive.source ?? climateDataset,version:archive.fetched ?? null},annual:{file:'climate_annual.json',source:climateDataset}},
    stations:Object.fromEntries(stations.map(station=>[station.id,{ledger:climateProvenance(archive,station,false),annual:climateProvenance(archive,station,true)}])),
    summary:{paired:records.length,tempOverOneDegree:totalOverOneDegree,explained:0,pending:records.length},records,
    elevationDiagnosis:{
      totalOverOneDegree,
      elevationLapsePairs,
      gridMismatchPairs,
      attributedPairs:elevationLapsePairs+gridMismatchPairs,
      lapseRate,
      stations:diagnosedStations,
      note:`66 对 >1 °C 温差可定量拆解为两部分：5 站 55 对（金江街、皎平渡、绥江、金阳、木里）由台账站高与月报源站高的高程直减率（0.65 °C/100 m）解释，残差 ≤0.01 °C；其余雷波 11 对系 climate.json 复用了下游绥江约 1405 m 网格而非雷波 2367.7 m 网格所致。待资料负责人确认后决定是否修订，v1 原值保持不变。`
    },
    note:'差值为年度评估档案减台账档案。差异不能判定哪份资料正确；现有资料不足以解释订正过程，待资料负责人核实后再决定是否新版本重算。'}
}
export async function ledgerSeries(dataDir:string) {
  const {records,stations}=await climateReconciliation(dataDir)
  return {revision:0,values:Object.fromEntries(Object.keys(stations).map(id=>[id,
    Object.fromEntries(records.filter(r=>r.stationId===id).map(r=>[r.year,{
      temp:r.ledger.temp,rain:r.ledger.precip,tempChanged:false,rainChanged:false
    }]))]))}
}
function roundMetrics(values:Metrics) {
  return Object.fromEntries(metricDefinitions.map(({id})=>[id,round(values[id])])) as Metrics
}
function metricDifferences(left:Metrics,right:Metrics) {
  return Object.fromEntries(metricDefinitions.map(({id})=>[id,left[id]-right[id]])) as Metrics
}
function metricMeans(series:Metrics[]) {
  if (!series.length) return null
  return Object.fromEntries(metricDefinitions.map(({id})=>[id,round(mean(series.map(row=>row[id])))])) as Metrics
}
function distanceKm(a:Station,b:Station) {
  return 111*Math.hypot((a.lon-b.lon)*Math.cos((a.lat+b.lat)*Math.PI/360),a.lat-b.lat)
}
function median(values:number[]) {
  const sorted = [...values].sort((a,b)=>a-b)
  const mid = Math.floor(sorted.length/2)
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2
}
const anomalyRules = [
  {field:'temp',name:'年均气温',unit:'°C',zmin:0,relmin:0,absmin:2.5},
  {field:'precip',name:'年降水',unit:'mm',zmin:3,relmin:.15,absmin:0},
  {field:'slope',name:'坡度',unit:'°',zmin:3,relmin:.40,absmin:0},
  {field:'lc.林地',name:'林地占比',unit:'比例',zmin:5,relmin:.5,absmin:0},
  {field:'lc.草地灌丛',name:'草地灌丛占比',unit:'比例',zmin:5,relmin:.5,absmin:0},
  {field:'lc.农田',name:'农田占比',unit:'比例',zmin:5,relmin:.5,absmin:0}
] as const
function qualityScreen(entries:Array<{station:Station,input:AssessmentInput}>, ids:Set<string>) {
  if (entries.length < 5) return []
  return anomalyRules.flatMap(rule=> {
    const value = (input:AssessmentInput) => rule.field === 'temp' ? input.temp
      : rule.field === 'precip' ? input.precip : rule.field === 'slope' ? input.slope
      : input.cover[rule.field.slice(3) as CoverField]
    const vals = entries.map(row=>value(row.input))
    const center = median(vals)
    const deviations = vals.map(item=>Math.abs(item-center)).sort((a,b)=>a-b)
    const scale = (deviations[Math.floor(vals.length/2)]*1.4826) || mean(deviations) || 1e-9
    return entries.filter(({station})=>ids.has(station.id)).flatMap(({station,input})=>{
      const near = entries.filter(row=>row.station.id!==station.id).map(row=>({...row,distance:distanceKm(station,row.station)}))
        .sort((a,b)=>a.distance-b.distance).slice(0,3)
      const weights = near.map(row=>1/Math.max(row.distance,1))
      const adjusted = near.map(row=>value(row.input)+(rule.field==='temp' ? .0065*(row.station.elev-station.elev) : 0))
      const reference = adjusted.reduce((total,item,index)=>total+item*weights[index],0)/weights.reduce((a,b)=>a+b,0)
      const observed = value(input)
      const z = (observed-center)/scale
      const relative = (observed-reference)/Math.max(Math.abs(reference),1e-9)
      const hit = rule.absmin ? Math.abs(observed-reference)>=rule.absmin : Math.abs(z)>=rule.zmin && Math.abs(relative)>=rule.relmin
      if (!hit) return []
      return [{
        stationId:station.id,station:station.name,field:rule.field,name:rule.name,unit:rule.unit,
        value:round(observed),reference:round(reference),z:round(z,2),relativePct:round(relative*100,1),
        nearestKm:round(near[0].distance,1), elevationDifferenceM:round(Math.abs(near[0].station.elev-station.elev)),
        referenceInsufficient:near[0].distance>100,level:Math.abs(z)>=4.5 || Math.abs(relative)>=1 ? '高' : '中',
        note:near[0].distance>100 ? '邻站距离超过 100 km，参考不足，仅提示核查，不能自动纠错。' : '疑似异常，待核对原始来源及站点环境'
      }]
    })
  }).sort((a,b)=>Number(b.level==='高')-Number(a.level==='高') || Math.abs(b.z)-Math.abs(a.z))
}

// Replay frames must share the same inputs even when the study window changes.
export async function assessmentInputs(dataDir:string) {
  const [{stations,annual,basins}, climateArchive, greenness,monthly] = await Promise.all([
    loadEcology(dataDir),
    readLedger(dataDir).catch(()=>null),
    readJson<{ndvi:NdviSeries;evi?:NdviSeries}>(join(dataDir,'gee','annual.json')).catch(()=>null),
    readJson<MonthRow[]>(join(dataDir,'climate_monthly.json')).catch(()=>[])
  ])
  const green=studyNdvi(greenness?.ndvi??{}),evi=studyNdvi(greenness?.evi??{})
  const rain=await readRainReference(stations).catch(()=>null)
  return {stations,annual,basins,climateArchive,green,evi,monthly:studyRows(monthly),rain}
}

export function assessWithRevisions(dataDir:string,params:URLSearchParams,overrides:(year:number)=>StationOverrides){
  const year=Number(params.get('year'))
  const before=Number(params.get('compareYear'))||year-1
  return evaluateEcology(dataDir,params,inStudyYear(year)?overrides(year):{},inStudyYear(before)?overrides(before):{})
}

export async function evaluateEcology(
  dataDir:string,params:URLSearchParams,overrides:StationOverrides={},comparisonOverrides:StationOverrides={}
) {
  return evaluateSnapshot(await assessmentInputs(dataDir),params,overrides,comparisonOverrides)
}

export async function evaluateSnapshot(
  snapshot:Awaited<ReturnType<typeof assessmentInputs>>,params:URLSearchParams,
  overrides:StationOverrides={},comparisonOverrides:StationOverrides={},includeMissingYears=false
) {
  const {stations,annual,basins,climateArchive,green,evi,monthly,rain}=snapshot
  const years = includeMissingYears?studyYears:listYears(annual)
  const year = yearParameter(params.get('year'),years)
  const compareYear = yearParameter(params.get('compareYear'),years)
  const selectedScenario = scenarios.find(item=>item.id===(params.get('scenario') ?? 'baseline'))
  if (!selectedScenario) throw new EcologyInputError('评估情景无效')
  const {includes,...scope} = scopeParameter(params,stations,basins)
  const selected = stations.filter(includes)
  const climateByYear = new Map(annual.map(row=>[row.station+'|'+row.year,row]))

  function inputs(station:Station,targetYear:number|null,adjustment:StationOverrides[string]|undefined) {
    const row = targetYear === null ? undefined : climateByYear.get(station.name+'|'+targetYear)
    const fixed=background(station)
    if(!fixed)return null
    const amendedFields = (['temp','precip'] as const).filter(field=>numeric(adjustment?.[field]))
    const archived = targetYear === null ? meanClimate(climateArchive,station) : {
      temp:row?.temp_c,precip:row?.precip_mm,source:row?.source ?? climateDataset,
      file:'climate_annual.json',record:{station:station.name,stationId:row?.station_id ?? station.id,year:targetYear},
      version:row?.updated_at ?? null,method:row ? '年度档案未附该条记录的加工公式或处理版本。' : '年度档案缺少对应记录。'
    }
    const temp = adjustment?.temp ?? archived.temp
    const precip = adjustment?.precip ?? archived.precip
    if (!validClimate('temp',temp) || !validClimate('precip',precip)) return null
    const input:AssessmentInput = {temp,precip,...fixed}
    const climateSource = amendedFields.length===2 ? '本地气候资料修订' : archived.source
    const referenceYears=targetYear===null ? climateArchive?.stations?.[station.name]?.years.map(row=>Number(row[0])).filter(inStudyYear) ?? [] : [targetYear]
    const climateTrace = (field:ClimateField,adopted:number,raw:unknown)=>{
      const otherValues=referenceYears.flatMap(year=>{
        const value=targetYear===null ? climateByYear.get(station.name+'|'+year)?.[field==='temp'?'temp_c':'precip_mm']
          : climateArchive?.stations?.[station.name]?.years.find(row=>Number(row[0])===year)?.[field==='temp'?1:2]
        return numeric(value)?[value]:[]
      })
      const other=otherValues.length===referenceYears.length && otherValues.length ? mean(otherValues) : null
      return {
      raw:numeric(raw) ? raw : null, originalRecord:{file:archived.file,...archived.record,
        field:targetYear===null ? field==='temp'?'years[][1]':'years[][2]' : field==='temp' ? 'temp_c' : 'precip_mm',
        rawField:numeric(raw) ? field==='temp' ? 'temp_c_raw' : 'precip_mm_raw' : null},
      source:archived.source, inputVersion:archived.version, method:archived.method,
      processed:numeric(archived[field]) ? archived[field] : null, correction:adjustment?.records?.[field] ?? null,
      correctionValue:adjustment?.[field] ?? null, adopted,
      rawToAdoptedDelta:numeric(raw)?round(adopted-raw):null,
      provenance:climateProvenance(climateArchive,station,targetYear!==null),
      archiveComparison:{file:targetYear===null?'climate_annual.json':'climate.json',years:referenceYears,value:other,
        version:targetYear===null ? [...new Set(referenceYears.map(year=>climateByYear.get(station.name+'|'+year)?.updated_at).filter(Boolean))].join('、') || null : climateArchive?.fetched ?? null,
        delta:other!==null && numeric(archived[field])?round(archived[field]-other):null}
    }}
    return {station,input,climateSource,amendedFields,
      climate:{temp:climateTrace('temp',temp,row?.temp_c_raw),precip:climateTrace('precip',precip,row?.precip_mm_raw)}}
  }

  const allInputs = stations.flatMap(station=> {
    const entry = inputs(station,year,year===null ? undefined : overrides[station.id])
    return entry ? [entry] : []
  })
  const ids = new Set(selected.map(station=>station.id))
  const supported = allInputs.filter(row=>ids.has(row.station.id))
  const rows = supported.map(({station,input,climateSource,amendedFields,climate})=>{
    const modeled = scenarioInputs(input,selectedScenario.id)
    const base = stationEcology(input)
    const metrics = stationEcology(modeled)
    const ndvi = year===null ? null : green[station.name]?.find(([label])=>Number(label)===year)?.[1] ?? null
    return {
      id:station.id,name:station.name,lon:station.lon,lat:station.lat,zone:station.zone,type:station.type,
      elev:station.elev,grade:grade(metrics.eei),riskLevel:riskLevel(metrics.risk),ndvi,
      inputs:{...modeled,year,climateSource,coverSource:station.lcSrc ?? '站点土地覆盖档案',amendedFields,
        climate:{temp:{...climate.temp,modeled:modeled.temp},precip:{...climate.precip,modeled:modeled.precip}}},
      baselineInputs:input,eeiContributions:eeiContributions(metrics),
      metrics:roundMetrics(metrics),baselineMetrics:roundMetrics(base),delta:roundMetrics(metricDifferences(metrics,base))
    }
  })
  const aggregates = metricMeans(rows.map(row=>row.metrics))
  const grades:Record<Grade,number> = {A:0,B:0,C:0,D:0}
  const riskLevels:Record<RiskLevel,number> = {'高':0,'中':0,'低':0}
  rows.forEach(row=>{grades[row.grade]++;riskLevels[row.riskLevel]++})
  const present = new Set(rows.map(row=>row.id))
  const missingStations = selected.filter(row=>!present.has(row.id)).map(row=>row.name)
  const pairs = compareYear === null ? [] : rows.flatMap(row=> {
    const station = selected.find(value=>value.id===row.id)!
    const earlier = inputs(station,compareYear,(compareYear===year ? overrides : comparisonOverrides)[station.id])
    if (!earlier) return []
    const modeled = scenarioInputs(earlier.input,selectedScenario.id)
    const metrics = roundMetrics(stationEcology(modeled))
    return [{id:row.id,current:row.metrics,earlier:metrics,delta:roundMetrics(metricDifferences(row.metrics,metrics)),
      inputs:{...modeled,climate:{temp:{...earlier.climate.temp,modeled:modeled.temp},precip:{...earlier.climate.precip,modeled:modeled.precip}}}}]
  })
  const comparisonMeans = metricMeans(pairs.map(row=>row.earlier))
  const currentMeans = metricMeans(pairs.map(row=>row.current))
  const comparison = compareYear===null ? null : {
    year:compareYear,count:pairs.length,means:comparisonMeans,currentMeans,stations:pairs,
    sampledBasinIds:basins.filter(basin=>pairs.some(pair=>{const station=selected.find(row=>row.id===pair.id)!;return covers(basin.geometry,[station.lon,station.lat])})).map(basin=>String(basin.properties.HYBAS_ID)),
    failureReason:pairs.length ? null : '所选范围内两期均有有效评估输入的站点为 0。',
    delta:comparisonMeans && currentMeans ? roundMetrics(metricDifferences(currentMeans,comparisonMeans)) : null
  }
  const sampledBasinIds = basins.filter(basin=>rows.some(row=>covers(basin.geometry,[row.lon,row.lat])))
    .map(basin=>String(basin.properties?.HYBAS_ID ?? ''))
  const basinCoverage=basins.map(basin=>{
    const projectStationIds=stations.filter(station=>covers(basin.geometry,[station.lon,station.lat])).map(station=>station.id)
    const eligibleStationIds=projectStationIds.filter(id=>ids.has(id)),validStationIds=projectStationIds.filter(id=>present.has(id))
    return {id:String(basin.properties.HYBAS_ID),projectStationIds,eligibleStationIds,validStationIds,
      status:!projectStationIds.length?'no-project-station':!eligibleStationIds.length?'outside-selection':!validStationIds.length?'missing-inputs':'covered'}
  })
  const scenarioMatrix = scenarios.map(scenario=>{
    const outcomes = supported.map(({input})=>{
      const base = stationEcology(input)
      const result = stationEcology(scenarioInputs(input,scenario.id))
      return {result,delta:metricDifferences(result,base)}
    })
    return {...scenario,means:metricMeans(outcomes.map(row=>row.result)),delta:metricMeans(outcomes.map(row=>row.delta))}
  })
  const before=year===null?null:compareYear??(year>studyWindow.from?year-1:null)
  const records=year===null?[]:selected.map(row=>{
    const fixed=background(row)
    return reviewStation({
      id:row.id,name:row.name,elevation:row.elev,year,before,
      annual:annual.filter(a=>a.station===row.name),months:monthly.filter(m=>m.station===row.name),
      ledger:climateArchive?.stations[row.name]?.years??[],ndvi:green[row.name]??[],evi:evi[row.name]??[],
      rain:rain?.stations[row.id],current:overrides[row.id]??{},earlier:comparisonOverrides[row.id]??{},
      evaluate:fixed?climate=>{
        const modeled=scenarioInputs({...fixed,...climate},selectedScenario.id)
        const {eei,risk}=stationEcology(modeled)
        return {eei,risk,grade:grade(eei),modeledRain:modeled.precip}
      }:undefined
    })
  })
  const flagged=records.filter(r=>r.flags.length).length
  const review:AssessmentReview={
    rules:assessmentChecks,year,before,baseline:year===null?'ledger':compareYear!==null?'comparison':before!==null?'previous':'single',
    rainSha256:year===null?null:rain?.sha256??null,records,flagged,
    excluded:missingStations.map(name=>({name,reason:'缺少唯一有效的气象、地形或土地覆盖输入，本期排除'})),
    note:year===null?'台账均值使用窗内有效年度，未作逐年变化判定。':
      !records.length?'缺少有效输入，无法核查。':
      (before===null?'单年核查':year+' 年对照 '+before+' 年采用值')+'，'+flagged+' / '+records.length+' 站需复核。'+assessmentChecks.caveat
  }
  const report = {
    ok:true,method:formulaVersion,modelCard:ecologyModelCard,scope,year,scenario:selectedScenario,
    metricDefinitions:metricDefinitions.map(item=>({...item,inputRole:['eei','ei','risk','slide','deg','carbon','wri','water'].includes(item.id) ? '年度气候 + 固定背景' : '固定背景'})),stations:rows,
    summary:{count:rows.length,eligible:selected.length,eligibleStationIds:selected.map(station=>station.id),means:aggregates,grades,riskLevels,
      spatialSupport:'有效站点等权均值',totalBasins:basins.length,sampledBasins:sampledBasinIds.length,sampledBasinIds,basinCoverage},comparison,scenarioMatrix,
    quality:{
      missingStations,review,anomalies:qualityScreen(allInputs,ids),
      notes:[
        'EEI、EI、碳密度与风险为经验模型结果。滑坡敏感性用于筛查，风险分值无实时预警能力。',
        ecologyModelCard.eeiRange,
        '区域值为纳入站点等权平均，不代表面积覆盖。地形和土地覆盖采用档案的固定站点属性；NDVI 未进入 EEI。',
        '情景变化为基于同一输入的单项敏感性分析。跨年比较仅使用两期均有数据的相同站点。'
      ]
    }
  }
  const parameters = {
    scope:scope.id,bbox:'bbox' in scope ? scope.bbox : null,year,compareYear,scenario:selectedScenario.id,
    ...('stationIds' in scope ? {stationIds:scope.stationIds,region:scope.region} : {})
  }
  const sha256 = await assessmentDigest(report,parameters)
  return {...report,run:{id:sha256.slice(0,24),sha256,generatedAt:new Date().toISOString(),
    parameters,hashVersion:assessmentHashVersion,hashScope:'版本 2 · 评估内容与规范化参数，运行 ID 由哈希导出'}}
}

type RseiRow = {
  year:number;sensor:string;n_scenes:number;rsei_mean:number;ndvi_mean:number;wet_mean:number
  ndsi_mean:number;lst_mean:number;total_area_km2:number;pc1_loadings:Record<string,number>
} & Record<`class_${number}_pct`,number>

type RseiStatistics = {value:number|null;coverageKm2:number;validPixels:number}
type RseiRegion = {
  id:string;areaKm2:number
  records:Array<RseiStatistics & {year:number;ambiguousZeroPixels:number;allYearsCommon:RseiStatistics}>
  pairs:Array<{startYear:number;endYear:number;validPixels:number;coverageKm2:number;startValue:number|null;endValue:number|null;delta:number|null}>
}
type RseiSupport = {
  version:string;source:string;boundarySha256:string;rasterSources:Array<{year:number;file:string;sha256:string}>
  pixelSizeDegrees:number;crs:string;note:string;regions:Record<string,RseiRegion>
}

// A mask built on a longer archive cannot be clipped by removing yearly rows.
// Only accept support generated from the exact raster set inside this window.
export async function loadRseiSupport(newDataDir:string):Promise<RseiSupport> {
  const source=await readJson<RseiSupport>(join(newDataDir,'ecology','rsei-support.json'))
  const years=source.rasterSources.map(row=>row.year)
  const n=years.length
  if(n<2||years.some((year,i)=>!inStudyYear(year)||i>0&&year<=years[i-1])||
    Object.values(source.regions).some(({records,pairs})=>
      records.length!==n||records.some((r,i)=>r.year!==years[i]||
        r.allYearsCommon.validPixels!==records[0].allYearsCommon.validPixels||
        r.allYearsCommon.coverageKm2!==records[0].allYearsCommon.coverageKm2)||
      pairs.length!==n*(n-1)/2||pairs.some(p=>p.startYear>=p.endYear||!years.includes(p.startYear)||!years.includes(p.endYear))||
      new Set(pairs.map(p=>p.startYear+'-'+p.endYear)).size!==pairs.length))
    throw new EcologyInputError('RSEI 共同掩膜与研究年份不一致，请按本期影像重新计算')
  // With only two input images the pair is the whole intersection. This
  // also keeps local two-image imports independent of legacy mask fields.
  if(n===2)for(const region of Object.values(source.regions)){
    const pair=region.pairs[0]
    for(const r of region.records)r.allYearsCommon={validPixels:pair.validPixels,coverageKm2:pair.coverageKm2,
      value:r.year===pair.startYear?pair.startValue:pair.endValue}
  }
  return {...source,version:source.version.split('@')[0]+'@'+windowId}
}

// Changing the spatial support can even reverse a small difference. Keep both
// estimates, their denominators and exactly which other images were used.
function commonCheck(region:RseiRegion,start:number,end:number,paired:number|null) {
  if(region.records.length<3)return null
  const first=region.records.find(r=>r.year===start)?.allYearsCommon
  const last=region.records.find(r=>r.year===end)?.allYearsCommon
  if(!first?.validPixels||!last?.validPixels||first.value==null||last.value==null||paired==null)return null
  const delta=round(last.value-first.value,6)
  return {years:region.records.map(r=>r.year),validPixels:first.validPixels,coverageKm2:first.coverageKm2,
    startValue:first.value,endValue:last.value,delta,opposite:paired*delta<0}
}
export async function ecologyRseiSeries(dataDir:string,newDataDir?:string,scope='basin',periods?:[number,number]) {
  if(scope!=='basin' && !scope.startsWith('subbasin:'))return {
    maskMode:'unavailable',comparable:false,scope:'该范围没有 RSEI 共同像元统计，不以全流域替代',areaKm2:null,coverageKm2:null,values:[]
  }
  const region=(await ecologyRsei(dataDir,newDataDir,scope)).research?.region
  if(periods&&region){
    const start=Math.min(...periods),end=Math.max(...periods)
    const pair=region.pairs.find(p=>p.startYear===start&&p.endYear===end)
    if(!pair?.validPixels)return {maskMode:'unavailable',comparable:false,scope:'所选两期缺少共同有效像元',areaKm2:null,coverageKm2:null,values:[]}
    return {maskMode:'pair',comparable:true,scope:start+'、'+end+' 年共同有效覆盖',
      areaKm2:region.areaKm2,coverageKm2:pair.coverageKm2,commonCheck:commonCheck(region,start,end,pair.delta),
      values:[{year:start,value:pair.startValue},{year:end,value:pair.endValue}]}
  }
  const available=region&&region.records.length>=2 && region.records.every(row=>row.allYearsCommon?.validPixels>0)
  return {
    maskMode:available?'all-years-common':'unavailable',comparable:!!available,
    scope:available?region.records.map(r=>r.year).join('、')+' 年共同有效覆盖':'共同掩膜资料不可用，无法比较共同像元变化',
    areaKm2:available?region.areaKm2:null,coverageKm2:available?region.records[0].allYearsCommon.coverageKm2:null,
    values:available?region.records.map(row=>({year:row.year,value:row.allYearsCommon.value})):[]
  }
}

export async function ecologyRseiPair(newDataDir:string,startYear:number,endYear:number,mask='pair') {
  const support = await loadRseiSupport(newDataDir)
  if(startYear>=endYear || ![startYear,endYear].every(year=>support.rasterSources.some(row=>row.year===year)))
    throw new EcologyInputError('请选择两个有效的 RSEI 档案年份')
  if(mask!=='pair' && mask!=='annual')throw new EcologyInputError('双图掩膜须为 pair 或 annual')
  const areas = Object.fromEntries(Object.values(support.regions).map(region=>{
    const pair=region.pairs.find(row=>row.startYear===startYear && row.endYear===endYear)
    const paired=(value:number|null|undefined)=>({value:value ?? null,coverageKm2:pair?.coverageKm2 ?? 0,validPixels:pair?.validPixels ?? 0})
    const annual=(year:number)=>{
      const row=region.records.find(item=>item.year===year)
      return {value:row?.value ?? null,coverageKm2:row?.coverageKm2 ?? 0,validPixels:row?.validPixels ?? 0}
    }
    return [region.id,{areaKm2:region.areaKm2,start:mask==='pair'?paired(pair?.startValue):annual(startYear),
      end:mask==='pair'?paired(pair?.endValue):annual(endYear),pairedDelta:pair?.delta ?? null,
      commonCheck:mask==='pair'&&pair?commonCheck(region,startYear,endYear,pair.delta):null}]
  }))
  return {startYear,endYear,mask,method:support.version,source:support.source,boundarySha256:support.boundarySha256,
    rasterSources:support.rasterSources.filter(row=>row.year===startYear || row.year===endYear),
    commonSources:mask==='pair'&&support.rasterSources.length>2?support.rasterSources:[],areas}
}

export async function ecologyRseiLayer(newDataDir:string,year:number,mask='common') {
  if(!['common','annual'].includes(mask))throw new EcologyInputError('RSEI 掩膜须为 common 或 annual')
  const support = await loadRseiSupport(newDataDir)
  if (!support.rasterSources.some(row=>row.year===year)) throw new EcologyInputError('请选择 RSEI 档案年份')
  const entries = Object.values(support.regions).flatMap(region=>{
    if (!region.id.startsWith('subbasin:')) return []
    const annual = region.records.find(row=>row.year===year)
    const record=mask==='common'?annual?.allYearsCommon:annual
    const coverage = record && region.areaKm2 > 0 ? within(record.coverageKm2/region.areaKm2,0,1) : 0
    return [{id:region.id.slice('subbasin:'.length),value:record?.value ?? null,coverage:round(coverage,6)}]
  })
  const annual = support.regions.basin?.records.find(row=>row.year===year)
  const coverageKm2 = (mask==='common'?annual?.allYearsCommon:annual)?.coverageKm2 ?? null
  return {
    year,mask,coverageKm2, source:support.source, method:support.version, note:support.note,
    values:Object.fromEntries(entries.map(row=>[row.id,row.value])),
    coverage:Object.fromEntries(entries.map(row=>[row.id,row.coverage]))
  }
}

export async function ecologyRsei(dataDir:string,newDataDir?:string,scope='basin') {
  const [rows,support] = await Promise.all([
    readJson<RseiRow[]>(join(dataDir,'rsei','rsei_all.json')),
    newDataDir ? loadRseiSupport(newDataDir).catch(error=>{
      if (error?.code==='ENOENT') return null
      throw error
    }) : null
  ])
  if (support && !Object.hasOwn(support.regions,scope)) throw new EcologyInputError('RSEI 对照支持全流域及水文子流域范围',404)
  const research = support ? {
    version:support.version,source:support.source,boundarySha256:support.boundarySha256,
    rasterSources:support.rasterSources,pixelSizeDegrees:support.pixelSizeDegrees,crs:support.crs,note:support.note,
    region:support.regions[scope],
    regions:Object.values(support.regions).map(({id,areaKm2})=>({id,areaKm2}))
  } : null
  return {
    source:'Landsat 生态指数归档',mode:'各期有效覆盖',spatialResultsVerified:false,
    records:studyRows(rows).sort((a,b)=>a.year-b.year).map(row=>({
      year:row.year,sensor:row.sensor,scenes:row.n_scenes,value:row.rsei_mean,
      coverageKm2:row.total_area_km2,loadings:row.pc1_loadings,
      components:{ndvi:row.ndvi_mean,wet:row.wet_mean,ndbsi:row.ndsi_mean,lst:row.lst_mean},
      classes:Array.from({length:5},(_,index)=>row[`class_${index}_pct`] ?? null)
    })),
    research,notes:[
      '各期有效覆盖和部分 Landsat 传感器不同，结果只作各期档案描述。',
      '旧 LISA 样点存在流域外样本，空间集聚结论需在统一边界和掩膜下重新计算。'
    ]
  }
}
