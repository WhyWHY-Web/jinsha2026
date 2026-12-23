import {useEffect,useRef,useState} from 'react'
import {download} from '../RecoveryTable'
import {roles,sites,ticket} from './study.ts'
import {blankRecord,options,parseRecord,permit,pointIssue,progress,recordKey,reviewNote,type RecordState} from './record.ts'

function Choice({label,values,value,set}:{label:string;values:string[];value:string;set:(v:string)=>void}){
  return <label>{label}<select value={value} onChange={e=>set(e.target.value)}>
    {values.map(item=><option key={item}>{item}</option>)}
  </select></label>
}

function readDraft(){
  try{
    const token=localStorage.getItem(recordKey)
    return {draft:token===null?blankRecord():parseRecord(token),token,blocked:false}
  }catch{return {draft:blankRecord(),token:null,blocked:true}}
}
const unavailable='未能读取或保存，当前修改只在本页。切换前请先导出内部记录。'
export default function Task(){
  const [saved]=useState(readDraft),[draft,set]=useState(saved.draft)
  const [warning,warn]=useState(saved.blocked?unavailable:''),[note,notify]=useState('')
  const token=useRef(saved.token)
  const [index,pick]=useState(0)
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})
  const point=draft.points[index],site=sites[index],ready=permit(draft)
  const memo=reviewNote(draft,today)
  useEffect(()=>{
    if(!warning)return
    const protect=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',protect)
    return ()=>window.removeEventListener('beforeunload',protect)
  },[warning])
  function commit(next:RecordState){
    set(next);notify('')
    if(warning)return
    try{
      if(localStorage.getItem(recordKey)!==token.current){
        warn('其他标签页已修改这份记录。已停止覆盖，请导出本页记录后刷新核对。')
        return
      }
      const json=JSON.stringify(next)
      localStorage.setItem(recordKey,json);token.current=json
    }catch{warn(unavailable)}
  }
  function update(changes:Partial<RecordState>){
    commit({...draft,advice:'待复核',...changes})
  }
  function clearRecord(){
    if(!window.confirm('清除本浏览器的 YL-SG-01 草稿？此操作无法撤销。需要留存时请先导出内部记录。'))return
    commit(blankRecord());pick(0)
  }
  function observe(changes:Partial<typeof point>){
    update({points:draft.points.map((p,i)=>i===index?{...p,...changes}:p)})
  }
  function changeSeen(seen:string){
    if(point.seen!=='待核查'&&!window.confirm('更换观察状态将清除本处原记录。需要留存时请先导出。继续更换？'))return
    observe({...blankRecord().points[index],seen})
  }
  async function load(file:File){
    try{
      if(file.size>64000)throw Error('文件过大，请选用本任务导出的 JSON。')
      const next=parseRecord(await file.text())
      if(!window.confirm('已核对任务和字段。用这份含 '+next.points.filter(p=>p.seen==='已观察').length+' 处观察的文件替换当前草稿？请先留存旧版。'))return
      commit(next);pick(0);notify('已打开内部记录，请核对原始凭据。')
    }catch(e){notify(e instanceof Error?e.message:'无法打开文件，原记录保持不变。')}
  }
  return <>
    <div className="pt-assign">
      <h3>一组人，一次同行，三个观察范围</h3>
      <p>四类岗位仅为拟议使用分工，可由同一人兼任；不代表四名参赛成员、实际入场或机构采纳。以项目组启动日为第 1 天。B02 与 C03 只在获准的安全位置观察，不以格心导航，不进施工区。换人时导出内部记录，由下一岗在授权设备上导入。</p>
      <dl>{roles.map(([code,name,day,job])=><div key={code}><dt>{code} · {name}</dt><dd>{day}</dd><dd>{job}</dd></div>)}</dl>
    </div>
    <div className="pt-progress" role="status">{progress(draft,today)}<small>{warning||'仅存本浏览器。原始坐标、照片和姓名请另存授权档案。'}</small></div>
    <div className="pt-form">
      <fieldset>
        <legend>出发前 · A01 和 B02</legend>
        <label className="pt-check"><input type="checkbox" checked={draft.read} onChange={e=>update({read:e.target.checked})}/>已复读四景和缺口，保留四格未定</label>
        <Choice label="小班、责任区、许可及路线" values={options.access} value={draft.access} set={access=>update({access})}/>
        <label>核界与许可凭据编号，或暂缓原因<input maxLength={240} value={draft.basis} onChange={e=>update({basis:e.target.value})}/></label>
        <small>凭据应能查到小班图版本、责任区与管理方、许可期限和安全路线。缺一项先暂缓。属地不符退回核界。</small>
      </fieldset>
      <fieldset>
        <legend>现场 · C03</legend>
        <div className="pt-options">{sites.map((s,i)=><button key={s.id} aria-pressed={index===i}
          onClick={()=>pick(i)}>{s.id} {s.label.slice(0,2)}</button>)}</div>
        <p><strong>{site.grid} · {site.label}</strong><br/>{site.check}</p>
        {!ready&&<small>先完成出发前核对，再填现场记录。</small>}
        <div className="pt-point">
          <label>观察状态<select disabled={!ready} value={point.seen} onChange={e=>changeSeen(e.target.value)}>
            {options.seen.map(s=><option key={s}>{s}</option>)}</select></label>
          <label>现场日期<input disabled={!ready} type="date" max={today} value={point.date} onChange={e=>observe({date:e.target.value})}/></label>
        </div>
        {point.seen==='已观察'&&<fieldset className="pt-point" disabled={!ready}>
          <label>定位档案号<input maxLength={80} value={point.position} onChange={e=>observe({position:e.target.value})}/></label>
          <label>坡位与坡向<input maxLength={80} value={point.terrain} onChange={e=>observe({terrain:e.target.value})}/></label>
          <label>远景照片号<input maxLength={80} value={point.wide} onChange={e=>observe({wide:e.target.value})}/></label>
          <label>近景照片号<input maxLength={80} value={point.detail} onChange={e=>observe({detail:e.target.value})}/></label>
          <label>树种与物候（不明请注明）<input maxLength={120} value={point.tree} onChange={e=>observe({tree:e.target.value})}/></label>
          <Choice label="地表" values={options.surface} value={point.surface} set={surface=>observe({surface})}/>
          <Choice label="树冠" values={options.crown} value={point.crown} set={crown=>observe({crown})}/>
          <Choice label="排水与冲刷" values={options.erosion} value={point.erosion} set={erosion=>observe({erosion})}/>
        </fieldset>}
        <label>观察事实、视野限制或未到原因<input maxLength={240} disabled={!ready} value={point.note} onChange={e=>observe({note:e.target.value})}/></label>
        <small>{pointIssue(point,today)||'本处记录已填，待核原件。'}</small>
      </fieldset>
      <fieldset>
        <legend>复核与去向 · D04</legend>
        <Choice label="拟处理意见" values={options.advice} value={draft.advice} set={advice=>commit({...draft,advice})}/>
        <label>依据、退回对象或下一步<input maxLength={240} value={draft.reason} onChange={e=>commit({...draft,reason:e.target.value})}/></label>
        <label>下次核查日<input type="date" value={draft.due} onChange={e=>commit({...draft,due:e.target.value})}/></label>
        <small>发现沟蚀或集中排水，建议协查水保。多处林冠异常，建议林草核查。证据矛盾先退回。改动上游记录会重置意见，请复核依据和日期。</small>
        <button disabled={!memo} className="rg-primary" onClick={()=>memo&&download(ticket+'-内部复核意见单.txt',memo,'text/plain')}>导出复核意见单</button>
        <small>填写完整后可导出内部草稿。退回补证或仅交内业时不列现场判断。实际接收与办结分别以回执和处理凭据为准，本页不向外发送。</small>
      </fieldset>
    </div>
    <div className="pt-row">
      <button onClick={()=>download(ticket+'-内部巡查记录.json',JSON.stringify(draft,null,2),'application/json')}>导出内部记录</button>
      <label>导入记录 JSON <input type="file" accept=".json" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void load(file)
      }}/></label>
      <button onClick={clearRecord} disabled={!!warning}>清除本机草稿</button>
      <span role="status">{note}</span>
    </div>
  </>
}
