import {archiveAssessment,studyArchive,assessWithRevisions} from './ecology.ts'
import {recoveryService} from './recovery.ts'
import {ecologyHistory} from './assessment-history.ts'
import {recoveryRoute} from './recovery-routes.ts'
import {climateYears,studyRows,studyNdvi,studyWindow,windowIssue,inStudyYear} from './study-window.ts'
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { archiveCatalog, readArchive } from "./archives.ts";
import { readFloodReplay, readFloodSeries } from "./flood.ts";
import { getEngineeringCatalog } from "./operations.ts";
import { sections as waterSections, snapshots as waterSnapshots } from "../data/water-quality/reports.ts";
import { EcologyInputError, climateReconciliation, ledgerSeries, ecologyOptions, ecologyRsei, ecologyRseiSeries, ecologyRseiLayer, ecologyRseiPair } from "./ecology.ts";
import { createWorkflow, readJsonBody, WorkflowError } from "./workflow.ts";
import { researchClimate } from "./workflow-core.ts";
import { agentCapabilities,runEcologyAgent } from "./agent.ts";
import {cloudConfigured,planWithCloud,classifyClaims} from './agent-cloud.ts'
import {splitDraft} from './claim-analysis.ts'
import { readAgentSources } from './agent-sources.ts';
import { readScientificSummary } from "./scientific.ts";
import { fileURLToPath } from "node:url";
import { createLiveService } from "./live.ts";
import { forecastUsable } from "./forecast-model.ts";
import { createRemoteSensingService,validateRemoteBounds } from "./remote-sensing.ts";
import { createFieldDataStore } from './field-data.ts';
import { createClimateReviewStore } from './climate-review.ts';
import { serveModelTerrain,createTerrainReader } from './model-terrain.ts';
import { inSavedWindow,verifySaved } from './evidence.ts';
import { createWebAccess } from './web-access.ts';
import { recomputeFile,trialTemplateFiles } from './trial-tools.ts';
import type { SavedRun } from '../src/saved-runs.ts';

const workbenchRoot = fileURLToPath(new URL("../", import.meta.url));
const sourceRoot = process.env.JINSHA_WORKBENCH_SOURCE || fileURLToPath(new URL("../../系统/", import.meta.url));
const sourceData = join(sourceRoot, "data");
const frontDist = join(workbenchRoot, "dist");
const newData = join(workbenchRoot, "data");
const port = Number(process.env.JINSHA_WORKBENCH_PORT || 8732);
const webAccess = createWebAccess(process.env,port);
const host = webAccess.host;
const statePath = process.env.JINSHA_WORKBENCH_STATE || join(newData, "ecology-workflow.sqlite");
const runtimeRoot = process.env.JINSHA_WORKBENCH_RUNTIME || join(dirname(statePath),"live-data");
const readTerrain=createTerrainReader(join(runtimeRoot,'terrain-cache'));
const workflow = createWorkflow(sourceData, statePath);
const live = createLiveService(newData,sourceData,runtimeRoot);
const remoteSensing=createRemoteSensingService(workbenchRoot,join(runtimeRoot,'remote-sensing'),join(newData,'remote-sensing'));
const fieldData=createFieldDataStore(join(runtimeRoot,'field-data','imports.json'),join(newData,'field-data','imports.json'));
const climateReviews=createClimateReviewStore(join(runtimeRoot,'climate-reviews.json'),async()=>(await climateReconciliation(sourceData)).records);
const recovery=recoveryService(newData,evidenceDatabase,!webAccess.origin);
const bounds = [97.6, 25.9, 105.4, 32.5];
const regionalBounds = [88,20,112,39];

async function productStatus() {
  const [status,remote]=await Promise.all([live.status(),remoteSensing.status()])
  const results=remote.areas.flatMap(area=>area.result?[area.result]:[])
  const checked=remote.areas.flatMap(area=>area.lastCheck?[area.lastCheck]:[]).sort((a,b)=>a.at.localeCompare(b.at)).at(-1)
  const latest=remote.jobs.at(-1),pending=remote.processor.available && remote.jobs.some(job=>job.status==='queued' || job.status==='running')
  const valid=results.length
  status.collecting ||= pending
  status.sources.push({id:'sentinel2',label:'Sentinel-2 近期遥感',source:'Element 84 Earth Search',sourceUrl:'https://earth-search.aws.element84.com/v1',kind:'遥感反演',
    version:results.at(-1)?.method ?? 'sentinel2-c1-ndvi-scl-v1',observedAt:results.map(result=>result.observedAt).sort().at(-1) ?? null,issuedAt:null,retrievedAt:null,
    lastSuccessAt:results.map(result=>result.processedAt).sort().at(-1) ?? null,lastAttemptAt:latest?.createdAt ?? null,
    nextCheckAt:remote.automaticUpdates && remote.processor.available?remote.areas.filter(area=>area.automatic).map(area=>area.nextCheckAt).sort()[0] ?? null:null,
    staleAfterHours:12,validFrom:null,validTo:null,state:!remote.processor.available || checked?.status==='failed'?'failed':checked?.status==='insufficient_coverage'?'invalid':!valid?'missing':checked && Date.now()-Date.parse(checked.at)<12*3_600_000?'fresh':'delayed',
    detail:remote.processor.available
      ? remote.areas.length?`${valid}/${remote.areas.length} 个已配置 AOI 有有效成果。${checked?.detail ?? '等待首次检查。'}`:'遥感处理环境已就绪。登记 AOI 后开始检索和处理。'
      : remote.processor.detail,
    coverage:{valid,total:remote.areas.length,unit:'已配置 AOI'},contentHash:createHash('sha256').update(JSON.stringify(results)).digest('hex')})
  return status
}

type SourceStation = {
  id: string; name: string; en: string; lon: number; lat: number; type: string; zone: string;
  elev: number; slope: number; relief?: number; lc: Record<string, number>;
  coordSrc: string; elevSrc: string; lcSrc: string;
};
type AnnualClimate = { station: string; year: number; temp_c: number; precip_mm: number; et_mm: number; source: string };
type AnnualRunoff = { station: string; year: number; discharge_mean: number; discharge_min: number; discharge_max: number; source: string };
type MonthlyRunoff = { station: string; year: number; month: number; discharge_m3s: number; discharge_max: number; n_days: number; source: string };
type AnnualRow = { year: number; value: number };
type ClimateRow = { year: number; temp: number; precip: number; et: number; samples: number | null; scope: string };
type AnnualNDVI = Record<string, [string, number | null][]>;
type RiverLine = { nm: string; lvl: number; p: [number, number][] };
type RiverReach = {
  type: "Feature";
  properties: { id: number; order: number; [key: string]: unknown };
  geometry: { type: "LineString" | "MultiLineString"; coordinates: unknown[] };
};
type RseiRow = { year: number; rsei_mean: number; sensor: string };
type ExpandedRiverArchive = {
  id: string; title: string; attribution: string; product_url: string; features: number; clip_bbox: number[];
  layers: Record<string, { features: number; bytes: number; selection?: string }>;
};
type DatasetInfo = {
  id: string; label: string; source: string; unit: string; rows: number; startYear?: number; endYear?: number; kind: string;
};

const jsonCache = new Map<string, { changedAt: number; size: number; payload: unknown }>();

async function getJson<T>(path: string): Promise<T> {
  const record = await stat(path);
  const cached = jsonCache.get(path);
  if (cached && cached.changedAt === record.mtimeMs && cached.size === record.size) {
    return cached.payload as T;
  }
  const payload = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, "")) as T;
  jsonCache.set(path, { changedAt: record.mtimeMs, size: record.size, payload });
  return payload;
}

async function loadResearchData() {
  const [registry, climate, ndvi, discharge, monthlyDischarge, rsei] = await Promise.all([
    getJson<{ stations: SourceStation[] }>(join(sourceData, "stations.json")),
    getJson<AnnualClimate[]>(join(sourceData, "climate_annual.json")),
    getJson<{ ndvi: AnnualNDVI }>(join(sourceData, "gee", "annual.json")),
    getJson<AnnualRunoff[]>(join(sourceData, "hydro_annual.json")),
    getJson<MonthlyRunoff[]>(join(sourceData, "hydro_monthly.json")),
    getJson<RseiRow[]>(join(sourceData, "rsei", "rsei_all.json")),
  ]);
  return { registry, climate:climateYears(climate), ndvi:studyNdvi(ndvi.ndvi), discharge:studyRows(discharge), monthlyDischarge:studyRows(monthlyDischarge), rsei:studyRows(rsei) };
}

type ResearchData = Awaited<ReturnType<typeof loadResearchData>>;

function mapStations(data: ResearchData) {
  return data.registry.stations.map(row => {
    const climate=data.climate.filter(c=>c.station===row.name);
    const average=(key:'temp_c'|'precip_mm')=>{
      const values=climate.map(c=>c[key]).filter((n):n is number=>typeof n==='number'&&Number.isFinite(n))
      return values.length?Number((values.reduce((a,b)=>a+b,0)/values.length).toFixed(4)):null
    };
    return {
      id: row.id, name: row.name, en: row.en, lon: row.lon, lat: row.lat, type: row.type, zone: row.zone,
      elevation: row.elev, slope: row.slope, temp: average('temp_c'), precip: average('precip_mm'), cover: row.lc,
      forestCover: row.lc["林地"] ?? null,
      assessment: archiveAssessment(row,climate),
      provenance: { location: row.coordSrc, elevation: row.elevSrc, landCover: row.lcSrc, climate: studyWindow.from+'—'+studyWindow.to+' 年度档案有效均值 · NASA POWER' },
    };
  });
}

function meanAnnualNdvi(ndvi: AnnualNDVI) {
  const distribution = new Map<number, number[]>();
  Object.values(ndvi).forEach(station => {
    station.forEach(([label, value]) => {
      const year = Number(label);
      if (!Number.isInteger(year) || typeof value !== "number" || !Number.isFinite(value)) return;
      const group = distribution.get(year) || [];
      group.push(value);
      distribution.set(year, group);
    });
  });
  return [...distribution].sort(([left], [right]) => left - right).map(([year, values]) => ({
    year, value: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)), samples: values.length,
  }));
}

const map = {
  bounds,
  terrainUrl: "/assets/source/terrain/{z}/{x}/{y}.png",
  imageryUrl: "/assets/source/imagery/{z}/{x}/{y}.jpg",
  fallbackImageUrl: "/assets/source/satellite-3d-hd.jpg",
  lowResolutionImageUrl: "/assets/source/satellite-3d.jpg",
  riverUrl: "/api/layers/river-network",
  basinUrl: "/api/layers/basin",
  terrainEncoding: "terrarium",
  terrainZoom: 10,
  terrainMinZoom: 5,
  terrainMaxZoom: 10,
  imageryMinZoom: 9,
  imageryMaxZoom: 17,
  terrainSize: 256,
  terrainSource: "Terrarium 高程瓦片",
  imagerySource: "本地卫星影像档案",
  riverSource: "本地水系档案 · DEM D8 与站点约束",
  basinSource: "原始流域边界档案",
};

function dataCatalog(
  data: ResearchData, ndvi: ReturnType<typeof meanAnnualNdvi>, archive: ExpandedRiverArchive | null,
): DatasetInfo[] {
  const climateYears = data.climate.map(row => row.year);
  const hydroYears = data.discharge.map(row => row.year);
  const hydroMonthlyYears = data.monthlyDischarge.map(row => row.year);
  const rseiYears = data.rsei.map(row => row.year);
  return [
    { id: "stations", label: "站点台账", rows: data.registry.stations.length, source: "原始水文站及梯级电站台账", kind: "台账", unit: "站" },
    { id: "climate", label: "站点与流域气候年值", rows: data.climate.length,
      startYear: Math.min(...climateYears), endYear: Math.max(...climateYears), source: "NASA POWER MERRA-2", kind: "再分析", unit: "条" },
    { id: "ndvi", label: "站点植被指数", rows: Object.values(data.ndvi).reduce((count, rows) => count + rows.length, 0),
      startYear: ndvi[0]?.year, endYear: ndvi.at(-1)?.year, source: "MODIS MOD13Q1 · 站点缓冲区", kind: "遥感反演", unit: "条" },
    { id: "hydrology", label: "径流年值", rows: data.discharge.length,
      startYear: Math.min(...hydroYears), endYear: Math.max(...hydroYears), source: "GloFAS v4", kind: "模型模拟", unit: "条" },
    { id: "hydrology-monthly", label: "径流月值", rows: data.monthlyDischarge.length,
      startYear: Math.min(...hydroMonthlyYears), endYear: Math.max(...hydroMonthlyYears), source: data.monthlyDischarge[0]?.source ?? "GloFAS v4", kind: "模型模拟", unit: "条" },
    { id: "rsei", label: "遥感生态指数", rows: data.rsei.length,
      startYear: Math.min(...rseiYears), endYear: Math.max(...rseiYears), source: "Landsat RSEI 归档", kind: "遥感反演", unit: "期" },
    ...(archive ? [{ id: archive.id, label: archive.title, rows: archive.features, source: archive.attribution,
      kind: "地形派生河网", unit: "条" }] : []),
  ];
}

function basinClimate(rows: AnnualClimate[]): ClimateRow[] {
  return rows.filter(row => row.station === "流域面平均").sort((left, right) => left.year - right.year).map(row => ({
    year: row.year, temp: row.temp_c, precip: row.precip_mm, et: row.et_mm, samples: null, scope: "流域面平均",
  }));
}

const metrics = {
  ndvi: { label: "植被指数", unit: "1", source: "MODIS MOD13Q1 · 站点缓冲区" },
  temperature: { label: "年均温", unit: "°C", source: "NASA POWER MERRA-2", field: "temp_c" },
  precipitation: { label: "年降水", unit: "mm", source: "NASA POWER MERRA-2", field: "precip_mm" },
  evapotranspiration: { label: "年蒸散", unit: "mm", source: "NASA POWER MERRA-2", field: "et_mm" },
  discharge: { label: "年均径流", unit: "m³/s", source: "GloFAS v4 模型模拟" },
  rsei: { label: "遥感生态指数", unit: "1", source: "Landsat RSEI 归档" },
} as const;
type Metric = keyof typeof metrics;

function seriesFor(data: ResearchData, metric: Metric, station: SourceStation | undefined): AnnualRow[] {
  if (metric === "ndvi") {
    if (!station) return meanAnnualNdvi(data.ndvi);
    return (data.ndvi[station.name] || []).flatMap(([year, value]) =>
      value === null ? [] : [{ year: Number(year), value }]);
  }
  if (metric === "rsei") return station ? [] : data.rsei.map(row => ({ year: row.year, value: row.rsei_mean }));
  if (metric === "discharge") {
    return station ? data.discharge.filter(row => row.station === station.name)
      .map(row => ({ year: row.year, value: row.discharge_mean })) : [];
  }
  const name = station?.name || "流域面平均";
  const field = metrics[metric].field;
  return data.climate.filter(row => row.station === name).map(row => ({ year: row.year, value: row[field] }));
}

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg", ".png": "image/png", ".bin": "application/octet-stream", ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".gz": "application/gzip",
  ".woff2": "font/woff2", ".json": "application/json; charset=utf-8", ".geojson": "application/geo+json; charset=utf-8",
};

function reply(
  request: IncomingMessage, response: ServerResponse, code: number, payload: unknown, contentType = "application/json; charset=utf-8",
) {
  const body = JSON.stringify(payload);
  response.writeHead(code, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

async function sendFile(
  request: IncomingMessage, response: ServerResponse, path: string, cacheSeconds = 0, contentType?: string,
) {
  const entry = await stat(path).catch(() => null);
  if (!entry?.isFile()) return false;
  const modified = entry.mtime.toUTCString();
  response.setHeader("Last-Modified", modified);
  response.setHeader("Cache-Control", cacheSeconds ? (webAccess.origin?'private':'public')+", max-age=" + cacheSeconds : "no-cache");
  if (request.headers["if-modified-since"] === modified) {
    response.writeHead(304);
    response.end();
    return true;
  }
  response.writeHead(200, {
    "Content-Type": contentType || contentTypes[extname(path)] || "application/octet-stream",
    "Content-Length": entry.size,
  });
  if (request.method === "HEAD") response.end();
  else {
    const stream = createReadStream(path);
    stream.on("error", error => response.destroy(error));
    response.on("close", () => stream.destroy());
    stream.pipe(response);
  }
  return true;
}

const sourceAssets: Record<string, string> = {
  ...Object.fromEntries(['manifest.json',...['shigu','gangtuo','xiluodu'].flatMap(id=>[id+'-imagery.webp',id+'-elevation.png'])]
    .map(file=>['/nearby/v1/'+file,join(frontDist,'nearby','v1',file)])),
  ...Object.fromEntries([...trialTemplateFiles,recomputeFile].map(file=>['/trial/'+encodeURIComponent(file),join(frontDist,'trial',file)])),
  "/assets/source/satellite-3d.jpg": join(newData, "source-assets", "satellite-3d.jpg"),
  "/assets/source/satellite-3d-hd.jpg": join(newData, "source-assets", "satellite-3d-hd.jpg"),
  "/assets/source/context-relief.webp": join(newData, "map-context", "relief.webp"),
  "/assets/source/context-imagery.webp": join(newData, "map-context", "imagery.webp"),
  "/assets/source/blue-marble.webp": join(newData,"public-map","blue-marble.webp"),
};

function sourceTile(path: string) {
  const tile = /^\/assets\/source\/(terrain|regional-dem|imagery)\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.(png|jpg)$/.exec(path);
  if (!tile) return null;
  const [, category, zoom, x, y, format] = tile;
  const z = Number(zoom);
  if (z > 20 || Number(x) >= 2 ** z || Number(y) >= 2 ** z) return null;
  if (category === "regional-dem") {
    return z >= 5 && z <= 7 && format === "png" ? join(newData, category, zoom, x, y + ".png") : null;
  }
  if (category === "terrain" && (z < 5 || z > 10 || format !== "png")) return null;
  if (category === "imagery" && (z < 9 || z > 17 || format !== "jpg")) return null;
  const root = category === "terrain" && z < 10 ? join(newData, "terrain")
    : join(sourceData, category === "terrain" ? "tiles_dem" : "tiles");
  return join(root, zoom, x, y + "." + format);
}

async function layers(request: IncomingMessage, response: ServerResponse, url: URL) {
  const path = url.pathname;
  if (path === "/api/layers/basin") {
    if (!(await sendFile(request, response, join(sourceData, "basin", "jinsha_basin.geojson"), 300))) {
      reply(request, response, 404, { error: "原始流域边界暂不可用" });
    }
    return true;
  }
  if (path === "/api/layers/expanded-rivers") {
    const detail = url.searchParams.get("detail") || "all";
    if (detail !== "all" && detail !== "major") {
      reply(request, response, 400, { error: "河网范围须为 all 或 major" });
      return true;
    }
    const filename = detail === "major" ? "rivers-major.geojson" : "rivers.geojson";
    const delivered = await sendFile(request, response, join(newData, filename), 300);
    if (!delivered) reply(request, response, 404, { error: "扩展河网数据尚未导入" });
    return true;
  }
  if (path === "/api/layers/river-network") {
    const [{ rivers }, mainstem] = await Promise.all([
      getJson<{ rivers: RiverLine[] }>(join(sourceData, "hydro.json")),
      getJson<{ features: RiverReach[] }>(join(newData, "river-mainstem.geojson")).catch(() => null),
    ]);
    const mainReaches = (mainstem?.features ?? []).map(reach => ({
      ...reach,
      id: "hyriv-" + reach.properties.id,
      properties: { ...reach.properties, name: "金沙江", level: reach.properties.order, role: "main", source: "HydroRIVERS v1.0" },
    }));
    reply(request, response, 200, {
      type: "FeatureCollection",
      features: [...mainReaches, ...rivers.flatMap((river, index) => river.p.length < 2 || (mainReaches.length && index === 0) ? [] : [{
        type: "Feature", id: index + 1,
        properties: { id: index + 1, name: river.nm, level: river.lvl, role: index === 0 ? "main" : "tributary" },
        geometry: { type: "LineString", coordinates: river.p },
      }])],
    }, contentTypes[".geojson"]);
    return true;
  }
  return false;
}

function yearBound(value: string | null) {
  if (value === null) return null;
  if (!/^[0-9]{4}$/.test(value) || Number(value) < 1000) throw new RangeError("年份须为四位整数");
  return Number(value);
}

let evidenceDb:DatabaseSync | undefined;
function evidenceDatabase() {
  if(evidenceDb)return evidenceDb;
  mkdirSync(dirname(statePath),{recursive:true});
  const db=new DatabaseSync(statePath);
  db.exec(`
    PRAGMA busy_timeout=3500;
    CREATE TABLE IF NOT EXISTS saved_evidence (id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, payload TEXT NOT NULL)
  `);
  db.function('in_study_window',{deterministic:true},payload=>{
    try{return Number(inSavedWindow(JSON.parse(String(payload))))}catch{return 0}
  });
  return evidenceDb=db;
}

async function api(request: IncomingMessage, response: ServerResponse, url: URL) {
  const path = url.pathname;
  const issue=windowIssue(url.searchParams);
  if(issue){reply(request,response,422,issue);return;}
  if(path.startsWith('/api/recovery/')){
    const input=request.method==='POST'?await readJsonBody(request,path==='/api/recovery/reviews'?1_000_000:undefined):null
    const invalid=input&&windowIssue(input)
    if(invalid){reply(request,response,422,invalid);return}
    try{
      const result=await recoveryRoute(recovery,path.slice('/api/recovery/'.length),url.searchParams,input)
      reply(request,response,200,result)
    }catch(e){
      const err=e as Error&{status?:number;code?:string}
      if(!err.status)throw e
      reply(request,response,err.status,{error:err.message,code:err.code})
    }
    return
  }
  if (request.method === "POST") {
    if(path==='/api/agent/claim-review'){
      const {draft,useCloud}=await readJsonBody(request,4096)
      if(useCloud!==true||typeof draft!=='string'||draft.length>600||/[\r\n]/.test(draft)){
        throw new WorkflowError('请确认发送一段 600 字以内的脱敏文本。')
      }
      const texts=splitDraft(draft).map(row=>row.text)
      if(!texts.length||texts.length>24)throw new WorkflowError('每次请核查 1 至 24 个片段。')
      const controller=new AbortController()
      response.once('close',()=>controller.abort())
      reply(request,response,200,await classifyClaims(texts,controller.signal))
      return
    }
    if (path === '/api/evidence') {
      const body=await readJsonBody(request,8_100_000);
      const db=evidenceDatabase();
      if(body.action==='remove' && typeof body.id==='string' && /^[a-f0-9]{64}$/.test(body.id)) {
        db.prepare('DELETE FROM saved_evidence WHERE id=? AND in_study_window(payload)').run(body.id);
      } else if(body.action==='save' && body.run && typeof body.run==='object') {
        const run=body.run as SavedRun;
        if(!Number.isFinite(Date.parse(run.savedAt)) || !await verifySaved(run).catch(()=>false))throw new WorkflowError('证据格式或 SHA-256 校验未通过');
        const {changes}=db.prepare('INSERT OR IGNORE INTO saved_evidence SELECT ?,?,? WHERE (SELECT count(*) FROM saved_evidence WHERE in_study_window(payload))<30')
          .run(run.id,run.savedAt,JSON.stringify(run));
        if(!changes && !db.prepare('SELECT id FROM saved_evidence WHERE id=?').get(run.id))throw new WorkflowError('已保存 30 份成果，请先导出并移除旧成果。',409);
      } else throw new WorkflowError('成果操作无效');
      reply(request,response,200,{ok:true});return;
    }
    if(path==='/api/ecology/climate-reviews') {
      const body=await readJsonBody(request)
      const invalid=windowIssue(body)
      if(invalid){reply(request,response,422,invalid);return}
      reply(request,response,201,await climateReviews.append(body));return;
    }
    if (path === "/api/live/refresh") {
      void live.refresh(true).catch(error=>console.error(error.message));
      reply(request,response,202,{accepted:true,message:"后台检查资料，可在数据与方法查看进度"});return;
    }
    if(path==='/api/remote-sensing/jobs') {
      const body=await readJsonBody(request)
      const station=(await workflow.sources()).stations.find(station=>station.id===body.stationId)
      if(!station && !body.bbox)throw new WorkflowError('请选择已有项目站或指定小范围 AOI')
      const radius=.045,dx=station?radius/Math.cos(station.lat*Math.PI/180):0
      const bbox=validateRemoteBounds(body.bbox ?? [station!.lon-dx,station!.lat-radius,station!.lon+dx,station!.lat+radius])
      const job=await remoteSensing.submit({name:station?station.name+'周边':typeof body.name==='string'?body.name:'自定义 AOI',bbox,automatic:body.automatic!==false})
      reply(request,response,202,{job});return;
    }
    if(path==='/api/field-data/preview' || path==='/api/field-data/imports') {
      const body=await readJsonBody(request)
      reply(request,response,path.endsWith('/imports')?201:200,path.endsWith('/imports')?await fieldData.commit(body):await fieldData.preview(body.csv));return;
    }
    const remoteArea=/^\/api\/remote-sensing\/areas\/([a-f0-9]{16})$/.exec(path)
    if(remoteArea) {
      const body=await readJsonBody(request)
      if(typeof body.automatic!=='boolean')throw new WorkflowError('请指定是否自动检查')
      reply(request,response,200,await remoteSensing.areaAutomatic(remoteArea[1],body.automatic));return;
    }
    const revertPath = /^\/api\/ecology\/amendments\/(\d+)\/revert$/.exec(path);
    if (!revertPath && !["/api/ecology/amendments/preview", "/api/ecology/amendments", "/api/ecology/agent"].includes(path)) {
      response.setHeader("Allow", "GET, HEAD");
      reply(request, response, 405, {error:"此入口只提供查询"});
      return;
    }
    const body = await readJsonBody(request);
    const issue=windowIssue(body);
    if(issue){reply(request,response,422,issue);return;}
    if (path === "/api/ecology/amendments/preview") {
      reply(request, response, 200, await workflow.preview(body));
    } else if (path === "/api/ecology/amendments") {
      reply(request, response, 201, await workflow.commit(body));
    } else if (revertPath) {
      reply(request, response, 200, workflow.revert(Number(revertPath[1]),body));
    } else {
      const controller=new AbortController();
      const disconnect=()=>controller.abort();
      response.once('close',disconnect);
      try {
      const result=await runEcologyAgent(body,{
        signal:controller.signal,recovery:async()=>recovery,planWithCloud,
        readHistory:()=>ecologyHistory(sourceData,new URLSearchParams(),workflow.revision(),workflow.overrides),
        readAnnual:async(query,ledger)=>{
          const archive=await studyArchive(sourceData,query)
          const data=await workflow.sources()
          const climate=ledger?await ledgerSeries(sourceData):researchClimate(data,workflow.stationSeries,workflow.list().revision)
          return {...archive,climate}
        },
        sourceData, newData, stations:(await workflow.sources()).stations, overrides:workflow.overrides,
        readStatus:async()=>{const status=await productStatus();return {mode:status.mode,collecting:status.collecting,sources:status.sources.map(source=>({name:source.label,state:source.state,observedAt:source.observedAt,lastSuccessAt:source.lastSuccessAt,detail:source.detail}))}},
        readKnowledge:prompt=>readAgentSources(workbenchRoot,prompt),
        submitRemote:async(stationId,bounds)=>{
          const station=(await workflow.sources()).stations.find(station=>station.id===stationId)
          if(!station && !bounds)throw new WorkflowError('请选择已登记站点或有效区域')
          const dy=.045,dx=station?dy/Math.cos(station.lat*Math.PI/180):0
          return remoteSensing.submit({name:station?station.name+'周边':'自定义 AOI',bbox:bounds ?? [station!.lon-dx,station!.lat-dy,station!.lon+dx,station!.lat+dy],automatic:true})
        },
      });
      if(!controller.signal.aborted)reply(request,response,200,result);
      } catch(error) {if(!controller.signal.aborted)throw error;}
      finally {response.off('close',disconnect);}
    }
    return;
  }
  if(path==='/api/evidence') {
    const rows=evidenceDatabase().prepare('SELECT payload FROM saved_evidence WHERE in_study_window(payload) ORDER BY saved_at DESC').all();
    reply(request,response,200,rows.map(row=>JSON.parse(String(row.payload))));return;
  }
  if (path === "/api/live/status") {reply(request,response,200,await productStatus());return;}
  if (path === '/api/agent/capabilities') {reply(request,response,200,{...agentCapabilities,cloud:cloudConfigured(),model:process.env.JINSHA_AGENT_MODEL || 'qwen2.5:3b',mode:'local-service'});return;}
  if (path === '/api/launcher/status') {
    const [sources,status]=await Promise.all([workflow.sources(),productStatus()]);
    reply(request,response,200,{stationCount:sources.stations.length,amendmentCount:workflow.list().entries.length,
      sourcesCount:status.sources.length,needsReview:status.sources.filter(source=>['delayed','failed','invalid','missing'].includes(source.state)).length,
      uptimeSeconds:Math.floor(process.uptime()),agent:'knowledge-and-tools',modelConfigured:process.env.JINSHA_AGENT_MODEL!=='off'});return;
  }
  if(path==='/api/field-data'){reply(request,response,200,await fieldData.list());return;}
  if(path==='/api/integrations/visualization') {
    const [research,status,observations,forecast,remote]=await Promise.all([loadResearchData(),productStatus(),live.observations(),live.forecast(),remoteSensing.status()])
    const payload={projectStations:mapStations(research),observationNetwork:observations,forecast:{snapshot:forecast,usable:forecast?forecastUsable(forecast):false,kind:'model_forecast'},
      sources:status.sources,remoteAreas:remote.areas,notes:['项目站、NOAA 观测站和预报格点分别登记。','时间为源观测时间或预报有效期，不能以接口刷新时间代替。']}
    const dataVersion=createHash('sha256').update(JSON.stringify(payload)).digest('hex')
    const allowedOrigin=process.env.JINSHA_DISPLAY_ORIGIN
    if(allowedOrigin && request.headers.origin===allowedOrigin)response.setHeader('Access-Control-Allow-Origin',allowedOrigin)
    reply(request,response,200,{dataVersion,generatedAt:new Date().toISOString(),...payload});return;
  }
  if(path==='/api/remote-sensing') {reply(request,response,200,await remoteSensing.status());return;}
  const remoteJob=/^\/api\/remote-sensing\/jobs\/([a-f0-9-]{36})$/.exec(path)
  if(remoteJob) {
    const job=(await remoteSensing.status()).jobs.find(job=>job.id===remoteJob[1])
    if(!job)throw new WorkflowError('遥感任务不存在',404)
    reply(request,response,200,{job});return;
  }
  const remoteArtifact=/^\/api\/remote-sensing\/artifacts\/([a-f0-9-]{36})\/([a-z.]+)$/.exec(path)
  if(remoteArtifact) {
    const file=await remoteSensing.artifact(remoteArtifact[1],remoteArtifact[2])
    if(!await sendFile(request,response,file,0))throw new WorkflowError('成果文件不存在',404)
    return;
  }
  if (path === "/api/live/forecast") {
    const batch=url.searchParams.get("batch");
    if(batch && !/^[a-f0-9]{24}$/.test(batch))throw new WorkflowError("预报批次格式无效");
    const snapshot=await live.forecast(batch);
    reply(request,response,200,{snapshot,usable:snapshot ? forecastUsable(snapshot) : false,
      sourceStatus:(await live.status()).sources.find(source=>source.id==='forecast')});return;
  }
  if (path === "/api/live/observations") {reply(request,response,200,{snapshot:await live.observations()});return;}
  if (path === "/api/ecology/history") {
    reply(request,response,200,await ecologyHistory(sourceData,url.searchParams,workflow.revision(),workflow.overrides))
    return
  }
  if (path === "/api/ecology/options") {
    reply(request, response, 200, await ecologyOptions(sourceData));
    return;
  }
  if (path === "/api/ecology/climate-reconciliation") {
    reply(request,response,200,await climateReconciliation(sourceData));return;
  }
  if(path==='/api/ecology/climate-reviews') {
    reply(request,response,200,await climateReviews.list());return;
  }
  if (path === "/api/ecology/assess") {
    reply(request,response,200,await assessWithRevisions(sourceData,url.searchParams,workflow.overrides));
    return;
  }
  if (path === "/api/ecology/rsei") {
    reply(request, response, 200, await ecologyRsei(sourceData,newData,url.searchParams.get("scope") ?? "basin"));
    return;
  }
  if (path === "/api/layers/rsei-pair") {
    reply(request,response,200,await ecologyRseiPair(newData,Number(url.searchParams.get("startYear")),
      Number(url.searchParams.get("endYear")),url.searchParams.get("mask") ?? "pair"));
    return;
  }
  if (path === "/api/layers/rsei") {
    const year = url.searchParams.get("year") || "";
    if (!/^\d{4}$/.test(year)) throw new WorkflowError("请选择 RSEI 档案年份");
    reply(request,response,200,await ecologyRseiLayer(newData,Number(year),url.searchParams.get('mask') ?? 'common'));
    return;
  }
  if (path === "/api/scientific") {
    const profile = await readScientificSummary(newData,url.searchParams.get("basin"));
    reply(request,response,profile ? 200 : 404,profile ?? {error:"该范围没有可用的土壤档案"});
    return;
  }
  if (path === "/api/ecology/amendments") {
    reply(request, response, 200, workflow.list());
    return;
  }
  if (path === "/api/engineering") {
    reply(request, response, 200, await getEngineeringCatalog(newData));
    return;
  }
  if (path === "/api/water-quality") {
    reply(request, response, 200, {
      source:"四川省生态环境厅 · 国考断面水质统计表",
      sections:waterSections,
      snapshots:waterSnapshots,
      rows:waterSections.length * waterSnapshots.length,
      interpretation:"按报告期发布的断面类别",
    });
    return;
  }
  if (path === "/api/flood/replay") {
    reply(request, response, 200, await readFloodReplay(newData));
    return;
  }
  if (path === "/api/flood/series") {
    const stationId = url.searchParams.get("station") || "";
    const year = url.searchParams.get("year") || "";
    if (!stationId || !/^\d{4}$/.test(year)) {
      reply(request, response, 400, { error:"须指定站点和四位年份" });
      return;
    }
    const result = await readFloodSeries(newData, stationId, Number(year));
    reply(request, response, result ? 200 : 404, result ?? {error:"未找到洪水回放站点"});
    return;
  }
  const archivePart = /^\/api\/archives\/([a-zA-Z0-9_-]+)$/.exec(path);
  if (archivePart) {
    const rawYear = url.searchParams.get("year") || undefined;
    const limit = Number(url.searchParams.get("limit") ?? 24);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    if ((rawYear && !/^[0-9]{4}$/.test(rawYear)) || !Number.isInteger(limit) || limit < 1 || limit > 100
      || !Number.isInteger(offset) || offset < 0 || offset > 1000000) {
      reply(request, response, 400, { error: "请检查年份或分页参数" });
      return;
    }
    const result = await readArchive(newData, archivePart[1], { year:rawYear, limit, offset,
      query:(url.searchParams.get("q") || "").trim().toLowerCase().slice(0,120) });
    reply(request, response, result ? 200 : 404, result ?? { error: "未找到数据集" });
    return;
  }
  if (path === "/api/climate/months") {
    const year = url.searchParams.get("year") || "";
    const id = url.searchParams.get("station") || "";
    if (!/^\d{4}$/.test(year)) {
      reply(request, response, 400, {error:"请输入四位年份"});
      return;
    }
    const data = await loadResearchData();
    const station = data.registry.stations.find(row => row.id === id);
    if (id && !station) {
      reply(request, response, 404, {error:"未找到站点"});
      return;
    }
    const name = station?.name || "流域面平均";
    const monthly = await getJson<Array<{station:string;year:number;month:number;precip_mm:number}>>(join(sourceData, "climate_monthly.json"));
    const rows = monthly.filter(row => row.station === name && row.year === Number(year))
      .sort((a,b)=>a.month-b.month).map(row => ({month:row.month,value:row.precip_mm}));
    reply(request,response,200,{rows,scope:name,source:"NASA POWER · MERRA-2",unit:"mm"});
    return;
  }
  if (path === "/api/monitoring/climate-series") {
    const source=url.searchParams.get('source') ?? 'annual'
    if(source==='ledger'){reply(request,response,200,await ledgerSeries(sourceData));return}
    if(source!=='annual')throw new WorkflowError('请选择年度档案或台账档案',422)
    const data=await loadResearchData();
    reply(request,response,200,researchClimate({stations:data.registry.stations,climate:data.climate},workflow.stationSeries,workflow.list().revision));
    return;
  }
  if (path === "/api/monitoring/annual") {
    const metric = url.searchParams.get('metric') || 'ndvi';
    const year = Number(url.searchParams.get('year'));
    if (!Number.isInteger(year) || year<1900 || year>2100 || !['ndvi','temperature','precipitation','evapotranspiration','forest','eei','carbon','water','habitat','risk'].includes(metric)) {
      reply(request,response,400,{error:'请选择有效的年度和监测指标'});return;
    }
    const data = await loadResearchData();
    const assessment = ['eei','carbon','water','habitat','risk'].includes(metric)
      ? await assessWithRevisions(sourceData,new URLSearchParams({scope:'basin',year:String(year),scenario:'baseline'}),workflow.overrides) : null;
    const values = Object.fromEntries(data.registry.stations.map(station=>{
      let value:number|null|undefined;
      if (assessment) value=assessment.stations.find(row=>row.id===station.id)?.metrics[metric as 'eei'];
      else if (metric==='forest') {const forest=station.lc['林地'];value=typeof forest==='number'?forest<=1?forest*100:forest:null;}
      else {
        value=seriesFor(data,metric as Metric,station).find(row=>row.year===year)?.value;
        if (metric==='temperature' || metric==='precipitation') value=workflow.stationSeries(station.id,metric)?.get(year) ?? value;
      }
      return [station.id,typeof value==='number' && Number.isFinite(value)?value:null];
    }));
    const source=assessment?'jinsha-legacy-ecology-v1 · 同年基准经验评估':metric==='forest'?'站点土地覆盖台账 · 固定背景':metric==='ndvi'?metrics.ndvi.source:'NASA POWER MERRA-2 · 年度档案（含已确认修正）';
    reply(request,response,200,{year,metric,values,source});return;
  }
  if (path === "/api/layers/ndvi") {
    let year: number;
    try {
      const rawYear = yearBound(url.searchParams.get("year"));
      if (rawYear === null) throw new RangeError("请选择 NDVI 年份");
      year = rawYear;
    } catch (error) {
      reply(request, response, 400, { error: error instanceof Error ? error.message : "无效的 NDVI 年份" });
      return;
    }
    const data = await loadResearchData();
    const values = Object.fromEntries(data.registry.stations.flatMap(station => {
      const observation = data.ndvi[station.name]?.find(([label]) => Number(label) === year);
      const value = observation?.[1];
      return typeof value === "number" && Number.isFinite(value) ? [[station.id, value] as const] : [];
    }));
    reply(request, response, 200, { year, values, source: metrics.ndvi.source });
    return;
  }
  if (path === "/api/health") {
    const available = Boolean(await stat(join(sourceData, "stations.json")).catch(() => null));
    reply(request, response, available ? 200 : 503, { ok: available, service: "jinsha-workbench", engine: "Node.js", mode: "local",
      launcherInstance: process.env.JINSHA_LAUNCHER_INSTANCE || undefined });
    return;
  }
  if (await layers(request, response, url)) return;
  if (!["/api/dashboard", "/api/stations", "/api/catalog", "/api/series"].includes(path)) {
    reply(request, response, 404, { error: "该接口不存在" });
    return;
  }

  const data = await loadResearchData();
  if (path === "/api/stations") {
    const query = (url.searchParams.get("q") || "").trim().toLowerCase();
    const stations = mapStations(data).filter(station => !query || [station.name, station.en, station.id, station.zone]
      .some(value => value.toLowerCase().includes(query)));
    reply(request, response, 200, { stations, count: stations.length });
    return;
  }
  if (path === "/api/series") {
    const metricName = (url.searchParams.get("metric") || "ndvi").trim().toLowerCase();
    if (!Object.hasOwn(metrics, metricName)) {
      reply(request, response, 400, { error: "指标不受支持", metrics: Object.keys(metrics) });
      return;
    }
    const metric = metricName as Metric;
    const stationId = (url.searchParams.get("station") || "").trim().toLowerCase();
    const station = data.registry.stations.find(row => row.id.toLowerCase() === stationId);
    if (stationId && !station) {
      reply(request, response, 404, { error: "未找到该站点" });
      return;
    }
    let from: number | null;
    let to: number | null;
    try {
      from = yearBound(url.searchParams.get("from"));
      to = yearBound(url.searchParams.get("to"));
      if (from !== null && to !== null && from > to) throw new RangeError("起始年份晚于结束年份");
    } catch (error) {
      reply(request, response, 400, { error: error instanceof Error ? error.message : "无效的年份范围" });
      return;
    }
    const rseiSeries=metric==='rsei' ? await ecologyRseiSeries(sourceData,newData,station?'station:'+station.id:url.searchParams.get('scope') ?? (url.searchParams.has('bbox')?'bbox':'basin')) : null;
    const baseValues = rseiSeries ? rseiSeries.values : seriesFor(data, metric, station);
    const amended = station && (metric === "temperature" || metric === "precipitation")
      ? workflow.stationSeries(station.id,metric) : undefined;
    const sourceValues = amended?.size ? new Map(baseValues.map(row=>[row.year,row.value])) : null;
    if (sourceValues && amended) for (const [year,value] of amended) sourceValues.set(year,value);
    const values = (sourceValues ? [...sourceValues].map(([year,value])=>({year,value})) : baseValues)
      .filter(row => inStudyYear(row.year) && (from === null || row.year >= from) && (to === null || row.year <= to))
      .sort((left, right) => left.year - right.year);
    const { label, unit, source } = metrics[metric];
    reply(request, response, 200, {
      metric, label, unit, source:values.some(row=>amended?.has(row.year)) ? source+" · 工作台修正档案" : source, station: station?.id ?? null,
      scope: rseiSeries?.scope ?? station?.name ?? (metric === "ndvi" ? "有观测站点均值" : metric === "discharge" ? "站点径流档案" : "流域面平均"),
      ...(rseiSeries ? {maskMode:rseiSeries.maskMode,comparable:rseiSeries.comparable,areaKm2:rseiSeries.areaKm2,coverageKm2:rseiSeries.coverageKm2} : {}),
      values,
    });
    return;
  }

  const ndvi = meanAnnualNdvi(data.ndvi);
  const archive = await getJson<ExpandedRiverArchive>(join(newData, "rivers.source.json")).catch(() => null);
  const floodArchive = await readFloodReplay(newData).catch(() => null);
  const catalog = [...dataCatalog(data, ndvi, archive), ...await archiveCatalog(newData)];
  catalog.push({ id:"water-quality", label:"国考断面水质类别", rows:waterSections.length * waterSnapshots.length,
    unit:"条", startYear:2022, endYear:2024, source:"四川省生态环境厅", kind:"公开监测报告" });
  if (floodArchive) {
    catalog.push({ id:"daily-discharge", label:"历史日流量", rows:floodArchive.rows, unit:"条",
      startYear:Number(floodArchive.start.slice(0,4)), endYear:Number(floodArchive.end.slice(0,4)),
      source:floodArchive.source, kind:"模型再分析" });
  }
  if (path === "/api/catalog") {
    reply(request, response, 200, { datasets: catalog });
    return;
  }
  const contextPaths = ["/assets/source/context-relief.webp", "/assets/source/context-imagery.webp"];
  const [reliefContext,featheredImagery,hiDetail,regionalDem,publicPreview] = await Promise.all([
    ...contextPaths.map(path=>stat(sourceAssets[path]).catch(()=>null)),
    stat(join(sourceData,"tiles_dem","10")).catch(()=>null),
    stat(join(newData,"regional-dem","complete")).catch(()=>null),
    stat(sourceAssets["/assets/source/blue-marble.webp"]).catch(()=>null),
  ]);
  const baseView = {
    ...map,
    modelTerrain:{url:"/api/model-terrain/{z}/{x}/{y}.png",maxZoom:14},
    onlineImagery:{url:"https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg",
      minZoom:0,maxZoom:14,year:"2024 年合成（非实时）",resolution:"10 m 源采样；瓦片显示不代表定位精度",
      attribution:"Sentinel-2 cloudless © EOX · contains modified Copernicus Sentinel data 2024",licenseUrl:"https://maps.eox.at/"},
    imageryManifest:{verified:false,note:"原本地 XYZ 影像未核验覆盖与再分发许可，保持停用。可选 EOX 在线逐级影像；离线使用区域预览。"},
    terrainMaxZoom:hiDetail?.isDirectory() ? 10 : 9,
    ...(reliefContext?.size ? { context:{url:contextPaths[0],bounds:regionalBounds} } : {}),
    ...(featheredImagery?.size ? { fallbackImageUrl:contextPaths[1] } : {}),
    ...(publicPreview?.size ? {fallbackImageUrl:"/assets/source/blue-marble.webp",imagerySource:"NASA Blue Marble · GIBS"} : {}),
    ...(regionalDem?.isFile() ? { regionalTerrain:{ url:"/assets/source/regional-dem/{z}/{x}/{y}.png", bounds:regionalBounds } } : {}),
  };
  const hasMainstem = archive?.layers["river-mainstem.geojson"] && (await stat(join(newData, "river-mainstem.geojson")).catch(()=>null))?.isFile();
  const mapView = archive && hasMainstem ? {
    ...baseView, riverSource:"干流 HydroRIVERS v1.0 · HydroSHEDS © WWF", mainstemProductUrl:archive.product_url,
  } : baseView;
  reply(request, response, 200, {
    studyWindow, stations: mapStations(data), climate: basinClimate(data.climate), ndvi, catalog,
    rseiYears: data.rsei.map(row=>row.year).sort((a,b)=>a-b),
    ndviHistory: Object.fromEntries(data.registry.stations.map(station => [station.id, seriesFor(data, "ndvi", station)])),
    runoffStations: data.registry.stations.filter(station => data.discharge.some(row => row.station === station.name)).map(station => station.id),
    runoff: data.discharge.map(row => ({ station: row.station, year: row.year, mean: row.discharge_mean, min: row.discharge_min, max: row.discharge_max })),
    runoffMonthly: data.monthlyDischarge.map(row => ({ station: row.station, year: row.year, month: row.month, mean: row.discharge_m3s, max: row.discharge_max, days: row.n_days })),
    map: archive ? {
      ...mapView,
      expandedRiverUrl: "/api/layers/expanded-rivers?detail=major",
      expandedRiverSource: archive.attribution,
      expandedRiverBounds: archive.clip_bbox,
      expandedRiverCount: archive.features,
      expandedMajorCount: archive.layers["rivers-major.geojson"]?.features ?? null,
      expandedRiverProductUrl: archive.product_url,
    } : mapView,
  });
}

createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  const rejected=webAccess.reject(request);
  if (rejected) {
    reply(request,response,403,{error:rejected});
    return;
  }
  const origin = request.headers.origin;
  if (!webAccess.origin && origin && (/^http:\/\/(?:localhost|127\.0\.0\.1):517[3-9]$/.test(origin)
    || origin === process.env.JINSHA_WORKBENCH_ORIGIN)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "POST") {
    response.setHeader("Allow", "GET, HEAD, POST");
    reply(request, response, 405, { error: "不支持该请求方法" });
    return;
  }
  try {
    const requestTarget = request.url || "/";
    const rawPath = requestTarget.split("?", 1)[0];
    if (rawPath.includes("\\") || /(?:^|\/)(?:\.|%2e){1,2}(?=\/|$)/i.test(rawPath)) {
      reply(request, response, 400, { error: "无效的请求路径" });
      return;
    }
    const url = new URL(requestTarget, "http://" + host);
    const path = url.pathname;
    if(path.startsWith('/api/model-terrain/')) {
      await serveModelTerrain(request,response,path,readTerrain);
      return;
    }
    if (path.startsWith("/api/")) {
      await api(request, response, url);
      return;
    }
    if (request.method === "POST") {
      response.setHeader("Allow", "GET, HEAD");
      reply(request, response, 405, {error:"此入口只提供查询"});
      return;
    }
    if (path.startsWith("/assets/source/") || path.startsWith('/nearby/') || path.startsWith('/trial/')) {
      const file = sourceAssets[path] || (path.startsWith('/assets/source/')?sourceTile(path):null);
      if (!file || !(await sendFile(request, response, file, 3600))) {
        reply(request, response, 404, { error: "未找到该图层资源" });
      }
      return;
    }
    if (path === "/" && await sendFile(request, response, join(frontDist, "index.html"))) return;
    if (path === "/sw.js" && (
      await sendFile(request, response, join(frontDist, "sw.js"), 0, "application/javascript; charset=utf-8") ||
      await sendFile(request, response, join(workbenchRoot, "public", "sw.js"), 0, "application/javascript; charset=utf-8")
    )) return;
    if (/^\/fonts\/[a-zA-Z0-9_.-]+\.(?:woff2|ttf\.gz)$/.test(path) && (
      await sendFile(request, response, resolve(frontDist, "." + path), 3600) ||
      await sendFile(request, response, resolve(workbenchRoot, "public", "." + path), 3600)
    )) return;
    if (path === "/RELEASE.json" && await sendFile(request,response,join(frontDist,'RELEASE.json'))) return;
    if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path) && await sendFile(request, response, resolve(frontDist, "." + path), 3600)) return;
    if (path === "/") {
      reply(request, response, 200, { service: "金沙江生态工作台", api: "/api/dashboard" });
      return;
    }
    reply(request, response, 404, { error: "未找到该资源" });
  } catch (error) {
    if (response.headersSent) response.destroy(error instanceof Error ? error : undefined);
    else if (error instanceof EcologyInputError || error instanceof WorkflowError) {
      reply(request, response, error.status, {error:error.message});
    }
    else {
      console.error(error instanceof Error ? error.message : String(error));
      reply(request, response, 503, { error: "本地来源数据暂不可用" });
    }
  }
}).listen(port, host, () => {
  console.log("金沙江工作台数据服务 http://" + host + ":" + port+(webAccess.origin?' · 已限制线上入口 '+webAccess.origin:''));
});
