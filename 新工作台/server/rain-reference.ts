// One offline projection for the Node service and the public build. The browser
// consumes its small, in-window result. It never fetches an external climate API.
import {createHash} from 'node:crypto'
import {readFile,stat} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {inStudyYear,studyYears} from './study-window.ts'
import type {RainReferences} from './assessment-review.ts'

const archive=new URL('../data/precipitation/chirps_monthly_025_sample.csv.gz',import.meta.url)
type Point={lon:number;lat:number}
type Station=Point&{id:string}
type Grid=Point&{id:string;monthly:Map<number,Map<number,number|null>>}
let cache:{key:string;value:Promise<RainReferences>}|undefined

function km(a:Point,b:Point){
  const k=Math.PI/180
  const h=Math.sin((a.lat-b.lat)*k/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin((a.lon-b.lon)*k/2)**2
  return 12742*Math.asin(Math.sqrt(h))
}
export function deriveRainReference(csv:string,stations:Station[],sha256:string):RainReferences{
  const grids=new Map<string,Grid>()
  const lines=csv.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/)
  if(lines.shift()!=='date,year,month,grid_id,lon,lat,precip_mm')throw Error('CHIRPS 对照档案列名不匹配')
  for(const line of lines){
    const year=Number(line.slice(0,4))
    if(!inStudyYear(year))continue
    const [date,y,m,id,x,v,p]=line.split(',')
    const month=Number(m),lon=Number(x),lat=Number(v)
    if(+y!==year||!Number.isInteger(month)||month<1||month>12||date!==y+'-'+m.padStart(2,'0')||
        !id||!x||!v||!Number.isFinite(lon)||!Number.isFinite(lat))throw Error('CHIRPS 日期或坐标不匹配')
    if(!grids.has(id))grids.set(id,{id,lon,lat,monthly:new Map()})
    const cell=grids.get(id)!
    if(cell.lon!==lon||cell.lat!==lat)throw Error('CHIRPS 同一格号存在多个坐标')
    if(!cell.monthly.has(year))cell.monthly.set(year,new Map())
    const months=cell.monthly.get(year)!
    months.set(month,months.has(month)||!p?.trim()||!Number.isFinite(+p)||+p<0?null:+p)
  }
  const result:RainReferences={sha256,stations:{}}
  for(const station of stations){
    let nearest:Grid|undefined,distance=Infinity
    for(const cell of grids.values()){
      const d=km(station,cell)
      if(d<distance||(d===distance&&cell.id<nearest!.id)){nearest=cell;distance=d}
    }
    if(!nearest)continue
    const {lon,lat,id,monthly}=nearest
    const years:Record<number,number|null>={}
    for(const year of studyYears){
      const values=[...(monthly.get(year)?.values()??[])]
      years[year]=values.length===12&&values.every(v=>v!==null)?Number(values.reduce<number>((a,b)=>a+b!,0).toFixed(3)):null
    }
    result.stations[station.id]={id,lon,lat,km:Number(distance.toFixed(3)),years}
  }
  return result
}
export async function readRainReference(stations:Station[]){
  const info=await stat(archive)
  const key=JSON.stringify([info.mtimeMs,info.size,stations.map(s=>[s.id,s.lon,s.lat])])
  if(cache?.key===key)return cache.value
  const value=Promise.all([readFile(archive),readFile(new URL('manifest.json',archive),'utf8')]).then(([bytes,text])=>{
    const meta=JSON.parse(text),sha=createHash('sha256').update(bytes).digest('hex')
    if(meta.csvGzipSha256!==sha)throw Error('CHIRPS 文件与清单校验值不一致')
    // Keep the original archive identifier across the filtered offline packages.
    return deriveRainReference(gunzipSync(bytes).toString('utf8'),stations,meta.rawSha256??sha)
  })
  cache={key,value}
  try{return await value} catch(error){if(cache?.value===value)cache=undefined;throw error}
}
