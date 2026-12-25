import {useEffect,useRef,useState} from 'react'
import {Download} from 'lucide-react'
import {matchingControls} from '../server/recovery-review.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {Context} from './recovery-data.ts'
import {checkIssue,evidenceLabel,followUp,reviseTask,type LedgerState,type LedgerTask,type SceneCheck} from './review-ledger.ts'
import {piiHint,piiPattern} from './pii.ts'
import './review-ledger.css'

type Props={cx:Context;state:LedgerState;onChange:(s:LedgerState)=>void;onPending?:(cell?:string)=>void;disabled?:boolean}
type Draft={task:LedgerTask;reviewer:string;opinion:string}

function SceneFields({check,edit}:{check:SceneCheck;edit:(patch:Partial<SceneCheck>)=>void}){
  const c=check
  return <div className="rl-fields">
    {c.candidate&&<div className="rl-wide rl-candidate"><strong>原始候选 · {c.result==='待查'?'待判':c.result==='查无可用资料'?'人工登记无可用资料':c.scene===c.candidate.scene?'人工登记采用':'人工登记另景替换'}</strong>
      <p>{c.candidate.scene} · {c.candidate.date} · {c.candidate.valid}/{c.candidate.total} 像元（{c.candidate.coverage}%）</p>
      <details><summary>冻结来源与版本</summary><p>{c.candidate.mask}；{c.candidate.resolution}</p>
        <p>运行 {c.candidate.runId} · 源版本 {c.candidate.sourceVersion} · 带入 {c.candidate.importedAt}</p>
        <a href={c.candidate.url} rel="noreferrer" target="_blank">原景目录</a></details>
      <small>下方是人工处理记录。采用、换景或查无资料均需写明理由；原候选保留，原始 MODIS 缺测不变。</small>
    </div>}
    <label>第 {c.step} 期检索结果
      <select value={c.result} onChange={e=>edit({result:e.target.value as SceneCheck['result']})}>
        <option>待查</option><option>查无可用资料</option><option>有可用资料</option>
      </select>
    </label>
    <label>候选影像或档案 ID
      <input maxLength={200} value={c.scene} onChange={e=>edit({scene:e.target.value})}/>
    </label>
    <label>有效日期
      <input type="date" min={c.start} max={c.end} value={c.date} onChange={e=>edit({date:e.target.value})}/>
    </label>
    <label>格内有效覆盖（%）
      <input inputMode="decimal" maxLength={12} value={c.coverage} onChange={e=>edit({coverage:e.target.value})}/>
    </label>
    <label className="rl-half">质量掩膜、覆盖范围和重采样
      <input placeholder="云、阴影、积雪、地类、原分辨率和处理方法" maxLength={200}
        value={c.quality} onChange={e=>edit({quality:e.target.value})}/>
    </label>
    <label className="rl-half">判读依据或排除原因
      <input maxLength={500} value={c.reason} onChange={e=>edit({reason:e.target.value})}/>
    </label>
  </div>
}

export default function ReviewLedger({cx,state,onChange,onPending,disabled=false}:Props){
  const start=useRef<HTMLElement>(null)
  const [drafts,setDrafts]=useState<Record<string,Draft>>({})
  const [notice,setNotice]=useState({id:'',text:'',error:false})
  const ids=new Set(cx.visible.map(c=>c.id))
  const visible=state.tasks.filter(t=>ids.has(t.cellId))
  const saved=visible.find(t=>t.cellId===cx.selected?.id)??visible[0]
  const [exporting,setExporting]=useState(false),[exportError,warn]=useState('')
  const pending=Object.keys(drafts).length
  const pendingCell=state.tasks.find(t=>drafts[t.key])?.cellId
  useEffect(()=>onPending?.(pendingCell),[onPending,pendingCell])
  const done=state.tasks.filter(t=>t.stage==='通过').length
  const checks=state.tasks.flatMap(t=>t.checks)
  const count=checks.filter(c=>!checkIssue(c)).length
  const c=cx.rows.find(row=>row.id===saved?.cellId)
  const header=<div className="rl-row">
    <h3>会审台账</h3>
    <span>复核通过 {done}/{state.tasks.length} 格{checks.length?' · 逐期补查 '+count+'/'+checks.length+' 项':''}</span>
    <button type="button" disabled={!state.tasks.length||!!pending||exporting} onClick={download}><Download/>
      {exporting?'正在生成表格…':'整批台账 XLSX · '+state.tasks.length+' 格'}</button>
    {exportError&&<span role="alert">{exportError}</span>}
  </div>
  async function download(){
    setExporting(true);warn('')
    try{
      const {ledgerXlsx}=await import('./ledger-workbook.ts')
      const data=ledgerXlsx(cx,state)
      const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
      const a=document.createElement('a')
      a.href=url
      a.download='会审台账-'+cx.info.runId.slice(0,10)+'.xlsx'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(url),5000)
    }catch{warn('会审台账生成失败，请核对资料和网络后重试。')}
    finally{setExporting(false)}
  }
  if(!saved||!c)return <section className="review-ledger">{header}<p>当前筛选下没有任务。选择持续下降林格查看。</p></section>
  const key=saved.key
  const draft=drafts[key]??{task:saved,reviewer:'',opinion:''}
  const {task:t}=draft
  const dirty=!!drafts[key]
  const readOnly=disabled||t.stage==='通过'||t.stage==='待复核'
  const periods=followUp(cx,c)
  const comparison=matchingControls(c,cx.rows)[0]
  const step=cx.info.frames[cx.frame].step
  const check=t.checks.find(item=>item.step===step)??t.checks[0]
  function locate(step:number,cell=t.cellId){
    const frame=cx.info.frames.findIndex(p=>p.step===step)
    if(frame>=0)cx.change({frame,cell})
  }
  const latest=t.decisions.at(-1)
  function edit(patch:Partial<Draft>){
    setNotice({id:'',text:'',error:false})
    setDrafts({...drafts,[key]:{...draft,...patch}})
  }
  function reset(){
    const copy={...drafts}
    delete copy[key]
    setDrafts(copy)
    setNotice({id:'',text:'',error:false})
  }
  function update(patch:Partial<LedgerTask>){
    edit({task:{...t,...patch}})
  }
  function commit(action:Parameters<typeof reviseTask>[2]){
    if((action==='提交'||action==='通过')&&(piiPattern.test(t.owner)||piiPattern.test(draft.reviewer))){
      setNotice({id:key,text:piiHint(t.owner+' '+draft.reviewer),error:true})
      return
    }
    try{
      const next=reviseTask(state,t,action,draft.reviewer,draft.opinion)
      onChange(next)
      reset()
      setNotice({id:key,text:t.cellId+' · v'+(t.revision+1)+' · '+next.tasks.find(task=>task.key===key)!.stage,error:false})
    }catch(error){
      setNotice({id:key,text:error instanceof Error?error.message:'未能保存，请核对内容。',error:true})
    }
  }
  function pick(id:string){
    cx.choose(id,false)
    start.current?.scrollIntoView({block:'start'})
  }
  return <section ref={start} className="review-ledger" aria-label="会审任务台账">
    {header}
    <div className="rl-row">
      <select aria-label="切换台账林格" value={c.id} onChange={e=>pick(e.target.value)}>
        {visible.map(row=><option value={row.cellId} key={row.key}>{row.number} · {row.cellId}{drafts[row.key]?' · 未保存':''}</option>)}
      </select>
      <strong>{t.job} · {t.stage} · v{t.revision}</strong>
      <span>{c.confirm===null?statusNames[c.status]:'随访第 '+c.confirm+' 期首达'} · 降水网格 #{c.rainId}</span>
    </div>
    {check?<div className="rl-gap">
      <div className="rl-row" role="group" aria-label="按随访期补查">
        {t.checks.map(p=><button key={p.step} type="button" aria-pressed={p.step===check.step} onClick={()=>locate(p.step)}>
          第 {p.step} 期 · {checkIssue(p)?'待补':'已填'}
        </button>)}
      </div>
      <p><strong>{check.start} 至 {check.end}</strong> · 有效子格 {periods.find(p=>p.step===check.step)?.valid}/4。
        按林格边界查同期 Sentinel-2 地表反射率或档案。补证独立记录，保留原缺测。</p>
    </div>:<div className="rl-periods">
      <span>同季偏差 · 连续两期 ≥ −{cx.info.spec.tolerance} 首达</span>
      {periods.map(p=><span key={p.step} data-hit={c.confirm!==null&&(p.step===c.confirm||p.step===c.confirm-1)}>
        第 {p.step} 期 · {p.delta??'缺测'}<small>{p.start} 至 {p.end}</small>
      </span>)}
    </div>}
    <fieldset disabled={readOnly}>
      <div className="rl-fields">
        <label>领取人
          <input value={t.owner} maxLength={40} placeholder="姓名或组内代号" onChange={e=>update({owner:e.target.value})}/>
          {piiHint(t.owner)&&<small role="alert" style={{color:'var(--ui-alert,#ffb899)'}}>{piiHint(t.owner)}</small>}
        </label>
        <label>期限
          <input type="date" value={t.due} onChange={e=>update({due:e.target.value})}/>
        </label>
        <label className="rl-half">{check?'检索来源与范围':'来源与证据索引'}
          <input maxLength={300} value={t.source} placeholder={check?'资料库、产品版本和检索范围':'影像编号或逐期记录位置'} onChange={e=>update({source:e.target.value})}/>
        </label>
      </div>
      {check&&<SceneFields check={check} edit={patch=>update({checks:t.checks.map(p=>p===check?{...p,...patch}:p)})}/>}
      <label>{check?'整格说明（选填）':'判读依据与后续限制'}
        <textarea rows={2} maxLength={800} placeholder={check?'有冲突请写明来源和处理建议':'注明确认期、后来是否再次走低、缺口或其他限制'}
          value={t.note} onChange={e=>update({note:e.target.value})}/>
      </label>
    </fieldset>
    <p>对照候选 {comparison?.id??'暂无匹配'} · 同事件、同雨格、同林型、同坡向和黏粒组中未持续下降的林格。{c.change&&'地类或质量变化自 '+c.change+'。'}</p>
    {latest&&<p className="rl-opinion">v{latest.revision} · {latest.reviewer} 于 {new Date(latest.at).toLocaleString('zh-CN')} {latest.verdict} · {latest.opinion}</p>}
    {!!t.history?.length&&<details><summary>经办与复核修订历史 · {t.history.length} 版</summary>
      {t.history.map(h=><div key={h.revision} className="rl-candidate">
        <strong>v{h.revision} · {h.owner||'未领取'} · {h.stage}</strong><p>{h.source||'尚无来源'} · {h.note||'尚无整格说明'}</p>
        {h.checks.map(c=><p key={c.step}>第 {c.step} 期 · {c.result} · {c.scene||'尚无景号'} · {c.reason||'尚未填写理由'}</p>)}
        {h.decisions.at(-1)&&<p>{h.decisions.at(-1)!.reviewer} · {h.decisions.at(-1)!.verdict} · {h.decisions.at(-1)!.opinion}</p>}
        <small>{h.updatedAt||'任务初始版'}</small>
      </div>)}
      <small>保存新经办人的说明不会改写旧版。更早版本未记录的内容不补造。</small>
    </details>}
    {t.stage==='待复核'&&!disabled&&<div className="rl-fields">
      <label>独立复核人
        <input value={draft.reviewer} maxLength={40} placeholder="须与领取人不同" onChange={e=>edit({reviewer:e.target.value})}/>
        {piiHint(draft.reviewer)&&<small role="alert" style={{color:'var(--ui-alert,#ffb899)'}}>{piiHint(draft.reviewer)}</small>}
      </label>
      <label className="rl-wide">复核意见
        <input value={draft.opinion} maxLength={600} placeholder="写明通过依据或需补充的内容" onChange={e=>edit({opinion:e.target.value})}/>
      </label>
    </div>}
    {!disabled&&<div className="rl-row">
      {!readOnly&&<>
        <button type="button" disabled={!dirty} onClick={()=>commit('保存')}>保存任务</button>
        <button type="button" className="rg-primary" onClick={()=>commit('提交')}>提交独立复核</button>
      </>}
      {t.stage==='待复核'&&<>
        <button type="button" className="rg-primary" onClick={()=>commit('通过')}>复核通过</button>
        <button type="button" onClick={()=>commit('退回')}>退回补证</button>
      </>}
      {readOnly&&<button type="button" disabled={dirty} onClick={()=>commit('重新编辑')}>重新编辑并重审</button>}
      {dirty&&<button type="button" onClick={reset}>放弃本格更改</button>}
      {pending>0&&<span>有 {pending} 格未保存，离开或导出前请保存。</span>}
    </div>}
    {notice.id===key&&<p role={notice.error?'alert':'status'}>{notice.text}</p>}
    {check&&<div className="rl-row">
      <span>同期补查 · 第 {check.step} 期</span>
      {visible.filter(row=>row.checks.some(p=>p.step===check.step)).map(row=>
        <button type="button" key={row.key} aria-pressed={row.cellId===c.id} onClick={()=>{locate(check.step,row.cellId);start.current?.scrollIntoView({block:'start'})}}>{row.cellId}</button>)}
    </div>}
    <div className="rl-list" tabIndex={0}>
      <table>
        <thead><tr>{['任务','林格','岗位','领取人','期限','依据','任务状态','版本'].map(text=><th key={text}>{text}</th>)}</tr></thead>
        <tbody>{visible.map(row=><tr key={row.key} data-selected={row.key===key}>
          <td>{row.number}</td><th scope="row"><button type="button" aria-pressed={row.key===key} onClick={()=>pick(row.cellId)}>{row.cellId}</button></th>
          <td>{row.job}</td><td>{row.owner||'待领取'}</td><td>{row.due||'待定'}</td><td>{evidenceLabel(row)}</td>
          <td>{row.stage}</td><td>{drafts[row.key]?'未保存':'v'+row.revision}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>每格一条主任务。查无资料也可提交检索记录，仍保留未定。人员代号和意见随交接文件导出，分享前请脱敏。</p>
  </section>
}
