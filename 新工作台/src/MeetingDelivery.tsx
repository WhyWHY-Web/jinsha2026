import {useEffect,useState} from 'react'
import {Download,FileText} from 'lucide-react'
import type {Context} from './recovery-data.ts'
import {canIssue,initialClaims,reviewedText} from './claim-review.ts'
import {claimPromptVersion} from '../server/claim-analysis.ts'
import type {Filter} from '../server/recovery-types.ts'
import {ledgerReady} from './review-ledger.ts'
import {archives,canReplace,ready,startMeeting,verifyHandoff,type MeetingState} from './meeting-state.ts'

export default function Delivery({cx,state,update,locked,pending,resume,viewingFilter}:{
  cx:Context;state:MeetingState;update:(s:MeetingState,archive?:boolean)=>Promise<boolean>
  locked:boolean;pending:string;resume:()=>void
  viewingFilter?:Filter
}){
  const [feedback,note]=useState(''),[busy,wait]=useState(false)
  const [previewed,preview]=useState<{incoming:MeetingState;original:MeetingState}>()
  const incoming=previewed?.original===state?previewed.incoming:undefined
  useEffect(()=>{
    if(previewed&&previewed.original!==state){
      preview(undefined)
      note('本机记录已有更改，请重新选择文件并核对差异。')
    }
  },[previewed,state])
  const [history,list]=useState<MeetingState[]>([])
  const {claims,ledger,issued,signer,recipient}=state
  const legacy=claims.promptVersion!==claimPromptVersion
  async function save(zip:boolean,version=state){
    note('');wait(true)
    try{
      const {exportMeeting}=await import('./meeting-export')
      await exportMeeting(cx,version,zip,viewingFilter)
      note('已生成 V'+version.revision+(version.issued?' 签发版':' 待审稿')+' · '+cx.visible.length+' 格。请核对文件及脱敏情况。')
    }catch(e){note(e instanceof Error?e.message:'生成失败，请重试。')}
    finally{wait(false)}
  }
  async function load(file:File){
    preview(undefined);wait(true);note('')
    try{
      if(file.size>12_000_000)throw Error('文件过大，请选择包内的 meeting.json。')
      const {observations}=await import('./meeting-export')
      const imported=await verifyHandoff(cx,await file.text(),(await observations(cx)).digest)
      if(!canReplace(state,imported))throw Error('不能用同号或更早的交接文件覆盖已签发版，也不能回退版本。')
      preview({incoming:imported,original:state})
    }catch(e){note(e instanceof Error?e.message:'交接文件无法读取。')}
    finally{wait(false)}
  }
  const diff=incoming?.ledger.tasks.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(ledger.tasks[i]))
  return <section id="mt-delivery" className="mt-delivery rg-surface">
    <div className="mt-row"><h2>签发与交接</h2><strong>V{state.revision} · {issued?'已签发 '+issued.slice(0,10):'待审稿'}</strong></div>
    {pending&&<div role="status" className="mt-alert mt-row">
      <span>{pending}，处理完再导出、签发或导入。</span><button onClick={resume}>返回处理</button>
    </div>}
    <p>{reviewedText(claims)||'请逐句核对原文，保存人工意见后在这里查看修订稿。'}</p>
    <div className="mt-row">
      <label>负责人 <input disabled={!!issued} value={signer} maxLength={50} onChange={e=>update({...state,signer:e.target.value})}/></label>
      <label>接收人 <input disabled={!!issued} value={recipient} maxLength={50} onChange={e=>update({...state,recipient:e.target.value})}/></label>
      {!issued&&!legacy?<button disabled={busy||locked||!ready(cx,state)} onClick={()=>{
        if(window.confirm('确认已由第二人核查范围、措辞、证据及脱敏情况？签发后冻结本版。'))update({...state,issued:new Date().toISOString()})
      }}>确认签发</button>:<button disabled={locked||busy} onClick={()=>{
        if(!window.confirm('保留原版归档，新建一版并重新核对全部任务与原文？'))return
        const next=startMeeting(cx)
        update({...next,revision:state.revision+1,recipient,claims:{...initialClaims(cx),draft:(reviewedText(claims)||claims.draft).slice(0,600)},
          ledger:{...ledger,tasks:ledger.tasks.map(t=>({...t,stage:'草稿' as const,revision:0,decisions:[],updatedAt:'',history:undefined}))}},true)
      }}>另起修订版</button>}
    </div>
    {legacy&&<p>历史意见按旧规则验证并保留；另起修订版后才能按当前规则新签发。</p>}
    <small>{ledgerReady(ledger)?'任务已通过':'待完成任务和独立复核'} · {canIssue(cx,claims)?'人工逐句意见齐全':'尚有待审或需补证的原句'}。本机保存，签发记录不能替代本人签字。</small>
    <div className="mt-row">
      <button disabled={busy||!!pending} onClick={()=>void save(false)}><FileText/>一页简报 PDF</button>
      <button disabled={busy||!!pending} className="rg-primary" onClick={()=>void save(true)}><Download/>下载{issued?'签发版':'待审稿'}交接包</button>
      <label>导入 meeting.json <input type="file" accept=".json" disabled={busy||locked} onChange={e=>{
        const file=e.target.files?.[0];if(file)void load(file);e.target.value=''
      }}/></label>
    </div>
    <small>交接包含整批简报、台账、17 列空模板、判据、复算数据、审稿与试用表。请先保存任务，导入时选择解压后的 meeting.json。</small>
    <details><summary>独立试用与接手工具</summary>
      <p><a href={import.meta.env.BASE_URL+'trial/recompute.py'} download>下载石鼓九格复算脚本</a>。用 Python 3.9+ 运行 <code>python recompute.py 交接包.zip</code>，按包内的质控标记和基线重算主例九格。</p>
      <p>先用获准的原稿核实需求，再开展真实对照。工具含访谈和接手记录、6 人 18 轮排班、180 次逐句观察、30 句独立判据空表及 Python 复算。主比较为规则加 AI（C）对规则（B），另比纯人工（A）。没有取得的观察与账单留空。</p>
      <p>这是一套待执行工具，不代表已经开展试用。开发诊断集与演示句不能当作正式盲测；交接包中的空表也不构成应用证明。</p>
      <button disabled={busy} onClick={async()=>{
        wait(true);note('')
        try{await (await import('./meeting-trial.ts')).downloadTrialKit();note('已生成空白执行工具，请先读手册。')}
        catch(e){note(e instanceof Error?e.message:'试用工具生成失败。')}
        finally{wait(false)}
      }}>下载真实试用空白工具</button>
    </details>
    <details><summary>导出前核对共享范围与脱敏</summary>
      <p>交接始终包含整批 {cx.visible.length} 格，当前清单筛选 {JSON.stringify(viewingFilter??cx.view.filter)} 不会删减。包含复核人/负责人/接收人代号、理由、候选影像和模型请求记录；请逐项确认获准共享，不含真实个人身份、联系方式或敏感位置。</p>
      <p>负责人 {signer||'未填'}；接收人 {recipient||'未填'}；已审 {claims.rows.filter(r=>r.decidedAt).length}/{claims.rows.length} 片段；本版模型请求 {claims.attempts?.length??0} 次。</p>
      {ledger.tasks.filter(t=>t.note||t.owner).map(t=><p key={t.key}>{t.cellId} · {t.owner||'未领取'} · {t.note||'无整格说明'}</p>)}
    </details>
    <div className="mt-row">
      <button disabled={busy} onClick={async()=>{
        try{const old=await archives(cx.selection);list(old);note('已归档 '+old.length+' 份。')}
        catch{note('无法读取浏览器归档。')}
      }}>查看历史归档</button>
      {history.map((s,i)=><button key={i} disabled={busy} onClick={()=>void save(true,s)}>
        下载 V{s.revision} · {s.issued?s.issued.slice(0,10)+' 签发':'待审'} · {s.recipient||'未填接收人'}
      </button>)}
    </div>
    {(busy||feedback)&&<p role="status">{busy?'正在核对文件…':feedback}</p>}
    {incoming&&<div className="mt-import">
      <p>已核对运行号、资料版本及 {cx.visible.length} 格的逐期观测和缺口。导入 V{incoming.revision} {incoming.issued?'签发版':'待审稿'} 将替换本页版本。</p>
      <p>任务差异 {diff?.map(t=>t.cellId+' V'+ledger.tasks.find(r=>r.key===t.key)?.revision+' → V'+t.revision).join('、')||'无'} ·
        {JSON.stringify(incoming.claims)===JSON.stringify(claims)?'审稿相同':'审稿有变化'} · 接收人 {incoming.recipient||'未填'}</p>
      <button disabled={locked||busy} onClick={async()=>{
        const ok=await update(incoming,true)
        preview(undefined)
        note(ok?'已重建交接版本，原有浏览器存档保留。':'未能写入，当前版本未替换。')
      }}>归档本地版并导入</button>
      <button onClick={()=>preview(undefined)}>取消</button>
    </div>}
  </section>
}
