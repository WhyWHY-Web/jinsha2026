import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {aiConfigured,reviewSentence,unavailable} from './ai-client.ts'
import {localOnly,privatePattern} from '../server/agent-analysis.ts'
import {statusNames} from '../server/recovery-common.ts'
import type {Context} from './recovery-data.ts'
import {checkClaims,canIssue,claimInputError,decisions,demoDraft,initialClaims,reviewedText,rulesOnly,sentenceEvidence,validClaims,
  type ClaimRow,type ClaimState,type Decision} from './claim-review.ts'
import './claim-review.css'

type Props={cx:Context;state:ClaimState;onChange:(state:ClaimState)=>void;onPending?:(message:string)=>void}

function EvidenceList({cx,row,revised=false}:{cx:Context;row:ClaimRow;revised?:boolean}){
  const {spec,frames,totals}=cx.info
  const [focus,setFocus]=useState('')
  const cells=new Map(cx.visible.map(c=>[c.id,c]))
  return <section>
    <h4>{revised?'修订依据 · '+row.verdict:'逐期证据'} · {row.refs.length} 条</h4>
    {revised?<p>{row.text}</p>:<>
      <p>事件纳入 {totals.included} 格，{totals.judged} 格可判。本次 {cells.size} 格涉及 {new Set(cx.visible.map(c=>c.rainId)).size} 个雨格。</p>
      <p>{spec.index} 同季偏差连续两期 ≤ −{spec.drop} 为持续降绿，连续两期 ≥ −{spec.tolerance} 为首次回升。后续观测单列。</p>
    </>}
    {!row.refs.length?<p>没有可用引用，请先核对范围。</p>:<>
      <small>选择一条记录可定位到对应林格和日期。</small>
      <div className="claim-refs">
        {row.refs.map(ref=>{
          const frame=frames[ref.frame],cell=cells.get(ref.cell)!
          return <button type="button" key={ref.id} aria-pressed={focus===ref.id} title={ref.id}
            onClick={()=>{setFocus(ref.id);cx.change({cell:ref.cell,frame:ref.frame})}}>
            <span><b>{ref.cell}</b> · 雨格 {cell.rainId} · {statusNames[cell.status]}</span>
            <span>{frame.step?'随访第 '+frame.step+' 期':'事件期'} · {frame.start} 至 {frame.end}</span>
            <span>偏差 <strong>{cell.delta[ref.frame]??'缺测'}</strong> · 有效子格 {ref.valid}/4
              {frame.step&&frame.step===cell.confirm?' · 首达':''}</span>
          </button>
        })}
      </div>
      {focus&&<small>证据编号 {focus}</small>}
    </>}
  </section>
}

function RulingForm({cx,row,parts,reviewer,save,edit,discard}:{cx:Context;row:ClaimRow;parts:ClaimRow[];reviewer:string;save:(row:ClaimRow)=>void;edit:()=>void;discard?:()=>void}){
  const [name,setName]=useState(row.reviewer||reviewer)
  const [decision,setDecision]=useState<Decision>(row.decision)
  const [reason,setReason]=useState(row.reason)
  const [replacement,setReplacement]=useState(row.replacement||row.suggestion)
  const [useAI,chooseAI]=useState(row.ai?.accepted??false)
  const {finding,ai}=row
  const acceptAI=!!finding&&decision==='接受建议'&&(useAI||!row.suggestion)
  const revised=decision==='修改'?checkClaims(cx,replacement):acceptAI?checkClaims(cx,finding.rewrite):[]
  const issue=(decision==='修改'||acceptAI)&&(!revised.length||revised.some(p=>p.verdict!=='支持'))
  return <form onChange={edit} onSubmit={e=>{
    e.preventDefault()
    const accepted=acceptAI||decision==='修改'&&replacement.trim()===finding?.rewrite
    save({...row,...(ai?{ai:{...ai,accepted}}:{}),decision,reason:reason.trim(),reviewer:name.trim(),replacement:decision==='修改'?replacement.trim():'',decidedAt:new Date().toISOString()})
  }}>
    <h4>人工审定 · {row.verdict}</h4>
    <p className="claim-issue">{row.gaps.join(' ')||'所核数量与本次记录相符，请确认句意及范围。'}</p>
    <p>{row.suggestion?'规则建议「'+row.suggestion+'」':'规则未给出替换稿。'}</p>
    {ai&&<div aria-live="polite">
      <strong>AI 辅助 · 待人工确认</strong>
      <p><small>{ai.model}{finding?' · '+finding.type+' · 置信度 '+finding.confidence:' · 未发现其他问题'}</small></p>
      {finding&&<>
        <p>整句改写「{finding.rewrite}」</p>
        <details><summary>引用依据 · {ai.evidenceIds.join('、')}</summary>
          {sentenceEvidence(cx,parts).filter(e=>ai.evidenceIds.includes(e.id)).map(e=><p key={e.id}><b>{e.id}</b> {e.text}</p>)}
        </details>
      </>}
    </div>}
    <label>复核人<input required maxLength={60} value={name} placeholder="姓名或代号" onChange={e=>setName(e.target.value)}/></label>
    <label>裁决<select value={decision} onChange={e=>setDecision(e.target.value as Decision)}>
      {decisions.map(d=><option key={d} disabled={d==='待审'||d==='接受建议'&&!row.suggestion&&!finding||d==='修改'&&!row.refs.length}>{d}</option>)}
    </select></label>
    {decision==='接受建议'&&finding&&row.suggestion&&<label className="claim-consent">
      <input type="checkbox" checked={useAI} onChange={e=>chooseAI(e.target.checked)}/>采用 AI 整句改写（默认采用规则建议）
    </label>}
    {decision==='修改'&&<label>修订句<textarea rows={3} maxLength={300} value={replacement} onChange={e=>setReplacement(e.target.value)}/></label>}
    {revised.map(part=><EvidenceList key={part.start+'-'+part.text} cx={cx} row={part} revised/>)}
    {issue&&<small>改稿仍需核对，保存后仅可导出待审稿。{revised.find(p=>p.gaps.length)?.gaps.join(' ')}</small>}
    <label>裁决理由<textarea required maxLength={300} rows={2} value={reason} placeholder="核对了哪些记录，还缺什么？" onChange={e=>setReason(e.target.value)}/></label>
    <button className="claim-action" disabled={!name.trim()||!reason.trim()||decision==='待审'||decision==='修改'&&!replacement.trim()}>保存意见</button>
    {discard&&<button type="button" onClick={discard}>放弃本句更改</button>}
    {row.decidedAt&&<small>{row.reviewer} · {row.decision} · {new Date(row.decidedAt).toLocaleString('zh-CN')}</small>}
  </form>
}

export default function ClaimReview({cx,state,onChange,onPending}:Props){
  const [dirty,setDirty]=useState(false)
  const [revision,reset]=useState(0)
  const [index,setIndex]=useState(0)
  const [pending,setPending]=useState(false)
  const [cloud,setCloud]=useState(aiConfigured)
  const [notice,setNotice]=useState('')
  const active=useRef<AbortController|null>(null)
  // A reviewer can edit the parallel ledger while waiting for a model response.
  // Merge through the current parent callback, never through a stale batch.
  const latest=useRef({state,onChange})
  useLayoutEffect(()=>{latest.current={state,onChange}},[state,onChange])
  const {draft,rows,meta}=state
  const selected=rows[index]??rows[0]
  const message=dirty?'第 '+selected.sentence+' 句的复核意见尚未保存':''
  useEffect(()=>onPending?.(message),[message,onPending])
  useEffect(()=>{
    setIndex(0);setPending(false);setNotice('')
    return ()=>active.current?.abort()
  },[cx.selection])
  if(!validClaims(cx,state))return <section className="claim-review">
    <p>试验、筛选或资料已变化，旧审稿失效。请重新核查。</p>
    <button onClick={()=>onChange(initialClaims(cx))}>按当前范围重建</button>
  </section>
  function edit(text:string){
    if(rows.some(r=>r.decidedAt)&&!window.confirm('更改原文将清除这一版已保存的人工意见，是否继续？'))return
    active.current?.abort();setPending(false)
    setIndex(0);setNotice(rows.length?'原文已改，请重新核查。':'')
    onChange({...state,version:state.version+(rows.length?1:0),draft:text,checkedAt:'',rows:[],meta:rulesOnly})
  }
  async function run(){
    const error=claimInputError(draft)
    if(error){setNotice(error);return}
    if(rows.some(r=>r.decidedAt)&&!window.confirm('重新核查将清除这一版已保存的人工意见，是否继续？'))return
    setIndex(0);setNotice('')
    const next={...state,version:state.version+(rows.length?1:0),checkedAt:new Date().toISOString(),rows:checkClaims(cx,draft),meta:rulesOnly}
    onChange(next)
    if(!cloud)return
    if(privatePattern.test(draft)||localOnly.test(draft)){setNotice(unavailable);return}
    const controller=new AbortController()
    active.current=controller
    setPending(true)
    const groups=[...new Set(next.rows.map(r=>r.sentence))]
    const results=await Promise.allSettled(groups.map(sentence=>{
      const parts=next.rows.filter(p=>p.sentence===sentence)
      return reviewSentence(draft.slice(parts[0].start,parts.at(-1)!.end),sentenceEvidence(cx,parts),controller.signal)
    }))
    if(controller.signal.aborted)return
    setPending(false)
    const current=latest.current.state
    if(current.checkedAt!==next.checkedAt||current.draft!==draft){
      if(results.some(r=>r.status==='rejected'))setNotice(unavailable)
      return
    }
    const reviewed=current.rows.map(row=>{
      const result=results[groups.indexOf(row.sentence)]
      return !row.decidedAt&&result.status==='fulfilled'?{...row,...result.value}:row
    })
    const failed=results.some(r=>r.status==='rejected')
    latest.current.onChange({...current,rows:reviewed,meta:{...rulesOnly,notice:failed?unavailable:''}})
  }
  function save(row:ClaimRow){
    setDirty(false)
    const updated=rows.map(r=>r===selected?row:r)
    onChange({...state,rows:updated,reviewer:row.reviewer})
    const next=updated.findIndex(r=>r.decision==='待审')
    if(next>=0)setIndex(next)
    setNotice('已记录「'+row.text+'」的复核意见。')
  }
  const finalText=reviewedText(state)
  return <section className="claim-review" aria-label="简报逐句审稿">
    <div className="claim-head">
      <h3>简报逐句审稿</h3>
      <strong>{pending?'规则已完成 · AI 复核中':rows.some(r=>r.ai)?'规则初筛 + AI 复核':meta.hints.length?'智谱语义分类 · 本地查证':'仅规则核查'}</strong>
      <small>第 {state.version} 版 · 锁定 {state.cells.length} 格 · {cx.info.name} · {cx.info.event.start} 至 {cx.info.event.end}</small>
    </div>
    <div className="claim-grid">
      <section>
        <label>待审原文 {draft===demoDraft&&<small>· 模拟初稿，含待核实表述</small>}
          <textarea rows={5} maxLength={600} value={draft} disabled={dirty} placeholder="粘贴一段脱敏初稿" onChange={e=>edit(e.target.value)}/>
        </label>
        <small>每次最多 600 字。改动原文将清除当前意见。</small>
        {aiConfigured&&<label className="claim-consent"><input type="checkbox" disabled={pending} checked={cloud} onChange={e=>setCloud(e.target.checked)}/>将脱敏句子和对应证据发送给智谱复核</label>}
        <button type="button" className="claim-action" onClick={run} disabled={pending||dirty}>逐句核查</button>
        <p role="status">{dirty?message+'，请先保存或放弃更改。':notice||meta.notice}</p>
        {!!meta.calls&&<small>{meta.model} · {meta.calls} 次 · {meta.elapsedMs} ms · {meta.tokens??'未知'} tokens · 实付待对账</small>}
        <div className="claim-parts">
          {rows.map((row,i)=><button type="button" key={row.start} disabled={dirty&&selected!==row} aria-pressed={selected===row} onClick={()=>setIndex(i)}>
            <span>第 {row.sentence} 句 · {row.verdict} · {row.decision}</span>{row.text}
          </button>)}
        </div>
      </section>
      {selected?<><EvidenceList key={state.version+'-'+selected.start} cx={cx} row={selected}/>
        <fieldset><RulingForm key={state.version+'-'+selected.start+'-'+selected.decidedAt+'-'+revision}
          cx={cx} row={selected} parts={rows.filter(r=>r.sentence===selected.sentence)} reviewer={state.reviewer} save={save} edit={()=>setDirty(true)}
          discard={dirty?()=>{setDirty(false);reset(v=>v+1)}:undefined}/></fieldset></>
        :<section className="claim-facts">
          <h4>核查范围</h4>
          <p>在 {cx.info.totals.judged} 个事件可判林格中，本次复核 {cx.visible.length} 格。其中 {cx.visible.filter(c=>c.confirm!==null).length} 格首次达线，{cx.visible.filter(c=>c.status==='unknown').length} 格随访缺测未定。</p>
          <p>核查后，选择原文片段查看对应期次和改写建议。逐条填写裁决理由，存在补证项时只能交出待审稿。</p>
        </section>}
    </div>
    {!!rows.length&&<div className="claim-result">
      <strong>{canIssue(cx,state)?'逐句意见已齐，待负责人签发':'待审稿 · '+rows.filter(r=>r.decidedAt).length+'/'+rows.length+' 已审'}</strong>
      <p>{finalText||'接受建议或保存修订后，此处汇总拟用文本。驳回的片段保留在审稿记录中。'}</p>
    </div>}
  </section>
}
