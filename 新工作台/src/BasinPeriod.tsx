import {useState} from 'react'
import {Download} from 'lucide-react'
import {csvField,downloadText} from './assessment-export'
import type {RseiArchive} from './ecology-types'
import {display,useRecovery} from './recovery-data'
import {RseiPairMaps} from './RseiPairMaps'
import {windowLabel} from '../server/study-window.ts'

type Support=NonNullable<RseiArchive['research']>
const label=(pair:Support['region']['pairs'][number])=>pair.startYear+' → '+pair.endYear
function commonCsv({region,version,boundarySha256,rasterSources}:Support){
  const rows=region.records.map(({year,allYearsCommon:c})=>[
    year,'全流域',region.records.map(r=>r.year).join('、')+' 共同有效像元',c.value,c.coverageKm2,
    region.areaKm2,c.validPixels,version,boundarySha256,rasterSources.find(r=>r.year===year)?.sha256])
  return '\uFEFF'+[['年份','范围','可比口径','RSEI 均值','有效面积 km²','边界面积 km²','共同像元数','算法','边界 SHA-256','影像 SHA-256'],
    ...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}

export default function BasinPeriod(){
  const {value,error,retry}=useRecovery<RseiArchive>('/api/ecology/rsei')
  const [choice,setChoice]=useState('')
  if(error)return <p role="alert">{error.message} <button onClick={retry}>重试流域遥感</button></p>
  if(!value)return <p role="status">读取 Landsat 档案…</p>
  const support=value.research,region=support?.region
  if(!support||!region?.records.length||!region.pairs.length||!region.areaKm2)return <p>共同覆盖资料不足，暂不能做同位置对照。</p>
  const {records,pairs,areaKm2}=region
  const common=records[0].allYearsCommon
  const pair=pairs.find(p=>label(p)===choice)??pairs.find(p=>p.startYear===records[0].year&&p.endYear===records.at(-1)?.year)??pairs[0]
  const sensor=(year:number)=>value.records.find(r=>r.year===year)?.sensor??'Landsat'
  return <section className="period-basin" aria-label="流域遥感全期评估">
    <div className="period-tools">
      <strong>全流域 · {records.length} 期同位置 RSEI</strong>
      <span>共同覆盖 {display(common.coverageKm2,1)} km²（{display(common.coverageKm2/areaKm2*100,1)}%）</span>
      <button onClick={()=>downloadText('金沙江-流域遥感-'+windowLabel+'.csv',commonCsv(support),'text/csv;charset=UTF-8')}>
        <Download/>导出共同覆盖 CSV</button>
    </div>
    <dl>{records.map(r=><div key={r.year}><dt>{r.year} 年</dt><dd>{display(r.allYearsCommon.value,6)}</dd></div>)}</dl>
    <p>本档案仅收录以上年份，取各期均有效的像元，不插值。覆盖范围与站点、林格不同。各期主成分载荷与传感器可能不同，小幅变化需谨慎解释。</p>
    <div className="period-tools">
      <label>两期对照 <select value={label(pair)} aria-label="遥感对照年份" onChange={e=>setChoice(e.target.value)}>
        {pairs.map(p=><option key={label(p)}>{label(p)}</option>)}
      </select></label>
      <span>所选两期共同覆盖全流域 {display(pair.coverageKm2/areaKm2*100,1)}% · 点地图核查子流域</span>
    </div>
    <RseiPairMaps startYear={pair.startYear} endYear={pair.endYear} mask="pair" basin={null} showChange
      startSensor={sensor(pair.startYear)} endSensor={sensor(pair.endYear)}/>
  </section>
}
