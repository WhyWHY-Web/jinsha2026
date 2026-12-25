import type {EcologyHistory,HistoryStation,YearMetric,HistoryPoint} from '../server/year-types.ts'
import type {PeriodAssessment} from '../server/period-assessment.ts'
import {mapMetrics,stationFilters,type StationFilter,type StudyView} from './recovery-view.ts'
import {csvField} from './assessment-export.ts'
import {changeColors,metricColor} from './chart-palette.ts'

export type Mode=NonNullable<StudyView['trendMode']>
export const modes={previous:'较上年',level:'当年值',difference:'对比基年',pair:'双年对比'}
export const annualLabels={
  ndvi:{name:'植被绿度',short:'NDVI',unit:'',digits:4,color:metricColor.ndvi,source:'MODIS 年度 NDVI · 站点缓冲区，非森林小格结果'},
  precip:{name:'年降水量',short:'降水',unit:'mm',digits:1,color:metricColor.precip,source:'NASA POWER 年度档案 · 站点对应的再分析值'},
  temp:{name:'年均气温',short:'气温',unit:'℃',digits:2,color:metricColor.temp,source:'NASA POWER 年度档案 · 高程订正履历待核实'},
  eei:{name:'EEI 生态筛查指数',short:'EEI 筛查',unit:'分',digits:3,color:metricColor.eei,source:'v1 经验筛查模型 · 背景固定，跨年差由降水驱动（与风险敏感性不构成因果）'},
  risk:{name:'综合生态风险敏感性',short:'敏感性',unit:'分',digits:3,color:metricColor.risk,source:'v1 压力代理 · 与 EEI 维度不同，敏感性分值不能解释为灾害概率'},
  water:{name:'水源涵养代理',short:'水源涵养',unit:'mm',digits:1,color:metricColor.water,source:'v1 经验模型 · 年降水与固定林地比例估算'},
  carbon:{name:'碳密度估算',short:'碳密度',unit:'tC/ha',digits:2,color:metricColor.carbon,source:'v1 经验模型 · 缺少样地碳储量验证'}
} as const
export type YearRow=HistoryStation&{
  review:HistoryPoint['review'];current:number|null;prior:number|null;delta:number|null;value:number|null
}
const jumps:Partial<Record<YearMetric,string>>={ndvi:'greenJump',temp:'tempJump',precip:'rainJump',eei:'eeiJump',risk:'riskJump'}
export const metricAlert=(row:YearRow,metric:YearMetric)=>row.review?.flags.find(f=>f.code===jumps[metric])
export const sourceConflicts=(row:YearRow)=>row.review?.flags.filter(f=>
  /Source$|Flip$/.test(f.code)||['monthlyMismatch','elevation','rainDirection'].includes(f.code)||
  (f.code==='evi'&&row.review?.delta?.evi!=null))??[]
export function matchesStation(row:YearRow,filter:StationFilter) {
  switch(filter){
    case 'all':return true
    case 'flagged':return !!row.review?.flags.length
    case 'conflict':return !!sourceConflicts(row).length
    case 'green':return !!metricAlert(row,'ndvi')
    case 'missing':return !row.review||row.review.flags.some(f=>['incomplete','months','noLedger','ndviMissing','noGrid'].includes(f.code)||
      (f.code==='evi'&&row.review?.delta?.evi==null))
  }
}
export function valuesFor(history:EcologyHistory,year:number,metric:YearMetric,mode:Mode):YearRow[]{
  const frame=history.frames.find(f=>f.year===year)
  const baseline=history.frames.find(f=>f.year===frame?.before)
  return history.stations.map(s=>{
    const point=frame?.points.find(p=>p.id===s.id),current=point?.values[metric]??null
    const prior=baseline?.points.find(p=>p.id===s.id)?.values[metric]??null
    const delta=current===null||prior===null?null:Number((current-prior).toFixed(6))
    return {...s,review:point?.review??null,current,prior,delta,value:mode==='level'||mode==='pair'?current:delta}
  })
}
export function reading(metric:YearMetric,value:number|null,sign=false){
  if(value===null||!Number.isFinite(value))return '—'
  const digits=annualLabels[metric].digits
  if(sign&&value!==0&&Math.abs(value)<Math.pow(10,-digits))return (value>0?'+':'−')+'<'+Math.pow(10,-digits).toFixed(digits)
  return (value>0&&sign?'+':'')+value.toFixed(digits)
}
// Thresholds are fixed for a metric across the replay. Extremes share an open-ended bin.
const breaks:Record<YearMetric,number[]>={
  ndvi:[.01,.04,.08],precip:[25,100,250],temp:[.1,.5,1],eei:[.25,1,2],risk:[.5,2,5],water:[15,60,150],carbon:[1,5,10]
}
const levels:Record<YearMetric,number[]>={
  ndvi:[.2,.35,.5,.65],precip:[500,800,1100,1400],temp:[5,10,15,20],eei:[50,55,65,75],risk:[35,45,58,70],water:[300,500,700,900],carbon:[20,40,60,80]
}
const sequential=['#d2efff','#8bcfff','#48aff3','#3386d3','#4769c5']
export function scaleFor(metric:YearMetric,mode:Mode){
  const [a,b,c]=breaks[metric]
  const levelsOnly=mode==='level'||mode==='pair'
  const stops=levelsOnly?levels[metric]:[-c,-b,-a,a,b,c]
  const colors=levelsOnly?sequential:changeColors
  const color=(v:number|null)=>v===null?'#b8a1d9':colors[stops.filter(n=>v>=n).length]
  return {stops,colors,color}
}
export function annualCsv(data:EcologyHistory,mode:Mode,selection?:{year:number;rows:YearRow[];filter:StationFilter;metric:YearMetric}){
  const header=['模型','修订版','站号','站名','经度','纬度','年份','核查对照年','地图口径',
    ...mapMetrics.flatMap(m=>{
      const {name,unit,short}=annualLabels[m]
      return [!unit||name.endsWith(unit)?name:name+' '+unit,'同站差值 '+short]
    }),
    '核查状态','说明','邻近 CHIRPS','距离 km','CHIRPS SHA-256','年度评估 SHA-256','范围','地图指标']
  const rows=data.frames.filter(frame=>!selection||frame.year===selection.year).flatMap(frame=>{
    const before=data.frames.find(r=>r.year===frame.before)
    return (selection?.rows??data.stations).map(s=>{
      const point=frame.points.find(p=>p.id===s.id),audit=point?.review
      const previous=before?.points.find(p=>p.id===s.id)
      const values=mapMetrics.flatMap(m=>{
        const v=point?.values[m]??null,b=previous?.values[m]??null
        return [v,v!==null&&b!==null?Number((v-b).toFixed(6)):null]
      })
      return [data.method,data.revision,s.id,s.name,s.lon,s.lat,frame.year,frame.before,modes[mode],...values,
        !audit?'核查资料不足':audit.flags.length?'需复核':'未触发规则，未经实地验证',audit?.flags.map(f=>f.message).join('。'),
        audit?.rainCell?.id,audit?.rainCell?.km,data.rainSha256,frame.sha256,
        selection?stationFilters[selection.filter]:'全部年度档案',selection?annualLabels[selection.metric].name:'全部指标']
    })
  })
  return '\uFEFF'+[header,...rows].map(r=>r.map(csvField).join(',')).join('\r\n')
}
export function periodCsv(summary:PeriodAssessment){
  // Match the precision of period differences without rounding inputs to the analysis.
  const meanValue=(value:number|null)=>value===null?null:Number(value.toFixed(9))
  const headings=['统计范围','指标','单位','来源与限制','等权站数','可比站号','年份','年度均值','首尾年差','前三年均值','后三年均值',
    '三年均值差','方向相反','最大年际变化结束年','最大年际变化','模型','修订版','年度评估 SHA-256']
  const rows=summary.metrics.flatMap(m=>summary.years.map((year,i)=>{
    const meta=annualLabels[m.metric]
    return [summary.name,meta.name,meta.unit,meta.source,m.n,m.ids.join('|'),year.year,meanValue(m.series[i]),m.delta,meanValue(m.early),meanValue(m.late),m.stage,
      m.n?m.opposite?'是':'否':'缺测',m.peak?.year,m.peak?.delta,summary.method,summary.revision,year.sha256]
  }))
  return '\uFEFF'+[headings,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}
