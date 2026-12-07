import { useEffect,useState } from 'react'
import type { Dashboard } from './data'
import { downloadText } from './assessment-export'
import { defaultProcessParameters,runProcessCoupling,type ProcessParameters } from './process-models'

const fields:{id:keyof ProcessParameters;label:string;unit:string;step:number}[]=[
  {id:'rain',label:'单次降雨',unit:'mm',step:1},{id:'area',label:'假设情景面积',unit:'ha',step:10},{id:'restoration',label:'转为林地',unit:'百分点',step:1},
  {id:'cnForest',label:'林地 CN',unit:'(0,100]',step:1},{id:'cnOther',label:'其他覆盖 CN',unit:'(0,100]',step:1},
  {id:'r',label:'年降雨侵蚀力 R',unit:'MJ·mm/(ha·h·年)',step:100},{id:'k',label:'土壤可蚀性 K',unit:'t·ha·h/(ha·MJ·mm)',step:.001},{id:'ls',label:'坡长坡度 LS',unit:'无量纲',step:.1},
  {id:'cForest',label:'林地覆盖因子 C',unit:'0–1',step:.01},{id:'cOther',label:'其他覆盖因子 C',unit:'0–1',step:.01},{id:'p',label:'水保措施 P',unit:'0–1',step:.1},
  {id:'carbonForest',label:'林地四碳库合计密度',unit:'tC/ha',step:1},{id:'carbonOther',label:'其他覆盖四碳库合计密度',unit:'tC/ha',step:1},
]
const format=(value:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:3})
export function ProcessCoupling({data,onSelect}:{data:Dashboard|null;onSelect:(id:string)=>void}) {
  const [stationId,setStationId]=useState(''),[parameters,setParameters]=useState({...defaultProcessParameters}),[error,setError]=useState('')
  const [result,setResult]=useState<(ReturnType<typeof runProcessCoupling>&{run:{id:string;at:string};station:{id:string;name:string;lon:number;lat:number;forest:number};assumptions:string})|null>(null)
  const station=data?.stations.find(row=>row.id===stationId) ?? data?.stations[0],forest=station?.cover?.林地
  useEffect(()=>{setResult(null);setError('')},[stationId,station?.id,forest,parameters])
  function run() {
    try {
      if(!station || forest==null)throw new Error('请选择有土地覆盖资料的项目站。')
      const result=runProcessCoupling(forest,parameters)
      setResult({...result,run:{id:crypto.randomUUID(),at:new Date().toISOString()},station:{id:station.id,name:station.name,lon:station.lon,lat:station.lat,forest},assumptions:'林地比例读取站点固定背景；简化为林地/其他两类，非林地向林地转换。全部过程系数、单次降雨和面积为用户实验假设，初值为示例参数，未经本流域校准。事件产流与年均侵蚀分别计算，不将事件雨量当成年侵蚀力。四碳库合计密度由用户提供。不是完整 SWAT 或 InVEST 引擎，不进入正式 EEI。'})
      setError('');onSelect(station.id)
    }catch(error){setError((error as Error).message)}
  }
  return <section className="sheet-card process-experiment" aria-label="生态过程耦合实验"><h3>覆盖变化驱动的生态过程耦合实验</h3>
    <p>共享同一站点林地比例，运行“覆盖恢复 → 加权 CN / C / 碳库密度 → 事件产流、年均侵蚀、碳储量”并列比较。下方初值均为可编辑的实验假设；本实验未执行完整 SWAT、InVEST 或 Biome-BGC。</p>
    <div className="learning-controls"><label>研究站点<select aria-label="耦合研究站点" value={station?.id ?? ''} onChange={event=>{setStationId(event.target.value);onSelect(event.target.value)}}>{data?.stations.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><span>档案林地比例 {forest==null?'缺测':format(forest*100)+'%'} · 固定背景，非实时影像分类</span></div>
    <p className="research-notice">参数来源：以下初值为教学示例，需以实测降雨、土壤水文组、坡面、管理措施和四碳库调查重新赋值并独立校准。情景面积为假设支持面积，不能解释为站点或流域实测面积。</p>
    <div className="process-parameters">{fields.map(field=><label key={field.id}>{field.label}<input aria-label={field.label} type="number" step={field.step} value={Number.isFinite(parameters[field.id])?parameters[field.id]:''} onChange={event=>setParameters(current=>({...current,[field.id]:event.target.value===''?NaN:Number(event.target.value)}))}/><small>{field.unit}</small></label>)}</div>
    <button type="button" disabled={!station || forest==null} onClick={run}>运行覆盖—产流—侵蚀—碳库耦合</button>{error && <p className="research-error" role="alert">{error}</p>}
    <details><summary>公式、来源与时间尺度</summary><p>S=25400/CN−254，Ia=0.2S；P≤Ia 时 Q=0，否则 Q=(P−Ia)²/(P+0.8S)。这里 P 是单次降雨（mm）。<a href="https://www.hec.usace.army.mil/confluence/hmsdocs/hmstrm/canopy-surface-infiltration-and-runoff-volume/infiltration/scs-curve-number-loss-model" target="_blank" rel="noreferrer">SCS-CN 公式说明 ↗</a></p><p>A=R×K×LS×C×P，为坡面长期平均年土壤流失量（t/ha/年），P 为水保措施因子；不预测单场泥沙或河道输沙。<a href="https://www.nrcs.usda.gov/resources/tech-tools/water-erosion-rusle2" target="_blank" rel="noreferrer">USDA RUSLE 方法 ↗</a></p><p>CN、C、合计碳密度均按林地/其他占比线性加权；碳储量=面积×加权密度，密度应为地上、地下、土壤和枯落物四碳库合计。本简化实验只比较覆盖情景，未模拟生长过程。</p></details>
    {result && <div className="process-results" role="status"><h4>{result.station.name} · 耦合完成</h4><p>实际转为林地 {format((result.scenario.forest-result.baseline.forest)*100)} 个百分点，恢复后林地 {format(result.scenario.forest*100)}%。运行 {result.run.id}</p>
      <div className="research-table"><table aria-label="覆盖耦合计算结果"><thead><tr><th>输出与时间尺度</th><th>背景覆盖</th><th>恢复情景</th><th>情景−背景</th></tr></thead><tbody>{([
        ['加权 CN','cn','无量纲'],['加权 C 因子','c','无量纲'],['单次事件产流深','runoff','mm'],['单次事件产流体积','runoffVolume','m³'],['年均土壤流失','erosion','t/ha/年'],['情景面积年土壤流失','soilLoss','t/年'],['加权碳密度','carbon','tC/ha'],['情景面积碳储量','carbonStock','tC'],
      ] as const).map(([label,key,unit])=><tr key={key}><th scope="row">{label}（{unit}）</th><td>{format(result.baseline[key])}</td><td>{format(result.scenario[key])}</td><td>{format(result.scenario[key]-result.baseline[key])}</td></tr>)}</tbody></table></div>
      <p className="research-notice">{result.assumptions}</p><button type="button" onClick={()=>downloadText('金沙江-生态过程耦合-'+result.station.id+'.json',JSON.stringify({kind:'process-coupling-experiment',...result},null,2))}>导出输入、参数、公式版本与对照结果 JSON</button>
    </div>}
  </section>
}
