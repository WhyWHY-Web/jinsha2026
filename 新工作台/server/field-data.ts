import { createHash,randomUUID } from 'node:crypto'
import { mkdir,readFile } from 'node:fs/promises'
import { dirname,resolve } from 'node:path'
import { WorkflowError } from './workflow.ts'
import { writeRuntimeJson } from './runtime-json.ts'
import type { FieldRecord } from './field-types.ts'

export const fieldColumns=['kind','record_id','object_name','observed_at','lon','lat','west','south','east','north','variable','value','unit','source']
const variables:Record<string,{unit:string;min:number;max:number}>={temperature:{unit:'°C',min:-90,max:65},precipitation:{unit:'mm',min:0,max:12000},soil_moisture:{unit:'%',min:0,max:100},water_level:{unit:'m',min:-1000,max:9000},ndvi:{unit:'1',min:-1,max:1},canopy_height:{unit:'m',min:0,max:150}}
type FieldImport={id:string;at:string;reason:string;records:FieldRecord[]}
type FieldState={revision:number;imports:FieldImport[]}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const identity=(row:FieldRecord)=>[row.kind,row.source,row.recordId,row.variable,row.observedAt].join('|')
function csvRow(line:string) {
  const result:string[]=[];let cell='',quoted=false
  for(let i=0;i<line.length;i++) {
    const character=line[i]
    if(character==='"'){if(quoted && line[i+1]==='"'){cell+='"';i++}else quoted=!quoted}
    else if(character===',' && !quoted){result.push(cell.trim());cell=''}else cell+=character
  }
  if(quoted)throw new Error('引号未闭合；不支持单元格跨行')
  result.push(cell.trim());return result
}
function observedTimestamp(value:string,now:number) {
  const parts=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if(parts) {
    const [,year,month,day,hour,minute,second='0',zone]=parts
    const y=Number(year),m=Number(month),d=Number(day)
    const days=[31,y%4===0 && (y%100!==0 || y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31]
    const validZone=zone==='Z' || Number(zone.slice(1,3))<=23 && Number(zone.slice(4,6))<=59
    if(m>=1 && m<=12 && d>=1 && d<=days[m-1] && Number(hour)<24 && Number(minute)<60 && Number(second)<60 && validZone) {
      const timestamp=Date.parse(value)
      if(Number.isFinite(timestamp) && timestamp<=now+60_000 && timestamp>=Date.UTC(1900,0,1))return timestamp
    }
  }
  throw new Error('观测时间需为带时区的有效 ISO 时间，不能使用未来日期；原文：'+value)
}
export function previewFieldCsv(csv:unknown,state:FieldState={revision:0,imports:[]},now=Date.now()) {
  if(typeof csv!=='string' || Buffer.byteLength(csv)>12000)throw new WorkflowError('CSV 文件每批最多 12 KB')
  const lines=csv.replace(/^\uFEFF/,'').split(/\r?\n/)
  const count=lines.filter(line=>line.trim()).length
  if(count<2 || count>201)throw new WorkflowError('CSV 需要 1–200 条记录')
  let columns:string[]
  try{columns=csvRow(lines[0])}catch(error){throw new WorkflowError((error as Error).message)}
  if(columns.length!==fieldColumns.length || fieldColumns.some(key=>!columns.includes(key)))throw new WorkflowError('CSV 字段不完整，请使用下载的模板')
  const existing=new Map(state.imports.flatMap(batch=>batch.records.map(row=>[identity(row),row] as const)))
  const records:FieldRecord[]=[],errors:{line:number;message:string;raw:string}[]=[];let duplicates=0
  for(let index=1;index<lines.length;index++) {
    if(!lines[index].trim())continue
    try {
      const cells=csvRow(lines[index]);if(cells.length!==columns.length)throw new Error('列数与标题不一致')
      const row=Object.fromEntries(columns.map((key,at)=>[key,cells[at]])),spec=variables[row.variable]
      if(!['sensor','uav'].includes(row.kind))throw new Error('kind 仅支持 sensor 或 uav')
      if(!row.record_id || row.record_id.length>100 || !row.object_name || row.object_name.length>80 || row.source.length<2 || row.source.length>250)throw new Error('必须填写记录号、对象名和真实来源')
      const timestamp=observedTimestamp(row.observed_at,now)
      if(!spec || row.unit!==spec.unit)throw new Error('变量或单位不匹配：temperature/°C、precipitation/mm、soil_moisture/%、water_level/m、ndvi/1、canopy_height/m')
      const value=row.value===''?null:Number(row.value)
      if(value!==null && (!Number.isFinite(value) || value<spec.min || value>spec.max))throw new Error('数值超出变量范围；缺测请留空，零值可正常导入')
      let lon:number|null=null,lat:number|null=null,bbox:number[]|null=null
      if(row.kind==='sensor') {
        lon=row.lon===''?NaN:Number(row.lon);lat=row.lat===''?NaN:Number(row.lat)
        if(!Number.isFinite(lon) || !Number.isFinite(lat) || lon< -180 || lon>180 || lat< -85 || lat>85)throw new Error('传感器记录必须提供有效 WGS84 lon、lat')
      } else {
        const fields=['west','south','east','north'];bbox=fields.map(key=>row[key]===''?NaN:Number(row[key]))
        if(bbox.some(value=>!Number.isFinite(value)) || bbox[0]< -180 || bbox[2]>180 || bbox[1]< -85 || bbox[3]>85 || bbox[0]>=bbox[2] || bbox[1]>=bbox[3])throw new Error('无人机区域记录必须提供真实 west、south、east、north，不能伪装成站点实测')
      }
      const record:FieldRecord={kind:row.kind as FieldRecord['kind'],recordId:row.record_id,name:row.object_name,observedAt:new Date(timestamp).toISOString(),lon,lat,bbox,variable:row.variable,value,unit:row.unit,source:row.source,quality:'manual_pending_review'}
      const key=identity(record),old=existing.get(key)
      if(old){if(hash(old)!==hash(record))throw new Error('同一源记录已有不同数值或空间范围，请先复核，不能直接覆盖');duplicates++;continue}
      existing.set(key,record);records.push(record)
    }catch(error){errors.push({line:index+1,message:(error as Error).message,raw:lines[index]})}
  }
  return {revision:state.revision,records,errors,duplicates,previewHash:hash({revision:state.revision,records,errors,duplicates})}
}
export function createFieldDataStore(file:string,legacyFile?:string) {
  let state:FieldState={revision:0,imports:[]},tail=Promise.resolve()
  async function persist(next:FieldState) {
    await mkdir(dirname(file),{recursive:true})
    await writeRuntimeJson(file,next)
    state=next
  }
  const ready=(async()=>{
    try{state=JSON.parse(await readFile(file,'utf8'));return}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
    if(legacyFile && resolve(legacyFile)!==resolve(file)){
      let legacy:string
      try{legacy=await readFile(legacyFile,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error}
      await persist(JSON.parse(legacy))
    }
  })()
  void ready.catch(console.error)
  return {
    async list(){await ready;return state},
    async preview(csv:unknown){await ready;return previewFieldCsv(csv,state)},
    async commit(input:Record<string,unknown>) {
      const operation=tail.then(async()=>{
        await ready
        const preview=previewFieldCsv(input.csv,state)
        if(preview.previewHash!==input.previewHash)throw new WorkflowError('导入预览已变化，请重新预览',409)
        if(preview.errors.length || !preview.records.length)throw new WorkflowError('有错误或没有新增记录，不能发布导入')
        if(typeof input.reason!=='string' || input.reason.trim().length<3 || input.reason.length>600)throw new WorkflowError('请填写至少 3 字的来源与导入说明')
        const batch:FieldImport={id:randomUUID(),at:new Date().toISOString(),reason:input.reason.trim(),records:preview.records}
        const next={revision:state.revision+1,imports:[...state.imports,batch]}
        await persist(next)
        return batch
      })
      tail=operation.then(()=>{},()=>{});return operation
    },
  }
}
