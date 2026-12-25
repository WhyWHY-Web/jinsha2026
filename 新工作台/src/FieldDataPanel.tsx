import {windowLabel} from '../server/study-window.ts'
import { lazy,Suspense,useEffect,useState } from 'react'
import { Download,Upload } from 'lucide-react'
import { downloadText } from './assessment-export'
import { dateTime } from './live-state'
import type { FieldRecord } from '../server/field-types'
import type { MapConfig,Station } from './data'

type Preview={previewHash:string;records:FieldRecord[];errors:{line:number;message:string}[];duplicates:number}
const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
export function FieldDataPanel({map,stations=[]}:{map?:MapConfig;stations?:Station[]}) {
  const [csv,setCsv]=useState(''),[reason,setReason]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [batches,setBatches]=useState<{id:string;at:string;reason:string;records:FieldRecord[]}[]>([]),[version,setVersion]=useState(0)
  const [filter,setFilter]=useState('all')
  const [focused,setFocused]=useState<FieldRecord|null>(null)
  const [flat,setFlat]=useState(true)
  const [manualOpen,setManualOpen]=useState(false)
  useEffect(()=>{
    const changed=()=>setVersion(value=>value+1)
    window.addEventListener('jinsha-workspace-change',changed)
    return ()=>window.removeEventListener('jinsha-workspace-change',changed)
  },[])
  const [manual,setManual]=useState({kind:'sensor',recordId:'',name:'',observedAt:'',lon:'',lat:'',bounds:'',variable:'ndvi',value:'',source:''})
  const variables:Record<string,{label:string;unit:string}>={ndvi:{label:'NDVI',unit:'1'},temperature:{label:'气温',unit:'°C'},precipitation:{label:'降水',unit:'mm'},soil_moisture:{label:'土壤湿度',unit:'%'},water_level:{label:'水位',unit:'m'},canopy_height:{label:'树冠高度',unit:'m'}}
  function updateManual(value:Partial<typeof manual>){setManual(row=>({...row,...value}));setPreview(null);setError('')}
  const audit=preview?[
    {id:'valid',label:'有数值',count:preview.records.filter(row=>row.value!==null).length},
    {id:'missing',label:'缺测',count:preview.records.filter(row=>row.value===null).length},
    {id:'errors',label:'格式或坐标待核',count:preview.errors.filter(row=>!row.message.startsWith('同一源记录')).length},
    {id:'conflict',label:'记录冲突',count:preview.errors.filter(row=>row.message.startsWith('同一源记录')).length},
  ]:[]
  const shownErrors=preview?.errors.filter(row=>filter==='all' || (filter==='conflict')===row.message.startsWith('同一源记录') && ['errors','conflict'].includes(filter))
  const shownRecords=preview?.records.filter(row=>filter==='all' || filter==='valid' && row.value!==null || filter==='missing' && row.value===null)
  const focusPosition=focused?.bbox?{lon:(focused.bbox[0]+focused.bbox[2])/2,lat:(focused.bbox[1]+focused.bbox[3])/2}
    :focused?.lon!=null && focused.lat!=null?{lon:focused.lon,lat:focused.lat}:null
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/field-data',{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error('现场资料目录补充中');return response.json()}).then(value=>setBatches(value.imports)).catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[version])
  async function file(input?:File) {
    if(!input)return
    if(input.size>12000){setError('每批 CSV 最多 12 KB，请分批导入');return}
    setCsv(await input.text());setPreview(null);setFocused(null);setFilter('all');setError('')
  }
  async function send(commit:boolean,content=csv) {
    setBusy(true);setError('')
    try {
      const response=await fetch('/api/field-data/'+(commit?'imports':'preview'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csv:content,previewHash:preview?.previewHash,reason})})
      const value=await response.json();if(!response.ok)throw new Error(value.error ?? '导入未能完成')
      if(commit){setPreview(null);setFocused(null);setCsv('');setReason('');setVersion(v=>v+1)}
      else {setPreview(value);setFocused(null);setFilter('all')}
    }catch(error){setError((error as Error).message)}finally{setBusy(false)}
  }
  async function previewManual(event:React.FormEvent) {
    event.preventDefault()
    const quote=(value:string)=>'"'+value.replaceAll('"','""')+'"'
    const bounds=manual.bounds.split(',').map(value=>value.trim())
    const fields=[manual.kind,manual.recordId,manual.name,manual.observedAt,manual.kind==='sensor'?manual.lon:'',manual.kind==='sensor'?manual.lat:'',...Array.from({length:4},(_,index)=>manual.kind==='uav'?bounds[index] ?? '':''),manual.variable,manual.value,variables[manual.variable].unit,manual.source]
    if(fields.some(value=>/[\r\n]/.test(value))){setError('单条记录不支持换行内容');return}
    const content='kind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\r\n'+fields.map(quote).join(',')
    setCsv(content);await send(false,content)
  }
  return <section className="sheet-card connection-workspace" aria-label="现场设备与无人机真实资料导入"><div className="management-section-title"><h3>手动添加与现场资料</h3><span>手动 / CSV 可用 · 实时设备未连接</span></div>
    <p>可导入 {windowLabel} 年的实际传感器观测或无人机区域统计。原始日期与换算后的 UTC 日期应在研究窗内。逐行校验时间、坐标、单位、范围和重复项；无人机区域值保留区域范围，不写成区内每站实测。导入资料标为“人工导入，待核查”，不冒充设备在线采集。</p>
    {document.documentElement.dataset.jinshaMode==='public' && <p className="management-footnote">导入资料保存在当前浏览器，刷新后保留。请保留原始 CSV；清除网站数据会移除浏览器中的记录。</p>}
    <div className="connection-form"><button type="button" onClick={()=>downloadText('金沙江-现场资料模板.csv','\uFEFFkind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\r\n','text/csv;charset=utf-8')}><Download size={16}/>下载空白 CSV 模板</button>
      <button type="button" aria-expanded={manualOpen} onClick={()=>setManualOpen(!manualOpen)}>手动添加一条记录</button><label className="button-label"><Upload size={16}/>读取真实 CSV<input aria-label="读取现场资料 CSV" type="file" accept=".csv,text/csv" onChange={event=>{void file(event.target.files?.[0]);event.target.value=''}}/></label><button type="button" disabled={!csv || busy} onClick={()=>void send(false)}>预览导入</button></div>
    {manualOpen && <form className="manual-field-form" onSubmit={event=>void previewManual(event)}><fieldset disabled={busy}><legend>指定点位或区域 · 原值与来源完整保留</legend><label>空间支持<select value={manual.kind} onChange={event=>updateManual({kind:event.target.value})}><option value="sensor">点位 / 传感器记录</option><option value="uav">区域 / 无人机统计</option></select></label><label>参考项目站（可选）<select defaultValue="" onChange={event=>{const station=stations.find(row=>row.id===event.target.value);if(station)updateManual({name:station.name,lon:String(station.lon),lat:String(station.lat)})}}><option value="">手动填写位置</option>{stations.map(station=><option key={station.id} value={station.id}>{station.name}</option>)}</select></label><label>记录号<input required maxLength={100} value={manual.recordId} onChange={event=>updateManual({recordId:event.target.value})}/></label><label>对象名称<input required maxLength={80} value={manual.name} onChange={event=>updateManual({name:event.target.value})}/></label><label>观测时间（带时区 ISO）<input required placeholder="2025-12-01T10:00:00+08:00" value={manual.observedAt} onChange={event=>updateManual({observedAt:event.target.value})}/></label>{manual.kind==='sensor'?<><label>经度 °E<input type="number" min={-180} max={180} step="any" required value={manual.lon} onChange={event=>updateManual({lon:event.target.value})}/></label><label>纬度 °N<input type="number" min={-85} max={85} step="any" required value={manual.lat} onChange={event=>updateManual({lat:event.target.value})}/></label></>:<label>区域范围（西,南,东,北）<input required placeholder="99,27,100,28" value={manual.bounds} onChange={event=>updateManual({bounds:event.target.value})}/></label>}<label>变量<select value={manual.variable} onChange={event=>updateManual({variable:event.target.value})}>{Object.entries(variables).map(([id,row])=><option key={id} value={id}>{row.label} · {row.unit}</option>)}</select></label><label>数值（{variables[manual.variable].unit}，缺测留空）<input type="number" step="any" value={manual.value} onChange={event=>updateManual({value:event.target.value})}/></label><label>真实资料来源<input required minLength={2} maxLength={250} value={manual.source} onChange={event=>updateManual({source:event.target.value})}/></label><button type="submit">校验并预览这条记录</button></fieldset></form>}
    <p className="management-footnote">kind=sensor 使用 lon、lat；kind=uav 使用 west、south、east、north。observed_at 使用带时区 ISO 时间；缺测 value 留空。支持气温、降水、土壤湿度、水位、NDVI 和树冠高度。每批最多 200 行 / 12 KB。</p>
    {error && <p className="research-notice" role="status">{error}</p>}
    {preview && <div className="field-preview">
      <p>可新增 {preview.records.length} 条 · 已有重复 {preview.duplicates} 条</p>
      <div className="field-audit" role="group" aria-label="导入校验筛选">
        <button type="button" aria-pressed={filter==='all'} onClick={()=>{setFilter('all');setFocused(null)}}>全部记录</button>
        {audit.map(row=><button key={row.id} type="button" aria-pressed={filter===row.id} onClick={()=>{setFilter(row.id);setFocused(null)}} disabled={!row.count}>
          {row.label} {row.count}<meter min={0} max={Math.max(1,preview.records.length+preview.errors.length)} value={row.count} aria-label={row.label+'记录数量'}/>
        </button>)}
      </div>
      {shownErrors?.map(error=><p role="alert" key={error.line}>第 {error.line} 行 · {error.message}</p>)}
      {Boolean(shownRecords?.length) && <div className="research-table"><table><thead><tr><th>对象 / 支持范围</th><th>观测时间</th><th>变量 / 数值</th><th>来源</th></tr></thead><tbody>{shownRecords?.map((row,index)=><tr key={index}>
        <td><button type="button" aria-pressed={row===focused} onClick={()=>setFocused(row)}>{row.name}</button><small>{row.kind==='uav'?'无人机区域 · '+row.bbox?.join(','):'传感器点 · '+row.lon+','+row.lat}</small></td>
        <td>{dateTime(row.observedAt)}</td><td>{row.variable} · {row.value ?? '缺测'} {row.unit}</td><td>{row.source}</td>
      </tr>)}</tbody></table></div>}
      {focused && focusPosition && map && <div className="field-map" aria-label="已通过坐标校验的位置"><Suspense fallback={<p>正在加载位置地图…</p>}>
        <TerrainMap key={[focused.recordId,focusPosition.lon,focusPosition.lat].join('|')} config={map} stations={[]} selected={null}
          scene="data" relief rivers border={false} expanded={false} entire={false} onSelect={()=>{}}
          initialView={{...focusPosition,zoom:9}} initialModel={false} online={false} flat={flat} onFlatChange={setFlat}
          location={focused.kind==='sensor'?{...focusPosition,id:focused.recordId,name:focused.name}:null}
          bbox={focused.bbox?.join(',')} drawing={false} onBounds={()=>{}}/>
      </Suspense></div>}
      <label className="field-reason">来源与导入说明<input value={reason} onChange={event=>setReason(event.target.value)} minLength={3} maxLength={600}/></label><button type="button" disabled={busy || preview.errors.length>0 || !preview.records.length || reason.trim().length<3} onClick={()=>void send(true)}>确认导入并留痕</button></div>}
    <details><summary>已导入真实资料 · {batches.reduce((sum,batch)=>sum+batch.records.length,0)} 条</summary>{batches.slice().reverse().slice(0,8).map(batch=><article className="field-batch" key={batch.id}><b>{dateTime(batch.at)} · {batch.records.length} 条 · 人工导入，待核查</b><p>{batch.reason}</p>{batch.records.map((row,index)=><p key={index}>{row.name} · {dateTime(row.observedAt)} · {row.variable} {row.value ?? '缺测'} {row.unit} · {row.source}</p>)}</article>)}{!batches.length && <p>尚无用户提供的真实现场资料，不生成示例观测。</p>}</details>
  </section>
}
