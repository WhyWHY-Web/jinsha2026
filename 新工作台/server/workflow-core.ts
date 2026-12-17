import {climateLimits,inStudyYear,windowLabel} from './study-window.ts'
export type Field = 'temperature' | 'precipitation'
export type Amendment = {
  stationIds:string[];field:Field;year:number;value:number;source:string;reason:string
}
export type JournalEntry = Amendment & {id:number;createdAt:string;reverted:boolean;revertedAt:string|null}
export type ClimateRow = {station:string;year:number;temp_c:number|null;precip_mm:number|null}
export type WorkflowStation = {id:string;name:string;en?:string;lon:number;lat:number;zone?:string}
type Correction = Pick<JournalEntry,'id'|'value'|'source'|'reason'|'createdAt'>
export type ClimateOverrides = Record<string,{
  temp?:number;precip?:number;records?:Partial<Record<'temp'|'precip',Correction>>
}>

export const fields = {
  temperature:{climate:'temp_c',key:'temp',name:'年均气温',unit:'°C',...climateLimits.temp},
  precipitation:{climate:'precip_mm',key:'precip',name:'年降水量',unit:'mm',...climateLimits.precip},
} as const

export class WorkflowError extends Error {
  status:number
  constructor(message:string,status=400) {super(message);this.status=status}
}

function requiredText(value:unknown,label:string,max:number) {
  if(typeof value!=='string' || !value.trim() || value.trim().length>max)throw new WorkflowError(label+'须为 1–'+max+' 个字符')
  return value.trim()
}

export function amendmentFrom(input:Record<string,unknown>,stations:WorkflowStation[],climate:ClimateRow[]):Amendment {
  if(!input || typeof input!=='object' || Array.isArray(input))throw new WorkflowError('需要一个 JSON 对象')
  const {stationIds,field,year,value}=input
  if(!Array.isArray(stationIds) || !stationIds.length || stationIds.length>stations.length
    || stationIds.some(id=>typeof id!=='string' || !stations.some(station=>station.id===id)))throw new WorkflowError('请在流域台账中选择有效站点')
  if(!inStudyYear(year))throw new WorkflowError('请输入 '+windowLabel+' 年内的研究年份',422)
  if(!climate.some(row=>row.year===year))throw new WorkflowError('该年份不在可评估的年度气候档案中')
  if(field!=='temperature' && field!=='precipitation')throw new WorkflowError('可修正字段为年均气温和年降水量')
  const {low,high,name,unit}=fields[field]
  if(typeof value!=='number' || !Number.isFinite(value) || value<low || value>high)throw new WorkflowError(name+'应在 '+low+'–'+high+' '+unit+' 范围内')
  return {stationIds:[...new Set(stationIds as string[])],field,year,value,
    source:requiredText(input.source,'资料来源',300),reason:requiredText(input.reason,'修正说明',600)}
}

export function revisionFrom(input:Record<string,unknown>):number {
  if(!input || typeof input.revision!=='number' || !Number.isSafeInteger(input.revision) || input.revision<0)throw new WorkflowError('请先获取当前版本后提交')
  return input.revision
}

export function workflowOverrides(entries:readonly JournalEntry[],year:number):ClimateOverrides {
  const output:ClimateOverrides=Object.create(null)
  if(!inStudyYear(year))return output
  for(const row of entries) {
    if(row.reverted || row.year!==year)continue
    for(const id of row.stationIds) {
      const entry=output[id] ?? (output[id]={}),key=fields[row.field].key
      entry[key]=row.value
      ;(entry.records ??= {})[key]={id:row.id,value:row.value,source:row.source,reason:row.reason,createdAt:row.createdAt}
    }
  }
  return output
}

export function workflowStationSeries(entries:readonly JournalEntry[],id:string,field:Field) {
  return new Map(entries.filter(row=>inStudyYear(row.year) && !row.reverted && row.field===field && row.stationIds.includes(id)).map(row=>[row.year,row.value]))
}

// Read both climate series at one revision. Never substitute basin averages for a missing station.
export function researchClimate({stations,climate}:{stations:WorkflowStation[];climate:ClimateRow[]},
  stationSeries:(id:string,field:Field)=>Map<number,number>,revision:number) {
  const values=Object.fromEntries(stations.map(station=>{
    const rain=stationSeries(station.id,'precipitation'),temp=stationSeries(station.id,'temperature')
    const original=new Map(climate.filter(row=>row.station===station.name).map(row=>[row.year,row]))
    const years=new Set([...original.keys(),...rain.keys(),...temp.keys()])
    return [station.id,Object.fromEntries(Array.from([...years].filter(inStudyYear),year=>[year,{
      rain:rain.get(year) ?? original.get(year)?.precip_mm ?? null,
      temp:temp.get(year) ?? original.get(year)?.temp_c ?? null,
      rainChanged:rain.has(year),tempChanged:temp.has(year)
    }]))]
  }))
  return {revision,values}
}

export function amendmentPreview(change:Amendment,stations:WorkflowStation[],climate:ClimateRow[],applied:ClimateOverrides,revision:number) {
  const meta=fields[change.field]
  const previous=change.stationIds.map(id=>{
    const name=stations.find(station=>station.id===id)!.name
    const original=climate.find(row=>row.station===name && row.year===change.year)?.[meta.climate] ?? null
    return {stationId:id,name,original,value:applied[id]?.[meta.key] ?? original}
  })
  return {revision,previous,count:previous.length}
}
