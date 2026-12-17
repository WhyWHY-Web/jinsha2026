import {inStudyYear,studyYears,validClimate} from './study-window.ts'

export type MonthRow={
  station:string;station_id?:number;year:number;month:number;temp_c:number;precip_mm:number
  temp_c_raw?:number;grid_elev_m?:number;station_elev_m?:number
}
type Annual={station_id?:number;year:number;temp_c:number|null;precip_mm:number|null}
type IndexRow=[string|number,number|null]
type RainCell={id:string;lon:number;lat:number;km:number;years:Record<number,number|null>}
export type RainReferences={sha256:string;stations:Record<string,RainCell>}
type Inputs={temp:number;precip:number}
type Modeled={eei:number;risk:number;grade:string;modeledRain:number}
type Flag={code:string;message:string}
export const assessmentChecks={
  version:'annual-input-check-v2',
  monthly:'月温取 12 个月等权均值，月雨量求和。容差分别为 0.01 ℃ 和 0.65 mm，含各月与年度末位舍入。',
  elevation:'以台账 6.5 ℃/km 对照月表原温与高程的算术关系，不能据此认定年度订正履历。月表与站点登记高差 ≥ 200 m 提醒。',
  source:'年度档案与台账相差超过 1 ℃、年雨量相差 ≥ 100 mm 或 10% 提醒。换源保持同一背景、情景与人工修订。',
  change:'变化绝对值达到 1 ℃、250 mm、NDVI 0.05、EEI 2 分、风险 5 分或降水变化达基期 30% 时复核。仅为项目复核线。',
  history:'同站、同跨度原档案差值，去掉与本次两端重叠的对照，至少 5 对且 MAD 非零才检查偏离中位数超过 3.5 × 1.4826 MAD 的情况。',
  evidence:'CHIRPS v2 为 0.05° 像元、0.25° 间隔取样，使用最近采样中心，两期各需 12 个不同月份。EVI 与 NDVI 是同档案旁证。均不能替代现场核查。',
  caveat:'固定背景下 EEI 年际差只由降水驱动。气温影响风险代理项，NDVI 未进入 EEI。未触发规则不等于实地证实。',
} as const
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
const round=(n:number)=>Number(n.toFixed(6))
const diff=(a:number|null|undefined,b:number|null|undefined)=>finite(a)&&finite(b)?round(a-b):null
const single=(values:unknown[])=>values.length&&values.every(v=>v===values[0])&&finite(values[0])?values[0]:null
const opposite=(x:number|null,y:number|null)=>x!==null&&y!==null&&x*y<0
const magnitude=(value:number|null)=>Math.abs(value??0)

export function checkMonths(ms:MonthRow[],record?:Annual){
  const months=new Set(ms.filter(m=>Number.isInteger(m.month)&&m.month>=1&&m.month<=12).map(m=>m.month)).size
  const complete=ms.length===12&&months===12&&new Set(ms.map(m=>m.station_id)).size===1&&
    ms.every(m=>m.year===(record?.year??ms[0].year)&&m.station===ms[0].station&&
      (record?.station_id==null||m.station_id===record.station_id))
  const temp=complete&&ms.every(m=>validClimate('temp',m.temp_c))?round(ms.reduce((a,m)=>a+m.temp_c,0)/12):null
  const precip=complete&&ms.every(m=>validClimate('precip',m.precip_mm))?round(ms.reduce((a,m)=>a+m.precip_mm,0)):null
  const stationM=complete?single(ms.map(m=>m.station_elev_m)):null
  const gridM=complete?single(ms.map(m=>m.grid_elev_m)):null
  const expected=stationM!==null&&gridM!==null?round(.0065*(gridM-stationM)):null
  const lapseError=expected!==null&&temp!==null&&ms.every(m=>finite(m.temp_c_raw))
    ?round(Math.max(...ms.map(m=>Math.abs(m.temp_c-m.temp_c_raw!-expected)))):null
  const rainDelta=diff(record?.precip_mm,precip),tempDelta=diff(record?.temp_c,temp)
  const ok=rainDelta!==null&&tempDelta!==null&&Math.abs(rainDelta)<=.650001&&Math.abs(tempDelta)<=.010001
  return {months,rows:ms.length,complete,temp,precip,stationM,gridM,expected,lapseError,rainDelta,tempDelta,ok}
}

function midpoint(list:number[]){
  const s=[...list].sort((a,b)=>a-b)
  return (s[(s.length-1)>>1]+s[s.length>>1])/2
}
export function unusualChange(y:number,base:number,value:number|null,read:(year:number)=>number|null|undefined){
  const other:number[]=[]
  const lag=y-base
  if(lag)for(const at of studyYears){
    const earlier=at-lag
    if(!inStudyYear(earlier)||[at,earlier].some(t=>t===y||t===base))continue
    const d=diff(read(at),read(earlier))
    if(d!==null)other.push(d)
  }
  const n=other.length
  if(n<5||value===null)return {n,z:null}
  const middle=midpoint(other),mad=midpoint(other.map(v=>Math.abs(v-middle)))
  return {n,z:mad>1e-9?round((value-middle)/(1.4826*mad)):null}
}

type StationContext={
  id:string;name:string;elevation:number;year:number;before:number|null;months:MonthRow[];annual:Annual[]
  ledger:[string|number,number,number,number][];ndvi:IndexRow[];evi:IndexRow[]
  rain?:RainCell;current:Partial<Inputs>;earlier:Partial<Inputs>;evaluate?:(v:Inputs)=>Modeled
}
export function reviewStation(c:StationContext){
  const {id,name,elevation,annual,rain,year,before}=c
  const flags:Flag[]=[]
  const warn=(code:string,message:string)=>flags.push({code,message})
  const index=(rows:IndexRow[],y:number)=>rows.find(r=>Number(r[0])===y)?.[1]??null
  function at(y:number,amendment:Partial<Inputs>){
    const original=annual.find(r=>r.year===y)
    const t=amendment.temp??original?.temp_c,p=amendment.precip??original?.precip_mm
    const temp=validClimate('temp',t)?t:null,precip=validClimate('precip',p)?p:null
    const actual=temp!==null&&precip!==null?c.evaluate?.({temp,precip}):null
    if(!actual)warn('incomplete',y+' 年气候或背景资料不足，保留有效观测，不计算综合评分')
    const ledger=c.ledger.find(r=>Number(r[0])===y)
    const other=ledger&&actual?c.evaluate?.({temp:amendment.temp??ledger[1],precip:amendment.precip??ledger[2]}):null
    const station_id=original?.station_id??annual.find(r=>r.station_id!=null)?.station_id
    const monthly=checkMonths(c.months.filter(m=>m.year===y),{temp_c:null,precip_mm:null,...original,year:y,station_id})
    const archiveRainDelta=diff(original?.precip_mm,ledger?.[2]),archiveTempDelta=diff(original?.temp_c,ledger?.[1])
    const gradeFlip=other&&actual?other.grade!==actual.grade:null
    const ndvi=index(c.ndvi,y),evi=index(c.evi,y)
    const manual=finite(amendment.temp)||finite(amendment.precip)
    if(manual)warn('manual',y+' 年采用人工修订，月年核对仍使用原档')
    if(!monthly.complete)warn('months',y+' 年月表不完整、月份重复或站号不一致')
    else if(!monthly.ok)warn('monthlyMismatch',y+' 年月表汇总与年度档案不符或缺少有效值')
    if(monthly.lapseError===null||monthly.lapseError>.010001)warn('lapse',y+' 年月表温度订正关系无法核对')
    if(monthly.stationM!==null&&Math.abs(monthly.stationM-elevation)>=200)
      warn('elevation',y+' 年月表站高 '+monthly.stationM+' m，登记高程 '+elevation+' m')
    if(!ledger)warn('noLedger',y+' 年无可配对台账')
    else {
      if(magnitude(archiveTempDelta)>1)warn('temperatureSource',y+' 年档案与台账温差 '+archiveTempDelta+' ℃')
      if(magnitude(archiveRainDelta)>=100||(ledger[2]>0&&magnitude(archiveRainDelta)>=.1*ledger[2]))
        warn('rainSource',y+' 年档案与台账雨量差 '+archiveRainDelta+' mm')
      if(gradeFlip)warn('gradeFlip',y+' 年换用台账后 EEI 等级从 '+actual!.grade+' 变为 '+other!.grade)
    }
    if(ndvi===null)warn('ndviMissing',y+' 年 NDVI 缺失、重复或越界，无法判断绿度')
    return {year:y,temp,precip,ndvi,evi,monthly,archiveRainDelta,archiveTempDelta,manual,gradeFlip,
      originalTemp:original?.temp_c??null,originalRain:original?.precip_mm??null,ledgerTemp:ledger?.[1]??null,ledgerRain:ledger?.[2]??null,
      chirps:rain?.years[y]??null,eei:actual?round(actual.eei):null,risk:actual?round(actual.risk):null,modeledRain:actual?round(actual.modeledRain):null,
      grade:actual?.grade??null,ledgerGrade:other?.grade??null,ledgerEei:other?round(other.eei):null,ledgerRisk:other?round(other.risk):null}
  }
  const current=at(year,c.current)
  const earlier=before===null?null:before===year?current:at(before,c.earlier)
  const delta=earlier?{
    temp:diff(current.temp,earlier.temp),precip:diff(current.precip,earlier.precip),
    ndvi:diff(current.ndvi,earlier.ndvi),evi:diff(current.evi,earlier.evi),chirps:diff(current.chirps,earlier.chirps),
    eei:diff(current.eei,earlier.eei),ledgerEei:diff(current.ledgerEei,earlier.ledgerEei),
    risk:diff(current.risk,earlier.risk),ledgerRisk:diff(current.ledgerRisk,earlier.ledgerRisk)
  }:null
  const unusual=delta&&earlier?{
    precip:unusualChange(year,earlier.year,delta.precip,y=>annual.find(a=>a.year===y)?.precip_mm),
    temp:unusualChange(year,earlier.year,delta.temp,y=>annual.find(a=>a.year===y)?.temp_c),
    ndvi:unusualChange(year,earlier.year,delta.ndvi,y=>index(c.ndvi,y))
  }:null
  if(delta&&earlier&&before!==year&&unusual){
    const largeRain=magnitude(delta.precip)>=250||(earlier.precip!==null&&earlier.precip>0&&magnitude(delta.precip)>=earlier.precip*.3)
    if(largeRain||magnitude(unusual.precip.z)>3.5)warn('rainJump','年降水变化 '+delta.precip+' mm，需核对空间代表性')
    if(magnitude(delta.temp)>=1||magnitude(unusual.temp.z)>3.5)warn('tempJump','年均气温变化 '+delta.temp+' ℃')
    if(magnitude(delta.ndvi)>=.05||magnitude(unusual.ndvi.z)>3.5){
      warn('greenJump','NDVI 变化 '+delta.ndvi+'，需核对同季影像和质量掩膜')
      if(delta.evi===null)warn('evi','EVI 缺测，无法同源对照')
    }
    if(opposite(delta.ndvi,delta.evi))warn('evi','同源 EVI 与 NDVI 变化方向相反，需结合影像质量核对')
    if(delta.eei!==null&&Math.abs(delta.eei)>=2)warn('eeiJump','EEI 变化 '+delta.eei.toFixed(3)+' 分，核查降水输入')
    if(delta.risk!==null&&Math.abs(delta.risk)>=5)warn('riskJump','风险敏感性变化 '+delta.risk.toFixed(3)+' 分')
    if(delta.chirps===null)warn('noGrid','邻近 CHIRPS 采样点月份不完整或不可用')
    else if(opposite(delta.precip,delta.chirps))warn('rainDirection','CHIRPS 邻近采样与采用雨量的变化方向相反')
    if(opposite(delta.eei,delta.ledgerEei))warn('eeiFlip','换用台账后 EEI 变化方向相反')
    if(opposite(delta.risk,delta.ledgerRisk))warn('riskFlip','换用台账后风险变化方向相反')
  }
  const rainCell=rain?{id:rain.id,lon:rain.lon,lat:rain.lat,km:rain.km}:null
  return {id,name,elevation,rainCell,current,earlier,delta,unusual,flags}
}
export type StationReview=NonNullable<ReturnType<typeof reviewStation>>
export type AssessmentReview={
  rules:typeof assessmentChecks;year:number|null;before:number|null;baseline:'ledger'|'comparison'|'previousArchive'|'previous'|'single'
  rainSha256:string|null;records:StationReview[];flagged:number;excluded:{name:string;reason:string}[];note:string
}
