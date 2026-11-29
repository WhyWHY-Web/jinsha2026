import { lazy,Suspense,useEffect,useState } from 'react'
import { Download,Upload } from 'lucide-react'
import { downloadText } from './assessment-export'
import { dateTime } from './live-state'
import type { FieldRecord } from '../server/field-types'
import type { MapConfig } from './data'

type Preview={previewHash:string;records:FieldRecord[];errors:{line:number;message:string}[];duplicates:number}
const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
export function FieldDataPanel({map}:{map?:MapConfig}) {
  const [csv,setCsv]=useState(''),[reason,setReason]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [batches,setBatches]=useState<{id:string;at:string;reason:string;records:FieldRecord[]}[]>([]),[version,setVersion]=useState(0)
  const [filter,setFilter]=useState('all')
  const [focused,setFocused]=useState<FieldRecord|null>(null)
  const [flat,setFlat]=useState(true)
  const readOnly=document.documentElement.dataset.jinshaMode==='public'
  const audit=preview?[
    {id:'valid',label:'有数值',count:preview.records.filter(row=>row.value!==null).length},
    {id:'missing',label:'缺测',count:preview.records.filter(row=>row.value===null).length},
    {id:'errors',label:'格式或坐标错误',count:preview.errors.filter(row=>!row.message.startsWith('同一源记录')).length},
    {id:'conflict',label:'记录冲突',count:preview.errors.filter(row=>row.message.startsWith('同一源记录')).length},
  ]:[]
  const shownErrors=preview?.errors.filter(row=>filter==='all' || (filter==='conflict')===row.message.startsWith('同一源记录') && ['errors','conflict'].includes(filter))
  const shownRecords=preview?.records.filter(row=>filter==='all' || filter==='valid' && row.value!==null || filter==='missing' && row.value===null)
  const focusPosition=focused?.bbox?{lon:(focused.bbox[0]+focused.bbox[2])/2,lat:(focused.bbox[1]+focused.bbox[3])/2}
    :focused?.lon!=null && focused.lat!=null?{lon:focused.lon,lat:focused.lat}:null
  useEffect(()=>{
    if(readOnly)return
    const controller=new AbortController()
    fetch('/api/field-data',{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error('现场资料目录暂不可用');return response.json()}).then(value=>setBatches(value.imports)).catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[version,readOnly])
  async function file(input?:File) {
    if(!input)return
    if(input.size>12000){setError('每批 CSV 最多 12 KB，请分批导入');return}
    setCsv(await input.text());setPreview(null);setFocused(null);setFilter('all');setError('')
  }
  async function send(commit:boolean) {
    setBusy(true);setError('')
    try {
      const response=await fetch('/api/field-data/'+(commit?'imports':'preview'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csv,previewHash:preview?.previewHash,reason})})
      const value=await response.json();if(!response.ok)throw new Error(value.error ?? '导入未能完成')
      if(commit){setPreview(null);setFocused(null);setCsv('');setReason('');setVersion(v=>v+1)}
      else {setPreview(value);setFocused(null);setFilter('all')}
    }catch(error){setError((error as Error).message)}finally{setBusy(false)}
  }
  return <section className="sheet-card connection-workspace" aria-label="现场设备与无人机真实资料导入"><div className="management-section-title"><h3>现场设备与无人机</h3><span>CSV 导入可用 · 实时设备未连接</span></div>
    <p>可导入实际传感器观测或无人机区域统计。逐行校验时间、坐标、单位、范围和重复项；无人机区域值保留区域范围，不写成区内每站实测。导入资料标为“人工导入，待核查”，不冒充设备在线采集。</p>
    <div className="connection-form"><button type="button" onClick={()=>downloadText('金沙江-现场资料模板.csv','\uFEFFkind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\r\n','text/csv;charset=utf-8')}><Download size={16}/>下载空白 CSV 模板</button>
      {!readOnly && <><label className="button-label"><Upload size={16}/>读取真实 CSV<input aria-label="读取现场资料 CSV" type="file" accept=".csv,text/csv" onChange={event=>{void file(event.target.files?.[0]);event.target.value=''}}/></label><button type="button" disabled={!csv || busy} onClick={()=>void send(false)}>预览导入</button></>}</div>
    <p className="management-footnote">kind=sensor 使用 lon、lat；kind=uav 使用 west、south、east、north。observed_at 使用带时区 ISO 时间；缺测 value 留空。支持气温、降水、土壤湿度、水位、NDVI 和树冠高度。每批最多 200 行 / 12 KB。</p>
    {error && <p className="research-error" role="alert">{error}</p>}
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
