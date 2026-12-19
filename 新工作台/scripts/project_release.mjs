// A fresh projection for the web site, Windows ZIP and server image. No release
// path copies the source climate ledgers or long time series wholesale.
import {mkdir,readFile,realpath,writeFile} from 'node:fs/promises'
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {gunzipSync,gzipSync} from 'node:zlib'
import {inStudyYear,studyRows,studyNdvi,studyFlood,studyWindow,windowId} from '../server/study-window.ts'
import {releaseArchives} from '../server/archives.ts'
import {loadRseiSupport} from '../server/ecology.ts'
import {getEngineeringCatalog} from '../server/operations.ts'
import {auditRelease} from './release_audit.mjs'

const json=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''))
const pick=(object,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(object,key)).map(key=>[key,object[key]]))
const stationKeys=['id','name','en','lon','lat','zone','type','elev','slope','relief','lc','lcSrc','elevSrc','coordSrc']
const annualKeys=['station','station_id','year','temp_c','temp_c_raw','precip_mm','precip_mm_raw','source','updated_at','et_mm']
const monthlyKeys=['station','station_id','year','month','precip_mm','temp_c','temp_c_raw','grid_elev_m','station_elev_m']
export async function sourceProjection(source,{hydrology=false}={}){
  const read=path=>json(join(source,path))
  const registry=await read('stations.json'),ledger=await read('climate.json'),green=await read('gee/annual.json')
  const stations=Object.fromEntries(Object.entries(ledger.stations).map(([key,entry])=>[key,{
    ...pick(entry,['lon','lat','elev','gridElev','lapseCorr']),years:entry.years.filter(([y])=>inStudyYear(Number(y)))
  }]))
  const files={
    'stations.json':{stations:registry.stations.map(row=>pick(row,stationKeys))},
    'climate.json':{...pick(ledger,['source','fetched','note','lapse']),stations},
    'climate_annual.json':studyRows(await read('climate_annual.json')).map(row=>pick(row,annualKeys)),
    'climate_monthly.json':studyRows(await read('climate_monthly.json')).map(row=>pick(row,monthlyKeys)),
    'gee/annual.json':{ndvi:studyNdvi(green.ndvi),evi:studyNdvi(green.evi??{})},
    'rsei/rsei_all.json':studyRows(await read('rsei/rsei_all.json')),
    'basin/jinsha_basin.geojson':await read('basin/jinsha_basin.geojson')
  }
  if(hydrology){
    files['hydro.json']={rivers:(await read('hydro.json')).rivers.map(row=>pick(row,['nm','lvl','p']))}
    files['hydro_annual.json']=studyRows(await read('hydro_annual.json'))
    files['hydro_monthly.json']=studyRows(await read('hydro_monthly.json'))
  }
  return files
}
export async function projectedFlood(data){
  const raw=await readFile(join(data,'flood/glofas-daily.json.gz'))
  return gzipSync(JSON.stringify(studyFlood(JSON.parse(gunzipSync(raw).toString('utf8')))))
}

async function stage(source,data,output){
  if(!source||!data||!output)throw Error('Specify --source, --data and a new --output directory')
  const destination=join(await realpath(dirname(resolve(output))),basename(resolve(output)))
  for(const root of [source,data]){
    const path=relative(await realpath(root),destination)
    if(!isAbsolute(path)&&path!=='..'&&!path.startsWith('..'+sep))throw Error('Cannot stage inside an input archive')
  }
  await mkdir(destination)
  const save=async(name,content)=>{
    const path=join(destination,name)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,Buffer.isBuffer(content)?content:JSON.stringify(content),{flag:'wx'})
  }
  const files=await sourceProjection(source,{hydrology:true})
  for(const [path,content] of Object.entries(files))await save('source/'+path,content)
  await save('data/ecology/rsei-support.json',await loadRseiSupport(data))
  await save('data/engineering/catalog.json',await getEngineeringCatalog(data))
  await save('data/flood/glofas-daily.json.gz',await projectedFlood(data))
  for(const {directory,manifest,bytes} of await releaseArchives(data)){
    await save('data/'+directory+'/manifest.json',manifest)
    await save('data/'+directory+'/'+manifest.file,bytes)
  }
  await save('window.json',{studyWindow,windowId,audit:await auditRelease(destination)})
  console.log('Projected',windowId,'into',destination)
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const {values:{source,data,output}}=parseArgs({options:{source:{type:'string'},data:{type:'string'},output:{type:'string'}}})
  await stage(source,data,output)
}
