import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {AICallError,isAiConfigured,reviewModel,reviewSentence,unavailable,type HttpRequestRecord,type ReviewAttemptStage} from './ai-client.ts'
import {reviewVersion} from '../server/ai-evidence.ts'
import {claimPromptVersion,structuredClaims,type StructuredClaim,type StructuredClaimType} from '../server/claim-analysis.ts'
import {briefStatusNames as statusNames,normalizeCounts,outcomeText,periodCounts} from '../server/brief-facts.ts'
import {localOnly,privatePattern} from '../server/agent-analysis.ts'
import {piiHint,piiPattern} from './pii.ts'
import {patrolRun} from './recovery-view.ts'
import type {Context} from './recovery-data.ts'
import {checkClaims,canIssue,claimInputError,claimTypeLabels,decisions,demoDraft,describeUnderstanding,initialClaims,reviewedText,rulesOnly,sentenceEvidence,validClaims,
  type ClaimRow,type ClaimState,type Decision,type ReviewAttempt} from './claim-review.ts'
import './claim-review.css'

export type ClaimReviewProps={cx:Context;state:ClaimState;onChange:(state:ClaimState)=>void;onPending?:(message:string)=>void
  revisionLocked:boolean;onRevise:(state:ClaimState)=>Promise<boolean>
  pendingDraft?:{id:number;text:string}|null;onConsumeDraft?:()=>void
  onExportPdf?:()=>void;pdfPending?:boolean}

function formatEvidenceLabel(id:string){
  if(id==='limits')return '边界说明'
  if(id==='summary')return '批次摘要'
  if(id==='criteria')return '判定标准'
  if(id==='checked/original')return '原句核验'
  if(id.startsWith('event/'))return '事件期记录（'+id.slice(6)+'）'
  if(id.startsWith('followup/'))return '随访记录（'+id.slice(9)+'）'
  if(id.startsWith('prior/'))return '事件前记录（'+id.slice(6)+'）'
  const parts=id.split('/')
  if(parts.length>=4&&/^R\d+C\d+$/i.test(parts[1]))return `逐期观测（${parts[1]} · ${parts[2]}）`
  return '研究记录'
}

function SuggestionDiff({original,suggested}:{original:string;suggested:string}){
  const before=Array.from(original),after=Array.from(suggested)
  let start=0,end=0
  while(start<Math.min(before.length,after.length)&&before[start]===after[start])start++
  while(end<Math.min(before.length,after.length)-start&&before[before.length-1-end]===after[after.length-1-end])end++
  const prefix=before.slice(0,start).join(''),suffix=end?before.slice(-end).join(''):''
  return <div className="claim-diff" aria-label="原文与建议差异">
    <p>原文：{prefix}<del>{before.slice(start,before.length-end).join('')}</del>{suffix}</p>
    <p>建议：{prefix}<ins>{after.slice(start,after.length-end).join('')}</ins>{suffix}</p>
    <small>删除线表示删改，下划线表示新增；差异标记不代表建议已获人工认可。</small>
  </div>
}

function EvidenceList({cx,row,revised=false}:{cx:Context;row:ClaimRow;revised?:boolean}){
  const {spec,frames,totals}=cx.info
  const [focus,setFocus]=useState('')
  const cells=new Map(cx.visible.map(c=>[c.id,c]))
  const step=normalizeCounts(row.text).match(/第(\d+)期/)
  const counts=row.kind==='rebound'&&!row.subject.match(/R\d+C\d+/)&&step?
    periodCounts(cx.visible,frames,frames.findIndex(f=>f.phase==='after'&&f.step===Number(step[1]))):null
  return <section aria-label="审稿证据">
    <h4>{revised?'修订依据 · '+row.verdict:'逐期证据'} · {row.refs.length} 条</h4>
    {revised?<p>{row.text}</p>:<>
      <p>事件纳入 {totals.included} 个林格（约 463 m 森林小格），{totals.judged} 格可判（{totals.included-totals.judged} 格缺测排除）。本次持续下降批 {cells.size} 格涉及 {new Set(cx.visible.map(c=>c.rainId)).size} 个 5 km 降水网格。</p>
      <p>{spec.index} 同季偏差连续两期 ≤ −{spec.drop} 为持续下降批，连续两期 ≥ −{spec.tolerance} 为首达线（回升线）。后续观测单列。</p>
    </>}
    {counts&&<p>整批 {counts.total} 格 · 第 {counts.step} 期新增 {counts.new} 格，累计 {counts.cumulative} 格首次达线，当期 {counts.valid}/{counts.total} 格有效。</p>}
    {!row.refs.length?<p>没有可用引用，请先核对范围。</p>:<>
      <small>选择一条记录可定位到对应林格和日期。</small>
      <div className="claim-refs">
        {row.refs.map(ref=>{
          const frame=frames[ref.frame],cell=cells.get(ref.cell)!
          const delta=cell.delta[ref.frame]
          const role=frame.step!==null?
            delta===null?'缺测，需补证':
            cell.confirm!==null&&frame.step>cell.confirm&&delta< -spec.tolerance?'首达后再次低于线':
            cell.confirm!==null&&[cell.confirm-1,cell.confirm].includes(frame.step)?'首达判据所用读数':'随访读数':'事件期读数'
          return <button type="button" key={ref.id} aria-pressed={focus===ref.id} title={ref.id}
            onClick={()=>{setFocus(ref.id);cx.change({cell:ref.cell,frame:ref.frame})}}>
            <span><b>{ref.cell}</b> · 降水网格 #{cell.rainId} · {statusNames[cell.status]}</span>
            <span>{frame.step?'随访第 '+frame.step+' 期':'事件期'} · {frame.start} 至 {frame.end}</span>
            <span>偏差 <strong>{delta??'缺测'}</strong> · 有效子格 {ref.valid}/4 · {role}</span>
          </button>
        })}
      </div>
      {focus&&<small>证据编号 {formatEvidenceLabel(focus)}</small>}
    </>}
    {row.external?.map(e=><div key={e.id} className="claim-counter">
      <h4>早于事件的影像反证</h4><p>{e.text}</p>
      <p>下一步核对历史地表用途与巡护记录，再对照北部林缘和南部林冠。</p>
      <button type="button" onClick={()=>cx.change({patrol:'site'})}>查看日期影像与共同像元表</button>
      <small>证据 {formatEvidenceLabel(e.id)} · {cx.info.spec.version}</small>
    </div>)}
  </section>
}

function RulingForm({cx,row,parts,sentence,reviewer,pending,save,edit,discard,canAdjust,onAdjust}:{cx:Context;row:ClaimRow;parts:ClaimRow[];sentence:string;reviewer:string;pending?:boolean;save:(row:ClaimRow)=>void;edit:()=>void;discard?:()=>void;canAdjust?:boolean;onAdjust?:(patch:Partial<StructuredClaim>)=>void}){
  const [name,setName]=useState(row.reviewer||reviewer)
  const [decision,setDecision]=useState<Decision>(row.decision)
  const [reason,setReason]=useState(row.reason)
  const [replacement,setReplacement]=useState(row.replacement||row.suggestion)
  const [useAI,chooseAI]=useState(row.ai?.accepted??false)
  const [editingUnderstanding,setEditingUnderstanding]=useState(false)
  const [rulingOpen,setRulingOpen]=useState(false)
  const [uClaim,setUClaim]=useState<StructuredClaimType>(row.understanding.claim)
  const [uCount,setUCount]=useState(row.understanding.count===null?'':String(row.understanding.count))
  const [uPeriod,setUPeriod]=useState(row.understanding.period===null?'':String(row.understanding.period))
  const [uNegated,setUNegated]=useState(row.understanding.negated)
  const {finding,ai}=row
  const saved=!!row.decidedAt
  const siblingSaved=parts.some(part=>part!==row&&part.decidedAt)
  const canAdopt=!!finding&&!siblingSaved
  const acceptAI=canAdopt&&decision==='接受建议'&&(useAI||!row.suggestion)
  const copiesAI=decision==='修改'&&!!finding&&replacement.trim()===finding.rewrite
  const blocked=siblingSaved&&copiesAI
  const revised=decision==='修改'?checkClaims(cx,replacement):acceptAI?checkClaims(cx,finding.rewrite):[]
  const issue=(decision==='修改'||acceptAI)&&(!revised.length||revised.some(p=>p.verdict!=='支持'))
  const missingFields=[!name.trim()?'填写复核人':'',decision==='待审'?'选择裁决':'',decision==='修改'&&!replacement.trim()?'填写修订句':'',!reason.trim()?'填写裁决理由':''].filter(Boolean)
  const quickAdopt=()=>{
    if(saved||blocked)return
    edit()
    if(canAdopt&&!row.suggestion)chooseAI(true)
    setDecision('接受建议')
    if(!reason.trim())setReason('已核对逐期林格读数与缺测记录，按证据口径采纳改写建议。')
    setRulingOpen(true)
  }
  return <form onChange={edit} onSubmit={e=>{
    e.preventDefault()
    if(saved||blocked)return
    const accepted=acceptAI||copiesAI
    save({...row,...(ai?{ai:{...ai,accepted}}:{}),decision,reason:reason.trim(),reviewer:name.trim(),replacement:decision==='修改'?replacement.trim():'',decidedAt:new Date().toISOString()})
  }}>
    <h4>判定结果 · <b className="claim-verdict-badge" data-verdict={row.verdict}>{row.verdict}</b></h4>
    <p className="claim-issue">{row.gaps.join(' ')||'所核数量与本次记录相符，请确认句意及范围。'}</p>
    <p>{row.suggestion?'建议改写：「'+row.suggestion+'」':'规则未给出替换稿。'}</p>
    {row.suggestion&&row.suggestion!==row.text&&<SuggestionDiff original={row.text} suggested={row.suggestion}/>}
    {finding&&<div aria-live="polite" className="claim-ai-box">
      <div className="claim-ai-head">
        <strong>智能核查意见 · {parts.every(p=>p.verdict==='支持')?'原句事实核对通过，仅供措辞参考':'建议改写供参考'}</strong>
        <span className="claim-ai-badge">智能版</span>
      </div>
      <p><small>{ai?.model??reviewModel}{!parts.every(p=>p.verdict==='支持')?' · '+finding.type:' · 措辞参考'}</small></p>
      {finding.reason&&<p className="claim-ai-reason">核查说明：{finding.reason}</p>}
      <p>整句改写：「{finding.rewrite}」</p>
      <SuggestionDiff original={sentence} suggested={finding.rewrite}/>
      <details><summary>引用依据 · {[...new Set((ai?.evidenceIds??finding.evidenceIds).map(formatEvidenceLabel))].join('、')}</summary>
        {sentenceEvidence(cx,parts).filter(e=>(ai?.evidenceIds??finding.evidenceIds).includes(e.id)).map(e=><p key={e.id}><b>{formatEvidenceLabel(e.id)}</b> {e.text}</p>)}
      </details>
    </div>}
    {!finding&&pending&&!ai&&<div aria-live="polite" className="claim-ai-box claim-ai-pending">
      <small>智能改写补充中，约 10–20 秒</small>
    </div>}
    {!saved&&!blocked&&(row.suggestion||canAdopt)&&<button type="button" className="claim-quick-adopt" onClick={quickAdopt}>一键采纳建议并填理由</button>}
    <details className="claim-ruling-box" open={saved||Boolean(discard)||rulingOpen||undefined}>
      <summary>人工裁决与留痕 · {row.decidedAt?'已记录（'+row.decision+'）':'展开填写或确认保存'}</summary>
      <div className="claim-ruling-inner">
        <div className="claim-understanding">
          <p><strong>系统理解为：</strong>{describeUnderstanding(row.understanding)}</p>
          {canAdjust&&!saved&&onAdjust&&<details>
            <summary className="claim-adjust-toggle">高级：调整句意理解</summary>
            <div className="claim-understanding-editor">
              <label>断言类型<select aria-label="理解断言类型" value={uClaim} onChange={e=>setUClaim(e.target.value as StructuredClaimType)}>
                {structuredClaims.map(c=><option key={c} value={c}>{claimTypeLabels[c]}</option>)}
              </select></label>
              <label>数量（格，留空表示未指明）<input type="number" min={0} max={100000} value={uCount} onChange={e=>setUCount(e.target.value)}/></label>
              <label>随访期次（1–12，留空表示整批）<input type="number" min={1} max={12} value={uPeriod} onChange={e=>setUPeriod(e.target.value)}/></label>
              <label className="claim-consent"><input type="checkbox" checked={uNegated} onChange={e=>setUNegated(e.target.checked)}/>含否定表述</label>
              <button type="button" onClick={()=>{
                const countNum=uCount.trim()===''?null:Math.max(0,Math.floor(Number(uCount)))
                const periodNum=uPeriod.trim()===''?null:Math.min(12,Math.max(1,Math.floor(Number(uPeriod))))
                onAdjust({
                  claim:uClaim,
                  count:countNum!==null&&Number.isSafeInteger(countNum)?countNum:null,
                  period:periodNum!==null&&Number.isSafeInteger(periodNum)?periodNum:null,
                  negated:uNegated
                })
                setEditingUnderstanding(false)
              }}>按修改后理解重判</button>
            </div>
          </details>}
        </div>
        <label>复核人<input aria-label="复核人" required readOnly={saved} maxLength={60} value={name} placeholder="姓名或代号" onChange={e=>setName(e.target.value)}/></label>
        <label>裁决<select aria-label="裁决" disabled={saved} value={decision} onChange={e=>setDecision(e.target.value as Decision)}>
          {decisions.map(d=><option key={d} disabled={d==='待审'||d==='保留原句'&&row.verdict!=='支持'||d==='接受建议'&&!row.suggestion&&!canAdopt||d==='修改'&&!row.refs.length}>{d}</option>)}
        </select></label>
        {decision==='接受建议'&&canAdopt&&row.suggestion&&<label className="claim-consent">
          <input type="checkbox" checked={useAI} disabled={saved} onChange={e=>chooseAI(e.target.checked)}/>采用 AI 整句改写（同时处理本句全部片段，默认采用规则建议）
        </label>}
        {siblingSaved&&finding&&!row.decidedAt&&<small>本句已有其他片段完成裁决。要采用整句建议，请另起修订。</small>}
        {decision==='修改'&&<label>修订句<textarea aria-label="修订句" rows={3} maxLength={300} value={replacement} readOnly={saved} onChange={e=>setReplacement(e.target.value)}/></label>}
        {revised.map(part=><EvidenceList key={part.start+'-'+part.text} cx={cx} row={part} revised/>)}
        {issue&&<small>改稿仍需核对，保存后仅可导出待审稿。{revised.find(p=>p.gaps.length)?.gaps.join(' ')}</small>}
        <label>裁决理由<textarea aria-label="裁决理由" required readOnly={saved} maxLength={300} rows={2} value={reason} placeholder="核对了哪些记录，还缺什么？" onChange={e=>setReason(e.target.value)}/></label>
        <div className="claim-save">
          {!saved&&!blocked&&missingFields.length>0&&<small>完成保存还需：{missingFields.join('、')}</small>}
          <button className="claim-action" disabled={saved||blocked||missingFields.length>0}>保存意见并到下一条</button>
          {discard&&<button type="button" onClick={discard}>放弃本句更改</button>}
        </div>
        {row.decidedAt&&<small>{row.reviewer} · {row.decision} · {new Date(row.decidedAt).toLocaleString('zh-CN')}。修改已记录的裁决请另起修订。</small>}
      </div>
    </details>
  </form>
}

export default function ClaimReview({cx,state,onChange,onPending,revisionLocked,onRevise,pendingDraft,onConsumeDraft,onExportPdf,pdfPending}:ClaimReviewProps){
  const [dirty,setDirty]=useState(false)
  const [revision,reset]=useState(0)
  const [index,setIndex]=useState(0)
  const [pending,setPending]=useState(false)
  const cloudAvailable=isAiConfigured()
  const [cloudPref,setCloudPref]=useState(true)
  const cloud=cloudAvailable&&cloudPref
  const [notice,setNotice]=useState('')
  const [revising,setRevising]=useState(false)
  const [liveSentCount,setLiveSentCount]=useState(0)
  const [userClickCount,setUserClickCount]=useState(0)
  const [runTelemetry,setRunTelemetry]=useState<{requestCount:number;retryCount:number;statuses:Array<number|null>;cacheHit:boolean;elapsedMs:number}|null>(null)
  const active=useRef<AbortController|null>(null)
  const generation=useRef(0)
  const consumedDraft=useRef<number|null>(null)
  // A reviewer can edit the parallel ledger while waiting for a model response.
  // Merge through the current parent callback, never through a stale batch.
  const latest=useRef({state,onChange})
  useLayoutEffect(()=>{latest.current={state,onChange}},[state,onChange])
  const {draft,rows,meta}=state
  const hasRuling=rows.some(row=>!!row.decidedAt)
  const selected=rows[index]??rows[0]
  const message=dirty&&selected?'第 '+selected.sentence+' 句的复核意见尚未保存':''
  useEffect(()=>onPending?.(message),[message,onPending])
  useEffect(()=>{
    setIndex(0);setPending(false);setNotice('');setLiveSentCount(0);setUserClickCount(0);setRunTelemetry(null)
    return ()=>{generation.current++;active.current?.abort()}
  },[cx.selection])
  useEffect(()=>{
    if(!pendingDraft||consumedDraft.current===pendingDraft.id)return
    consumedDraft.current=pendingDraft.id
    if(hasRuling||revising){
      setNotice('已有人工裁决，请先另起修订版再载入新简报草稿。')
      onConsumeDraft?.()
      return
    }
    const text=pendingDraft.text
    const next={...latest.current.state,version:latest.current.state.version+(latest.current.state.rows.length?1:0),draft:text,checkedAt:new Date().toISOString(),rows:checkClaims(cx,text),meta:rulesOnly}
    setIndex(0)
    setNotice('已载入助手起草的简报并完成逐句规则核查。')
    onChange(next)
    onConsumeDraft?.()
  },[pendingDraft?.id])
  if(!validClaims(cx,state))return <section className="claim-review">
    <p>试验、筛选或资料已变化，旧审稿失效。请重新核查。</p>
    <button onClick={()=>onChange(initialClaims(cx))}>按当前范围重建</button>
  </section>
  if(state.promptVersion!==claimPromptVersion)return <section className="claim-review">
    <h3>历史审稿 · {state.promptVersion}</h3>
    <p>原意见与引用按旧规则保留。请到“签发交接”另起修订版，再按当前规则复核；原版会归档。</p>
    <p>{reviewedText(state)||state.draft}</p>
  </section>
  function edit(text:string){
    if(hasRuling||revising)return
    active.current?.abort();setPending(false);setLiveSentCount(0);setUserClickCount(0);setRunTelemetry(null)
    setIndex(0);setNotice(rows.length?'原文已改，请重新核查。':'')
    onChange({...state,version:state.version+(rows.length?1:0),draft:text,checkedAt:'',rows:[],
      attempts:state.attempts?.map(a=>a.status==='未完成'?{...a,status:'取消',elapsedMs:Date.now()-Date.parse(a.at),error:'更改原文已中止请求；费用待对账'}:a),meta:rulesOnly})
  }
  async function revise(){
    if(revisionLocked||pending||dirty||revising)return
    setRevising(true)
    try{
      const next={...initialClaims(cx),version:state.version+1,draft}
      if(await onRevise(next)){
        setIndex(0)
        setNotice('原文、人工意见与请求已归档。修改新版本后重新核查。')
      }else setNotice('未能归档原版，当前审稿保持不变。')
    }finally{setRevising(false)}
  }
  async function run(retry=false){
    const error=claimInputError(draft)
    if(error){setNotice(error);return}
    if(revising){setNotice('正在归档上一版本，请稍候再点「逐句核查」。');return}
    if(!retry&&hasRuling){setNotice('本版已有人工裁决，请先点击「归档并另起审稿修订」后再核查。');return}
    if((state.attempts?.length??0)>176){setNotice('本版请求记录已满，请先下载交接包，再另起修订。');return}
    setIndex(0)
    const next=retry?state:{...state,version:state.version+(rows.length?1:0),checkedAt:new Date().toISOString(),rows:checkClaims(cx,draft),meta:rulesOnly}
    if(!cloud){
      if(!retry)onChange(next)
      setNotice(cloudAvailable?'已按本地规则完成核查（当前未开启智能核查）。':'已按本地规则完成核查（未配置模型代理）。')
      return
    }
    if(privatePattern.test(draft)||localOnly.test(draft)||piiPattern.test(draft)){
      if(!retry)onChange(next)
      setNotice(piiHint(draft)||'原句含敏感或隐私信息，已仅按本地规则核查。')
      return
    }
    if(typeof navigator!=='undefined'&&navigator.onLine===false){
      if(!retry)onChange(next)
      setNotice('当前处于离线状态，已按本地规则完成核查。')
      return
    }
    const groups=[...new Set(next.rows.filter(r=>!retry||!r.ai&&!next.rows.some(p=>p.sentence===r.sentence&&p.decidedAt)).map(r=>r.sentence))]
    if(!groups.length){
      if(!retry)onChange(next)
      setNotice(retry?'所有未裁决句子均已完成核查，无需重试。':'未识别到可核查的句段，请检查待审原文。')
      return
    }
    setNotice('')
    const controller=new AbortController()
    active.current?.abort()
    active.current=controller
    const requestGeneration=++generation.current
    setPending(true)
    setLiveSentCount(groups.length)
    setUserClickCount(c=>c+1)
    setRunTelemetry(null)
    const runStart=performance.now()
    const started=groups.map(sentence=>{
      const parts=next.rows.filter(p=>p.sentence===sentence)
      return {sentence,start:parts[0].start,end:parts.at(-1)!.end,at:new Date().toISOString(),elapsedMs:0,model:reviewModel,promptVersion:reviewVersion,
        status:'未完成' as const,error:'请求尚未完成；中断后的费用仍待对账',tokens:null,costCny:null,draftVersion:next.version,quote:draft.slice(parts[0].start,parts.at(-1)!.end),
        httpStatus:null,requestCount:0,retryCount:0,stage:'sent_pending' as ReviewAttemptStage,discardReason:''}
    })
    onChange({...next,attempts:[...(next.attempts??[]),...started]})
    const attempts:ReviewAttempt[]=[]
    const extractedAll:StructuredClaim[]=[]
    const allRequests:HttpRequestRecord[]=[]
    let livePrimaryCount=0
    const onHttp=(rec:HttpRequestRecord)=>{
      allRequests.push(rec)
      if(!rec.isRetry){
        livePrimaryCount++
        if(generation.current===requestGeneration)setLiveSentCount(livePrimaryCount)
      }
    }
    let extractCalls=0,extractTokens=0,extractModelUsed:string|null=null
    const results=await Promise.allSettled(groups.map(async sentence=>{
      const parts=next.rows.filter(p=>p.sentence===sentence)
      const sentenceText=draft.slice(parts[0].start,parts.at(-1)!.end)
      const start=performance.now(),entry=started.find(a=>a.sentence===sentence)!
      const sentenceRequests:HttpRequestRecord[]=[]
      const reviewRes=await reviewSentence(sentenceText,sentenceEvidence(cx,parts),controller.signal,cx.info.runId,sentenceRequests,onHttp).then(
        result=>({ok:true as const,result}),
        error=>({ok:false as const,error})
      )
      if(reviewRes.ok){
        const r=reviewRes.result
        if(r.extracted?.length){
          if(!r.fromCache)extractCalls++
          if(r.tokens!==null)extractTokens+=r.tokens
          extractModelUsed=r.ai.model
          extractedAll.push(...r.extracted)
        }
        const primaryCount=sentenceRequests.filter(req=>!req.isRetry).length
        const retryCount=sentenceRequests.filter(req=>req.isRetry).length
        const lastStatus=r.httpStatus??sentenceRequests.at(-1)?.httpStatus??200
        attempts.push({
          ...entry,
          elapsedMs:Math.round(performance.now()-start),
          model:r.ai.model,
          promptVersion:reviewVersion,
          status:'收到',
          error:'',
          tokens:r.tokens,
          costCny:null,
          httpStatus:lastStatus,
          requestCount:primaryCount,
          retryCount,
          stage:r.stage,
          discardReason:r.discardReason.slice(0,240),
        })
        return r
      }
      const err=reviewRes.error
      const primaryCount=sentenceRequests.filter(req=>!req.isRetry).length
      const retryCount=sentenceRequests.filter(req=>req.isRetry).length
      const errStatus=err instanceof AICallError?err.httpStatus:(sentenceRequests.at(-1)?.httpStatus??null)
      const errMessage=err instanceof Error?err.message:'模型超时/解析失败'
      const stage:ReviewAttemptStage=controller.signal.aborted?'timeout_fallback':errStatus===200?'received_rejected':'timeout_fallback'
      const errorText=errStatus===200?errMessage:(/HTTP \d+/.test(errMessage)?errMessage:'超时或返回未通过证据校验（'+errMessage+'）')
      attempts.push({
        ...entry,
        elapsedMs:Math.round(performance.now()-start),
        model:reviewModel,
        promptVersion:reviewVersion,
        status:controller.signal.aborted?'取消':'回退',
        error:errorText.slice(0,240),
        tokens:null,
        costCny:null,
        httpStatus:errStatus,
        requestCount:primaryCount,
        retryCount,
        stage,
        discardReason:(errStatus===200?errMessage:'').slice(0,240),
      })
      throw reviewRes.error
    }))
    if(controller.signal.aborted||generation.current!==requestGeneration)return
    setPending(false)
    const runStatuses=allRequests.length
      ?[...new Set(allRequests.map(r=>r.httpStatus))]
      :[...new Set(attempts.map(a=>a.httpStatus??null))]
    setRunTelemetry({
      requestCount:allRequests.filter(r=>!r.isRetry).length,
      retryCount:allRequests.filter(r=>r.isRetry).length,
      statuses:runStatuses,
      cacheHit:allRequests.length===0&&attempts.length>0,
      elapsedMs:Math.round(performance.now()-runStart)
    })
    const current=latest.current.state
    if(current.checkedAt!==next.checkedAt||current.draft!==draft||current.version!==next.version||current.selection!==next.selection||current.runId!==next.runId||current.sourceVersion!==next.sourceVersion){
      if(results.some(r=>r.status==='rejected'))setNotice(unavailable)
      return
    }
    const nextMeta=extractedAll.length?{
      ...current.meta,
      model:extractModelUsed??current.meta.model,
      calls:Math.min(200,Math.max(1,current.meta.calls+extractCalls)),
      tokens:extractTokens>0?(current.meta.tokens??0)+extractTokens:current.meta.tokens,
      extracted:extractedAll
    }:current.meta
    const baseRows=extractedAll.length?checkClaims(cx,draft,nextMeta):current.rows
    const reviewed=baseRows.map((row,idx)=>{
      const curRow=current.rows[idx]
      const result=results[groups.indexOf(row.sentence)]
      const protectedSentence=current.rows.some(p=>p.sentence===row.sentence&&p.decidedAt)
      if(protectedSentence&&curRow)return curRow
      return result?.status==='fulfilled'&&(result.value.finding||result.value.issueNull)?{...row,ai:result.value.ai,finding:result.value.finding}:(curRow?{...row,ai:curRow.ai,finding:curRow.finding}:row)
    })
    const failed=results.some(r=>r.status==='rejected')
    latest.current.onChange({...current,rows:reviewed,attempts:(current.attempts??[]).map(a=>
      attempts.find(done=>done.at===a.at&&done.sentence===a.sentence&&done.draftVersion===a.draftVersion)??a),meta:{...nextMeta,notice:failed?unavailable:''}})
  }
  function adjustUnderstanding(partIndex:number,patch:Partial<StructuredClaim>){
    if(hasRuling||revising||pending)return
    const nextOverrides={...(state.meta.overrides??{}),[partIndex]:{...(state.meta.overrides?.[partIndex]??{}),...patch}}
    const nextMeta={...state.meta,overrides:nextOverrides}
    const updatedRows=checkClaims(cx,draft,nextMeta).map((row,idx)=>({
      ...row,
      ...(rows[idx]?.ai?{ai:rows[idx].ai,finding:rows[idx].finding}:{})
    }))
    setDirty(false)
    onChange({...state,meta:nextMeta,rows:updatedRows})
    setNotice('已按调整后的理解重新执行规则核查。')
  }
  function save(row:ClaimRow){
    if(selected?.decidedAt||row.ai?.accepted&&rows.some(r=>r.sentence===row.sentence&&r!==selected&&r.decidedAt))return
    setDirty(false)
    const updated=rows.map(r=>r===selected?row:row.ai?.accepted&&r.sentence===row.sentence?
      {...r,ai:row.ai,finding:row.finding,decision:row.decision,reason:row.reason,reviewer:row.reviewer,decidedAt:row.decidedAt,replacement:row.replacement}:r)
    onChange({...state,rows:updated,reviewer:row.reviewer})
    const next=updated.findIndex(r=>r.decision==='待审')
    if(next>=0)setIndex(next)
    setNotice('已记录「'+row.text+'」的复核意见。')
  }
  const finalText=reviewedText(state)
  const sentences=[...new Set(rows.map(r=>r.sentence))]
  const completed=sentences.filter(s=>rows.some(r=>r.sentence===s&&r.ai)).length
  const withFinding=sentences.filter(s=>rows.some(r=>r.sentence===s&&r.finding)).length
  const retryable=sentences.some(s=>rows.some(r=>r.sentence===s&&!r.ai)&&!rows.some(r=>r.sentence===s&&r.decidedAt))
  const previewRows=rows.length?rows:checkClaims(cx,draft)
  const currentAttempts=(state.attempts??[]).filter(a=>(a.draftVersion??state.version)===state.version)
  const totalRequestsLogged=runTelemetry?runTelemetry.requestCount:currentAttempts.reduce((sum,a)=>sum+(a.requestCount??1),0)
  const totalRetries=runTelemetry?runTelemetry.retryCount:currentAttempts.reduce((sum,a)=>sum+(a.retryCount??0),0)
  const totalElapsedMs=runTelemetry?runTelemetry.elapsedMs:currentAttempts.reduce((sum,a)=>sum+(a.elapsedMs??0),0)
  const elapsedSec=(totalElapsedMs/1000).toFixed(1)
  const statusTokens=runTelemetry
    ?runTelemetry.statuses
    :currentAttempts.map(a=>a.httpStatus??(a.status==='收到'?200:null))
  const formatHttpStatuses=(list:Array<number|null>)=>{
    const labels=[...new Set(list.map(s=>s===null?'超时/无响应':'HTTP '+s))]
    return labels.length?labels.join('/'):'未发起'
  }
  const statusSummary=formatHttpStatuses(statusTokens)
  const hasAnyAttempt=currentAttempts.length>0||runTelemetry!==null
  const anyRejected200=currentAttempts.some(a=>a.stage==='received_rejected'||(a.httpStatus===200&&!!a.discardReason))
  const anyTimeoutFallback=currentAttempts.some(a=>a.stage==='timeout_fallback'||(!a.stage&&a.status==='回退')||(a.httpStatus!==null&&a.httpStatus!==undefined&&a.httpStatus!==200&&a.httpStatus>=400))
  const anyTimeout=currentAttempts.some(a=>a.stage==='timeout_fallback'&&(a.httpStatus===null||a.httpStatus===504))
  const anyHttpFail=currentAttempts.some(a=>a.httpStatus!==null&&a.httpStatus!==undefined&&a.httpStatus>=400)
  const showInlineRetry=!pending&&hasAnyAttempt&&withFinding===0&&(anyTimeoutFallback||anyRejected200)&&retryable&&cloud
  const headStatus=(()=>{
    if(pending)return `请求中 · 已发 ${liveSentCount} 次`
    if(!hasAnyAttempt)return cloud?'尚未发送模型请求 · 点击「逐句核查」调用模型':'已关闭智能核查 · 仅本地规则'
    if(withFinding>0){
      return `已改写 ${withFinding}/${sentences.length} 句${totalElapsedMs>0?` · ${elapsedSec} 秒`:''}`
    }
    if(completed>0&&!anyTimeoutFallback&&!anyRejected200){
      return `已核对 ${completed}/${sentences.length} 句（符合证据）${totalElapsedMs>0?` · ${elapsedSec} 秒`:''}`
    }
    if(anyRejected200&&!anyTimeoutFallback){
      return '模型返回未通过校验，已保留规则'
    }
    return `模型未返回，已保留规则（${anyTimeout?'8 秒超时':anyHttpFail?'服务暂不可用':'请求未完成'}）`
  })()
  const toggleStatus=(()=>{
    if(!cloud)return '已关闭 · 仅本地规则'
    if(pending)return `请求中 · 已发 ${liveSentCount} 次`
    if(withFinding>0)return `已开启 · 已改写 ${withFinding}/${sentences.length} 句`
    if(completed>0&&!anyTimeoutFallback&&!anyRejected200)return `已开启 · 已核对 ${completed}/${sentences.length} 句`
    if(anyRejected200&&!anyTimeoutFallback)return '已开启 · 未通过校验，已保留规则'
    if(hasAnyAttempt)return '已开启 · 未返回，已保留规则'
    return '已开启 · 待核查'
  })()
  const stageLabel=(stage?:ReviewAttemptStage,status?:ReviewAttempt['status'])=>{
    if(stage==='sent_pending')return '已发送未返回'
    if(stage==='timeout_fallback')return '超时/失败回退'
    if(stage==='received_rejected')return '已返回未采用'
    if(stage==='received_adopted')return '已返回并展示'
    return status==='回退'?'仅规则':status==='未完成'?'补充中':(status??'')
  }
  return <section className="claim-review" data-pending={pending||undefined} aria-label="简报核查">
    <div className="claim-head">
      <h3>简报核查</h3>
      <strong>{headStatus}</strong>
      {showInlineRetry&&<button type="button" className="claim-inline-retry" onClick={()=>void run(true)} disabled={pending||dirty||revising}>重试</button>}
      <small>第 {state.version} 版 · 锁定 {state.cells.length} 格 · {cx.info.name} · {cx.info.event.start} 至 {cx.info.event.end}</small>
    </div>
    <div className="claim-grid">
      <section>
        <label>待审原文 {draft===demoDraft&&<small>· 模拟初稿，含待核实表述</small>}
          <textarea rows={3} maxLength={600} value={draft} readOnly={hasRuling} disabled={dirty||revising} placeholder="粘贴一段脱敏初稿"
            onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!pending&&!dirty&&!hasRuling&&!revising){e.preventDefault();void run()}}}
            onChange={e=>edit(e.target.value)}/>
        </label>
        {piiHint(draft)&&<small role="alert" className="claim-issue">{piiHint(draft)}</small>}
        {hasRuling?<><small>本版已有人工意见。要修改原文，请先归档这版并另起修订。</small>
          <button type="button" onClick={()=>void revise()} disabled={revisionLocked||pending||dirty||revising}>归档并另起审稿修订</button></>:
          <><small>每次最多 600 字。编辑原文后须重新核查。本地规则 0 Token 断网可用{cloudAvailable?'；联网智能核查超时自动静默保留本地规则。':'。'}</small>
          {cx.visible.length>0&&(()=>{
            const confirmedCount=cx.visible.filter(cell=>cell.confirm!==null).length
            const unknownCount=cx.visible.filter(cell=>cell.status==='unknown').length
            const isShigu=cx.info.runId===patrolRun
            const s1=isShigu?demoDraft:(confirmedCount?`${confirmedCount}格已经完全恢复。`:'本批林格已经完全恢复。')
            const s2=isShigu?'5格首次达线，4格缺测未定。R16C11 已完全恢复。缺数据的四格肯定越来越糟。':(unknownCount?`缺测的${unknownCount}格肯定持续退化。`:'缺数据的林格肯定越来越糟。')
            const s3=isShigu?'R16C10 的林地退化完全由本次干旱造成。':`${unknownCount}格首次达线，${confirmedCount}格缺测未定。`
            return <div className="claim-samples" role="group" aria-label="公开构造测试样句">
              <button type="button" disabled={pending||dirty||revising} onClick={()=>edit(s1)}>示例 1 · 夸大恢复</button>
              <button type="button" disabled={pending||dirty||revising} onClick={()=>edit(s2)}>示例 2 · 缺测臆断</button>
              <button type="button" disabled={pending||dirty||revising} onClick={()=>edit(s3)}>{isShigu?'示例 3 · 单因归因':'示例 3 · 数量写反'}</button>
            </div>
          })()}</>}
        <div className="claim-check-bar">
          <button type="button" className="claim-action" onClick={()=>void run()} disabled={pending||dirty||hasRuling||revising}>逐句核查</button>
          {cloudAvailable&&<label className="claim-smart-toggle" data-enabled={cloud||undefined}>
            <input type="checkbox" aria-label="智能核查（将脱敏句子和对应证据发送给智谱复核）" disabled={pending} checked={cloud} onChange={e=>setCloudPref(e.target.checked)}/>
            <span>智能核查</span>
            <small>{toggleStatus}</small>
          </label>}
        </div>
        {cloud&&retryable&&<button type="button" onClick={()=>void run(true)} disabled={pending||dirty||revising}>仅重试未完成且未裁决的句子</button>}
        <p role="status">{dirty?message+'，请先保存或放弃更改。':notice||meta.notice}</p>
        {((cloudAvailable&&cloud)||!!meta.calls||!!state.attempts?.length)&&<details className="claim-tech">
          <summary>核查技术明细（发送预览与调用记录）</summary>
          {hasAnyAttempt&&<p><small>已发送 {userClickCount||(hasAnyAttempt?1:0)} 次 · 实发请求 {totalRequestsLogged} 次{totalRetries?` · 重试 ${totalRetries} 次`:''} · {statusSummary}{runTelemetry?.cacheHit?' · 命中预热缓存':''}{totalElapsedMs>0?` · ${totalElapsedMs} ms`:''}</small></p>}
          {cloudAvailable&&cloud&&<div className="claim-send">
            <p>发送前预览（仅本次脱敏原句与对应证据）：</p>
            {([...new Set(previewRows.map(r=>r.sentence))]).map(s=>{
              const parts=previewRows.filter(r=>r.sentence===s)
              return <div key={s}><b>第 {s} 句</b><p>{draft.slice(parts[0].start,parts.at(-1)!.end)}</p>
                {sentenceEvidence(cx,parts).map(e=><p key={e.id}><small>{formatEvidenceLabel(e.id)}</small> {e.text}</p>)}</div>
            })}
          </div>}
          {!!meta.calls&&<small>{meta.model} · {meta.calls} 次 · {meta.elapsedMs} ms · {meta.tokens??'未知'} tokens</small>}
          {!!state.attempts?.length&&<div>{state.attempts.map((a,i)=>{
            const reqText=a.requestCount!==undefined?` · 实发 ${a.requestCount} 次${a.retryCount?`（重试 ${a.retryCount} 次）`:''}`:''
            const httpText=a.httpStatus!==undefined?` · ${a.httpStatus===null?'无响应/超时':'HTTP '+a.httpStatus}`:''
            const detailText=a.discardReason||a.error||(a.stage==='received_adopted'?'已展示/通过':'已收到')
            return <p key={i}>原文 V{a.draftVersion??state.version} · 第 {a.sentence} 句{reqText}{httpText} · {stageLabel(a.stage,a.status)} · {a.elapsedMs} ms · {a.model} · {detailText}</p>
          })}</div>}
        </details>}
        <div className="claim-parts">
          {rows.map((row,i)=><button type="button" key={row.start} data-verdict={row.verdict} disabled={dirty&&selected!==row} aria-pressed={selected===row} onClick={()=>{
            setIndex(i)
            if(window.innerWidth<960)requestAnimationFrame(()=>document.querySelector('[aria-label="审稿证据"]')?.scrollIntoView({block:'start'}))
          }}>
            <span className="claim-part-meta">第 {row.sentence} 句 · 规则 {row.verdict} · {row.decision}</span>
            <span className="claim-part-text">{row.text}</span>
          </button>)}
        </div>
      </section>
      {selected?<><EvidenceList key={state.version+'-'+selected.start} cx={cx} row={selected}/>
        <fieldset disabled={revising}><RulingForm key={state.version+'-'+selected.start+'-'+selected.decidedAt+'-'+revision+'-'+JSON.stringify(selected.understanding)}
          cx={cx} row={selected} parts={rows.filter(r=>r.sentence===selected.sentence)}
          sentence={draft.slice(rows.find(r=>r.sentence===selected.sentence)!.start,rows.filter(r=>r.sentence===selected.sentence).at(-1)!.end)}
          reviewer={state.reviewer} pending={pending} save={save} edit={()=>setDirty(true)}
          canAdjust={!hasRuling&&!pending&&!revising} onAdjust={patch=>adjustUnderstanding(index,patch)}
          discard={dirty?()=>{setDirty(false);reset(v=>v+1)}:undefined}/></fieldset></>
        :<section className="claim-facts">
          <h4>核查范围</h4>
          <p>在 {cx.info.totals.judged} 个事件可判林格中，本次复核 {cx.visible.length} 格。其中 {outcomeText(cx.visible)}。</p>
          <p>核查后，选择原文片段查看对应期次和改写建议。逐条填写裁决理由，存在补证项时只能交出待审稿。</p>
        </section>}
    </div>
    {!!rows.length&&<div className="claim-result">
      <strong>{canIssue(cx,state)?'逐句意见已齐，待负责人签发':'待审稿 · '+rows.filter(r=>r.decidedAt).length+'/'+rows.length+' 已审'}</strong>
      <p>{finalText||'接受建议或保存修订后，此处汇总拟用文本。驳回的片段保留在审稿记录中。'}</p>
      <button type="button" className="claim-action" disabled={pdfPending||!onExportPdf} onClick={onExportPdf}>{pdfPending?'正在生成 PDF…':'导出 PDF'}</button>
    </div>}
  </section>
}
