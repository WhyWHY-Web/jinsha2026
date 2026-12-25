import {useEffect,useState,type FormEvent} from 'react'
import {ArrowLeft,Check,Download,FilePlus2,Save} from 'lucide-react'
import {studyWindow} from '../server/study-window.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import {matchingControls,pairedVisits,reviewRole as role,validateReview} from '../server/recovery-review.ts'
import type {Evidence,ResultCell,Review} from '../server/recovery-types.ts'
import {display,message,path,readRecovery,useRecovery,type Context} from './recovery-data.ts'
import {csv,download} from './RecoveryTable'
import {ReviewBatch} from './ReviewBatch'
import {Feedback} from './RecoveryEvidence'

const names={late:'第 5–8 期确认',verified:'第 2–4 期确认',gap:'资料不足或未确认',control:'对照候选'}
type Reply={runId:string;records:Review[]}
function loadNotes(key:string):Review[]{
  const records=JSON.parse(localStorage.getItem(key)??'[]')
  if(!Array.isArray(records))throw Error('本地记录无法读取，已停止写入。')
  return records
}
function FieldPairs({cx,c,records}:{cx:Context;c:ResultCell;records:Review[]}){
  const controls=matchingControls(c,cx.visible)
  const pairs=pairedVisits(c,controls,records)
  if(c.decline===null)return null
  return <details className="rg-controls">
    <summary>匹配对照 {controls.length} 格 · 有同日现场对照 {pairs.length} 对</summary>
    <p>在当前筛选中匹配同雨格、林型、坡向组和表土黏粒组，要求对照格事件可判且未检出持续下降，按海拔差、坡度差与格号排序。相近背景不排除其他干扰。</p>
    {controls.length?<div className="rg-facets">{controls.map(r=><button key={r.id} onClick={()=>cx.change({cell:r.id,review:undefined},true)}>
      {r.id} · 高差 {display(Math.abs(r.z-c.z))} m</button>)}</div>:<p>当前条件没有匹配对照。请核对结局筛选和土点支持。</p>}
    <p>仅配对同一观测日的现场档案，水分还要求深度相同。取每个复核编号的最新修订。下表为当前格减对照格，单位为百分点。重复配对不代表独立样本。</p>
    {!pairs.length?<p>尚无可比现场观测，不能验证遥感恢复。</p>:
      <div className="rg-scroll" tabIndex={0}><table><thead><tr><th>复核编号</th><th>日期</th><th>对照编号</th><th>冠层差</th><th>水分差</th><th>深度 cm</th></tr></thead>
        <tbody>{pairs.map(({visit,control,canopy,moisture})=><tr key={visit.visitId+'/'+control.cellId+'/'+control.visitId}>
          <th>{visit.visitId}</th><td>{visit.date}</td><td>{control.cellId} · {control.visitId}</td>
          <td>{display(canopy,1)}</td><td>{display(moisture,1)}</td><td>{display(moisture===null?null:visit.depth,1)}</td></tr>)}</tbody></table></div>}
  </details>
}
function ReviewForm({cx,records,stored}:{cx:Context;records:Review[];stored:(r:Review[])=>void}){
  const {info,view,selected:c,change}=cx
  const [kind,setKind]=useState('scene')
  const [feedback,set]=useState(''),[busy,wait]=useState(false)
  const local=cx.catalog.canReview,key='jinsha-recovery-notes-v1-'+info.runId
  const result=useRecovery<Evidence>(c?path(info.runId)+'cells/'+c.id:null,info.runId)
  const prev=records.filter(r=>r.cellId===c?.id)
  const ids=[...new Set(prev.map(r=>r.visitId))]
  const latest=prev.filter(r=>r.visitId===view.review).at(-1)
  useEffect(()=>setKind(latest?.kind??'scene'),[latest])
  if(!c)return <p>当前筛选没有林格，无法回填。</p>
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!c||!result.value||busy)return
    const fields=new FormData(event.currentTarget)
    const body:Record<string,unknown>={...Object.fromEntries(fields),runId:info.runId,eventId:info.spec.eventId,
      cellId:c.id,role:role(c),revision:latest?.revision??0,kind}
    for(const k of ['lon','lat','canopy','depth','moisture'])body[k]=body[k]?Number(body[k]):null
    wait(true);set('')
    try{
      const record=validateReview({info,cells:[result.value.cell]},body,local?records:loadNotes(key),new Date())
      let saved:Review[]
      if(local){
        const response=await readRecovery<Reply>('/api/recovery/reviews',undefined,body)
        if(response.runId!==info.runId)throw Error('复核与运行不匹配，请刷新。')
        saved=response.records
      }else{
        saved=[...loadNotes(key),record]
        localStorage.setItem(key,JSON.stringify(saved))
      }
      stored(saved);change({review:record.visitId});set('已保留第 '+record.revision+' 版，原始观测未改动。')
    }catch(error){set(message(error).message)}
    finally{wait(false)}
  }
  return <section>
    <header><h3>{c.id} · {names[role(c)]}</h3><button onClick={()=>change({page:'map'},true)}>核对空间证据</button></header>
    <p>{c.lon}°E，{c.lat}°N · 海拔 {display(c.z)} m · {c.face} · 降水网格 #{c.rainId} · {statusNames[c.status]}</p>
    <FieldPairs cx={cx} c={c} records={records}/>
    <div className="rg-facets"><button aria-pressed={!latest} onClick={()=>change({review:undefined})}><FilePlus2/>新记录</button>
      {ids.map(id=><button key={id} onClick={()=>change({review:id})} aria-pressed={view.review===id}>{id}</button>)}</div>
    <form onSubmit={submit} key={(latest?.visitId??'new')+'-'+(latest?.revision??0)}>
      <div className="rg-form">
        <label>复核编号<input required maxLength={48} pattern="[A-Za-z0-9_\-]{1,48}" name="visitId" readOnly={!!latest}
          defaultValue={latest?.visitId??c.id+'-'+(ids.length+1)}/></label>
        <label>复核方式<select name="kind" value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="scene">同季影像判读</option><option value="field">现场观测档案</option></select></label>
        <label>观测日期<input required type="date" min={studyWindow.from+'-01-01'} max={studyWindow.to+'-12-31'} name="date" defaultValue={latest?.date}/></label>
        <label>资料来源<input required name="source" maxLength={200} placeholder="影像编号或样地台账编号" defaultValue={latest?.source}/></label>
        {kind==='field'&&<>
          <label>实测经度 °E<input required name="lon" type="number" step="any" defaultValue={latest?.lon??''}/></label>
          <label>实测纬度 °N<input required name="lat" type="number" step="any" defaultValue={latest?.lat??''}/></label>
        </>}
        <label>冠层覆盖 %<input name="canopy" type="number" min={0} max={100} step="any" defaultValue={latest?.canopy??''}/></label>
        <label>照片或影像索引<input name="photoRef" maxLength={180} defaultValue={latest?.photoRef}/></label>
        <label>土壤体积含水率 %<input name="moisture" type="number" min={0} max={100} step="any" defaultValue={latest?.moisture??''}/></label>
        <label>采样深度 cm<input name="depth" type="number" min={.01} max={1000} step="any" defaultValue={latest?.depth??''}/></label>
        <label className="rg-wide">干扰核查<input name="disturbance" required maxLength={160} defaultValue={latest?.disturbance} placeholder="核对火烧、采伐、建设、岸线、雪冰、耕地、混合像元，未知填未核"/></label>
        <label className="rg-wide">判读依据或修订理由<textarea name="reason" required maxLength={600} rows={2} defaultValue={latest?.reason}/></label>
      </div>
      <footer><button className="rg-primary" disabled={!result.value||busy}><Save/>{latest?'保存新修订':local?'保存本机复核':'保存浏览器备注'}</button>
        {feedback&&<span role="status">{feedback}</span>}</footer>
      {result.error&&<Feedback error={result.error} retry={result.retry}/>}
    </form>
    {prev.length>0&&<details><summary>修订历史 · {prev.length} 条</summary>
      {prev.slice().reverse().map(r=><p key={r.visitId+r.revision}>{r.visitId} · 第 {r.revision} 版 · {r.date} · {r.source} · {r.disturbance} · {r.reason}</p>)}</details>}
  </section>
}
export default function FieldReview({cx}:{cx:Context}){
  const {info,visible,selected,change,catalog}=cx
  const local=catalog.canReview,url='/api/recovery/reviews?runId='+info.runId
  const response=useRecovery<Reply>(local?url:null,info.runId)
  const [saved,store]=useState<Review[]>()
  const [problem,error]=useState('')
  const key='jinsha-recovery-notes-v1-'+info.runId
  useEffect(()=>{
    if(local)return
    try{store(loadNotes(key))}catch{error('浏览器存储受限或记录格式错误，不能保存个人备注。')}
  },[key,local])
  const records=saved??response.value?.records??[]
  function privateExport(){
    const chosen=records.filter(r=>visible.some(c=>c.id===r.cellId))
    const fields: (keyof Review)[]=['runId','eventId','cellId','visitId','revision','recordedAt','role','kind','date','source','lon','lat','canopy','moisture','depth','disturbance','photoRef','reason']
    download('个人复核-'+info.runId.slice(0,10)+'.csv',csv([fields,...chosen.map(r=>fields.map(k=>r[k]))]),'text/csv')
  }
  return <section className="rg-surface rg-paper">
    <header><h2>影像与现场复核</h2><div className="rg-export">
      <button onClick={()=>change({page:'map'},true)}><ArrowLeft/>返回地图</button>
      <button disabled={!records.some(r=>visible.some(c=>c.id===r.cellId))} onClick={privateExport}><Download/>个人记录 CSV</button>
    </div></header>
    <p className="rg-explain">{local?'记录仅写入本机研究数据库。':'当前为只读快照，备注仅保存在此浏览器。'}个人记录 CSV 含原始坐标和照片索引，请妥善保存。公开复算包不含这些记录。</p>
    {!problem&&(!local||response.value)&&<ReviewBatch key={cx.selection} cx={cx} records={records} store={store}
      load={rows=>{if(rows)localStorage.setItem(key,JSON.stringify(rows));return loadNotes(key)}}/>}
    <div className="rg-review">
      <div>
        <h3>本次运行 · {visible.length} 格</h3>
        <p>分组来自当前试验结局。对照候选还需核对同雨格、林型与土壤背景。</p>
        {(Object.entries(names) as [Review['role'],string][]).map(([k,label])=>{
          const rows=visible.filter(c=>role(c)===k)
          return <details key={k} open={selected?role(selected)===k:undefined}><summary>{label} · {rows.length} 格</summary>
            <div className="rg-facets">{rows.map(c=><button key={c.id} aria-pressed={c.id===selected?.id}
              onClick={()=>change({cell:c.id,review:undefined},true)}>{c.id}{records.some(r=>r.cellId===c.id)&&<Check/>}</button>)}</div></details>
        })}
      </div>
      {problem?<p role="alert">{problem}</p>:local&&!response.value?<Feedback error={response.error} retry={response.retry}/>:<ReviewForm cx={cx} records={records} stored={store} key={selected?.id}/>}
    </div>
  </section>
}
