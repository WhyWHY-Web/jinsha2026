import {studyRows,studyWindow,inStudyYear} from '../server/study-window.ts'
import type { StudySettings,StudyClimate,Screen,StudyRow } from './rain-study'
import { plans,shortlist,inspection,type Plan,ruleVersion,fieldId,studyReason,replayStudy } from './rain-study.ts'
import { csvField } from './assessment-export.ts'
import { fieldColumns } from '../server/field-core.ts'
import type { Dashboard } from './data'

const csv=(rows:unknown[][])=>'\uFEFF'+rows.map(row=>row.map(csvField).join(',')).join('\r\n')
export function fieldTemplate(rows:StudyRow[],settings:StudySettings,revision:number) {
  // Coordinates belong to the actual field observation. Do not pre-fill station centroids.
  return csv([fieldColumns,...rows.flatMap(({station})=>['soil_moisture','ndvi'].map(variable=>[
    'sensor',fieldId(station.id,settings,revision),station.name,'','','','','','','',variable,'',variable==='ndvi'?'1':'%',''
  ]))])
}
export const decisions=['待判读','安排复测','补充影像','暂缓外业'] as const
export type Review={decision:typeof decisions[number];note:string;updated:string}
export function planCsv(rows:StudyRow[],settings:StudySettings,revision:number,method:string,reviews:Record<string,Review>={}) {
  return csv([['研究版本','站点任务号','选站方式','气候修订号','对照年','研究年','NDVI 最小降幅（须下降）','最多站数','站点','项目分区','站点经度（仅定位）','站点纬度（仅定位）','NDVI 基期','NDVI 研究年','ΔNDVI','基期降水 mm','研究年降水 mm','Δ降水 mm','Δ气温 °C','固定林地占比 %','筛选依据','遥感核查','样地复测','实测样地编号','复查日期','核查人员','材料来源','结论与限制','前五年 NDVI 最低值','前五年 NDVI 中位数','距最低值','核查建议','人工判读','影像日期、编号与理由','记录时间 UTC'],
    ...rows.map(row=>[ruleVersion,fieldId(row.station.id,settings,revision),method,revision,settings.base,settings.year,
      method===plans.low?'不参与筛选':settings.drop,settings.budget,row.station.name,row.station.zone,row.station.lon,row.station.lat,row.before.ndvi,row.now.ndvi,
      row.ndvi,row.before.rain,row.now.rain,row.rain,row.temp,row.forest,method===plans.low?'严格低于此前连续五年最低值':studyReason(row),
      '核对同季云影、岸线与用地变化','同坡向和植被类型设置参照，记录土壤水分、冠层及幼苗更新','','','','','',row.floor,row.median,row.gap,inspection(row),
      reviews[row.station.id]?.decision ?? '待判读',reviews[row.station.id]?.note,reviews[row.station.id]?.updated])])
}
export function evidence(data:Dashboard,climate:StudyClimate,settings:StudySettings,screen:Screen,scope:string,plan:Plan='decline',selectedStationId?:string) {
  const years=studyRows(data.ndvi).map(row=>row.year)
  return {version:ruleVersion,studyWindow,climateSource:settings.source ?? 'annual',createdAt:new Date().toISOString(),scope,selectedStationId,settings,plan,fieldSelection:shortlist(screen,plan).slice(0,settings.budget).map(row=>row.station.id),climateRevision:climate.revision,
    support:'项目站点。林地为固定 5 km 背景。年降水和气温为 NASA POWER MERRA-2 '+(settings.source==='ledger'?'台账档案，不应用年度修正。':'年度档案，包含已确认修正。')+'NDVI 为 MODIS MOD13Q1 站点缓冲区年值。',
    methods:'两期 NDVI、降水齐全。NDVI 严格下降且降幅达到所选值，联合组另要求降水增加。按降幅降序，同值按站点 ID 排序。历史对照两组等额。独立检测五年新低时，要求研究年 NDVI 严格低于之前连续五个完整年度最低值，按低出幅度排序，不使用降幅门槛，不参与上述历史对照。次年相对基期仍达到相同下降条件记作命中。任一入选站缺次年资料则整年不比较。',
    workloadMethod:'另按逐年实际名额比较增雨且降绿、仅按降幅等额、仅按降幅用足可用名额。保留零入选轮次。随访缺测单列，漏选只统计有随访且达到次年条件但未入选的站次。',
    limits:'按当前档案回放，未重建发布延迟。重复站次和名单重叠，不能解释为独立地面验证、治理成效或因果关系。',
    inputs:data.stations.map(({id,name,zone,elevation,lon,lat,cover})=>({id,name,zone,elevation,lon,lat,cover,
      climate:Object.fromEntries(Object.entries(climate.values[id] ?? {}).filter(([y])=>inStudyYear(Number(y)))),ndvi:studyRows(data.ndviHistory?.[id] ?? [])})),
    years,screen:screen.rows.map(row=>({id:row.station.id,reason:studyReason(row),ndvi:row.ndvi,rain:row.rain,temp:row.temp,forest:row.forest,priorMinimum:row.floor,priorMedian:row.median,gap:row.gap,low:row.low,inspection:inspection(row)})),
    joint:screen.priority.map(row=>row.station.id),simple:screen.baseline.map(row=>row.station.id),
    fieldDeclineOnly:screen.rows.filter(row=>row.decline).slice(0,settings.budget).map(row=>row.station.id),
    replay:replayStudy(data,climate,settings,years)}
}
