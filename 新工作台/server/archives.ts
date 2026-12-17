import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { createGunzip,gzipSync } from 'node:zlib'
import {createHash} from 'node:crypto'
import {inStudyDate,studyWindow,windowId} from './study-window.ts'

const directories = ['ghcn', 'precipitation', 'landcover', 'scientific']

type Archive = {
  elements?:Record<string,{rows:number;unit?:string}>
  id: string; label: string; source: string; kind: string; rows: number; file: string;
  unit?: string; description?: string; startYear?: number; endYear?: number; licenseUrl?: string; sourceUrl?: string
}

type StationMeta={stationId:string;name:string;lat:number;lon:number;elevation_m:number}
type Source = {manifest:Archive;path:string}
const cache=new Map<string,{version:string;value:Promise<{manifest:Archive;data:Buffer}>}>()

// These two source contracts have single-line fields and an unquoted date column.
// Keep a compressed projection so serving the catalog never re-scans a million rows.
async function project({path,manifest}:Source) {
  const info=await stat(path)
  const version=windowId+'-'+info.mtimeMs+'-'+info.size+'-'+JSON.stringify(manifest)
  const previous=cache.get(path)
  if(previous?.version===version)return previous.value
  const value=(async()=>{
    const lines:string[]=[], dates=new Set<string>(), byYear:Record<string,number>={}
    const byStation=new Map<string,{firstDate:string;lastDate:string;rows:number;elements:Record<string,number>}>()
    const source=createReadStream(path),stream=createGunzip()
    source.once('error',err=>stream.destroy(err))
    source.pipe(stream)
    let dateColumn=-1,minimum=Infinity,maximum=-Infinity
    try {
      for await(const line of createInterface({input:stream,crlfDelay:Infinity})) {
        if(!lines.length) {
          dateColumn=csvRow(line.replace(/^\uFEFF/,'')).indexOf('date')
          if(dateColumn<0)throw new Error('时序档案缺少日期列')
          lines.push(line)
          continue
        }
        const fields=line.split(','),date=fields[dateColumn]
        if(!date || !inStudyDate(date))continue
        dates.add(date)
        const y=date.slice(0,4)
        byYear[y]=(byYear[y] ?? 0)+1
        if(dateColumn===1) {
          const [id,,key]=fields
          const st=byStation.get(id) ?? {firstDate:date,lastDate:date,rows:0,elements:{} as Record<string,number>}
          if(date<st.firstDate)st.firstDate=date
          if(date>st.lastDate)st.lastDate=date
          st.rows++
          st.elements[key]=(st.elements[key] ?? 0)+1
          byStation.set(id,st)
        } else {
          const rain=Number(fields.at(-1))
          minimum=Math.min(minimum,rain)
          maximum=Math.max(maximum,rain)
        }
        lines.push(line)
      }
    } finally {source.destroy();stream.destroy()}
    const sorted=[...dates].sort(),first=sorted[0],last=sorted.at(-1)
    if(!first || !last)throw new Error('当前时段无有效日期')
    const data=gzipSync(lines.join('\n')+'\n')
    const sha256=createHash('sha256').update(data).digest('hex')
    const raw=manifest as Archive & {stations?:StationMeta[];csvGzipSha256?:string;gridPoints?:number;rawSha256?:string}
    const stations=raw.stations?.filter(st=>byStation.has(st.stationId)).map(st=>({...st,...byStation.get(st.stationId)}))
    const slice={...manifest,rows:lines.length-1,startYear:Number(first.slice(0,4)),endYear:Number(last.slice(0,4)),
      researchWindow:studyWindow,rawSha256:raw.rawSha256 ?? (manifest as {sha256?:string}).sha256 ?? raw.csvGzipSha256,
      sizeBytes:data.byteLength,rowsByYear:byYear,
      ...(stations?{sha256,stations,stationCount:stations.length,startDate:first,endDate:last,
        elements:Object.fromEntries([...new Set(stations.flatMap(s=>Object.keys(s.elements ?? {})))].map(key=>[key,{
          ...manifest.elements?.[key],rows:stations.reduce((sum,s)=>sum+(s.elements?.[key]??0),0)
        }]))}
      :{csvGzipSha256:sha256,startMonth:first,endMonth:last,months:sorted.length,
        minimumPrecipMm:minimum,maximumPrecipMm:maximum,missingRows:raw.gridPoints?raw.gridPoints*sorted.length-lines.length+1:undefined})}
    return {manifest:slice,data}
  })()
  cache.set(path,{version,value})
  value.catch(()=>{if(cache.get(path)?.value===value)cache.delete(path)})
  return value
}

const temporal=(m:Archive)=>m.startYear!==undefined && m.endYear!==undefined &&
  (m.startYear<studyWindow.from || m.endYear>studyWindow.to)
async function sources(root: string) {
  const archives = await Promise.all(directories.map(async directory => {
    const folder = join(root, directory)
    try {
      const manifest: Archive = JSON.parse(await readFile(join(folder,'manifest.json'),'utf8'))
      if (!/^[a-z0-9_-]+$/i.test(manifest.id) || !manifest.file || basename(manifest.file)!==manifest.file || !manifest.file.endsWith('.csv.gz')) return null
      const path = join(folder,manifest.file)
      if (!(await stat(path)).isFile()) return null
      return { directory,manifest,path }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }))
  return archives.filter(archive => archive !== null)
}

export async function archiveCatalog(root: string) {
  return Promise.all((await sources(root)).map(async source => {
    const manifest=temporal(source.manifest)?(await project(source)).manifest:source.manifest
    return {...manifest,unit:manifest.unit ?? '条',queryable:true}
  }))
}

export async function releaseArchives(root:string){
  const entries=await sources(root)
  if(entries.length!==directories.length||new Set(entries.map(row=>row.manifest.id)).size!==directories.length)
    throw new Error('发布档案缺失或编号重复')
  return Promise.all(entries.map(async entry=>{
    const {directory,manifest,path}=entry
    if(directory==='ghcn'||directory==='precipitation'){
      const slice=await project(entry)
      return {directory,manifest:slice.manifest,bytes:slice.data}
    }
    return {directory,manifest,bytes:await readFile(path)}
  }))
}

function csvRow(line: string): string[] {
  const fields: string[] = []
  let value = '', quoted = false
  for (let index=0; index<line.length; index++) {
    const next = line[index]
    if (next === '"') {
      if (quoted && line[index+1] === '"') { value += '"'; index++ }
      else quoted = !quoted
    } else if (next === ',' && !quoted) {
      fields.push(value)
      value = ''
    } else value += next
  }
  fields.push(value)
  return fields
}

export async function readArchive(root: string, id: string, filter: {
  query: string; year?: string; limit: number; offset: number
}) {
  const archive = (await sources(root)).find(({manifest})=>manifest.id===id)
  if (!archive) return null
  const manifest=temporal(archive.manifest)?(await project(archive)).manifest:archive.manifest
  const input = createReadStream(archive.path)
  const decoded = createGunzip()
  input.on('error', error => decoded.destroy(error))
  input.pipe(decoded)
  const rows = createInterface({ input:decoded, crlfDelay:Infinity })
  try {
    let columns: string[] = []
    let dateIndex = -1, matched = 0, hasMore = false
    const result: string[][] = []
    for await (const line of rows) {
      if (!columns.length) {
        columns = csvRow(line.replace(/^\uFEFF/,''))
        dateIndex = columns.findIndex(column => ['year','date','month'].includes(column.toLowerCase()))
        continue
      }
      if (!line || filter.query && !line.toLowerCase().includes(filter.query)) continue
      const record = csvRow(line)
      if (record.length !== columns.length) continue
      if (dateIndex>=0 && !inStudyDate(record[dateIndex]))continue
      if (filter.year && dateIndex >= 0 && record[dateIndex].slice(0,4)!==filter.year) continue
      if (filter.year && dateIndex < 0 && String(archive.manifest.startYear)!==filter.year) continue
      if (matched++ < filter.offset) continue
      if (result.length >= filter.limit) { hasMore=true; break }
      result.push(record)
    }
    return { archive:manifest, columns, rows:result, nextOffset:hasMore?filter.offset+result.length:null }
  } finally {
    rows.close()
    decoded.destroy()
    input.destroy()
  }
}
