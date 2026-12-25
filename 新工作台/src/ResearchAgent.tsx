import { Component,useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent,type ReactNode } from 'react'
import { ArrowUp,ArrowUpRight,Check,ChevronRight,Clipboard,Download,FileText,History,LockKeyhole,MessageCirclePlus,RefreshCw,ScanSearch,Square,Trash2,WifiOff } from 'lucide-react'
import {plans,type Plan} from './rain-study.ts'
import {windowId,windowLabel} from '../server/study-window.ts'
import './agent.css'
import {ForestResult} from './AgentForest'
import {download,exportTurn,printableBrief,researchSummary,type Turn} from './agent-export'
import './agent-research.css'
import {gridKey,restoreText,useCacheStatus,useReadingPosition} from './agent-session'
import type { useEcology } from './ecology-state'
import type { AgentAction,AgentMapContext,AgentReply } from './ecology-types'
import {eventSetNames} from '../server/recovery-common.ts'
import { nextAgentStep,restoreAgentTask,type AgentTask } from './agent-task'
import {aiConfigured,answerFromEvidence} from './ai-client'

function MetricResults({reply}:{reply:AgentReply}) {
  if(!reply.results || reply.results.length<2)return null
  const fmt=(value:number|null)=>value===null?'缺测（无有效输入）':value.toFixed(4)
  const comparison=reply.results.some(row=>row.fromYear!==null)
  return <div className="research-table agent-metric-results" tabIndex={0} role="region" aria-label="研究指标表滚动区"><table aria-label="助手逐对象逐指标结果"><thead><tr><th>对象</th><th>指标 / 单位</th>{comparison && <th>对照期</th>}<th>{reply.results[0].toYear ?? '台账'} 年</th>{comparison && <th>本期−对照</th>}</tr></thead>
    <tbody>{reply.results.map(row=><tr key={row.stationId+'|'+row.metric}><th scope="row">{row.station}</th><td>{row.label}<small>{row.unit}</small></td>{comparison && <td>{row.fromYear} · {fmt(row.earlier)}</td>}<td>{fmt(row.current)}<small>有效 {row.count} 站</small></td>{comparison && <td>{fmt(row.delta)}</td>}</tr>)}</tbody></table></div>
}
const conversationKey=windowId+'-agent-conversation',taskKey=windowId+'-agent-task',draftKey=windowId+'-agent-draft'
const recoveryPrompts=['干旱后哪些林地恢复得更慢？','比较不同海拔、坡向和土壤背景下的恢复能力','为什么生态恢复力没有随降水变化？']
const suggestions=['2020 到 2025 年 NDVI 降幅前三站','比较石鼓和岗拖 2025 年的 NDVI 与降水','先定位石鼓，再比较2020年和2025年的NDVI，最后列出来源']
const starterQuestions:Record<string,string[]>={
  overview:[suggestions[0],'所选站点哪些需要复核？','NOAA 观测可以代替研究站年降水吗？'],
  ecology:['当前范围哪些站需要复核？',suggestions[1],'为什么绿度变好，EEI 反而下降？'],
  forecast:['未来七天的预报能当成实测吗？','气象预报的有效期有多久？','预报格点如何匹配站点？'],
  methods:['当前范围哪些站需要复核？','月表怎么核对年降水？','换用台账会影响 EEI 吗？'],
  results:['证据包里有哪些文件？','怎样让同事按原条件复算？','运行哈希不同怎么办？']
}
const secretPattern=/[a-z\d]{24,}\.[\w-]{8,}|(?:sk-|bearer\s+)[a-z\d_-]{14,}|(?:api[_ -]?key|密码|密钥)\s*[:=：]\s*\S{7,}/iu
function localHistory(turn:Turn){
  const {results,facts,action}=turn.reply
  return {prompt:turn.prompt,answer:turn.reply.answer,action,forest:turn.reply.forest?.context,
    metrics:[...new Set(results?.map(row=>row.metric)??(facts?[facts.metric]:[]))],
    stationIds:turn.reply.stationIds??[...new Set(results?.map(row=>row.stationId)??[])]}
}
const layerNames:Record<string,string>={online:'在线增强',relief:'卫星影像',rivers:'河网',border:'子流域边界',model:'流域三维模型',flat:'二维地图'}
const actionNames:Record<AgentAction['type'],string>={showGrid:'定位此格',showStation:'在地图定位',showAssessment:'回到本次评估条件',showData:'打开对应工作区',draftAmendment:'预览修正草稿',openCorrection:'打开区域修正',refreshData:'执行后台资料检查',navigate:'切换工作区',setMapView:'应用地图显示',sendToReview:'送到简报核查',switchScope:'切到石鼓南侧林格证据'}
function read(key:string,fallback:unknown=null) {try{return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback}catch{return fallback}}
function save(key:string,value:unknown) {try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value))}catch{}}
async function query(input:Record<string,unknown>,signal:AbortSignal):Promise<AgentReply> {
  const response=await fetch('/api/ecology/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal})
  const result=await response.json().catch(()=>{throw new Error('研究服务未返回有效资料，请检查连接后重试。')})
  if(!response.ok)throw new Error(result.error ?? '研究工具暂不可用')
  return result
}
function TaskSteps({task}:{task:AgentTask}) {
  return <details className="agent-task" open={task.steps.some(step=>step.state!=='done')?true:undefined}><summary>研究任务 · {task.steps.filter(step=>step.state==='done').length}/{task.steps.length} 步</summary><ol>{task.steps.map(step=><li key={step.id} data-state={step.state}>
    {({queued:'待执行',running:'执行中',done:'已完成',failed:'需重试'})[step.state]} · {step.label}{step.error && <p role="alert">{step.error}</p>}
    {step.reply && <details><summary>查看本步结果</summary><p className="agent-response">{step.reply.answer}</p></details>}
  </li>)}</ol><small>任务 {task.id.slice(0,8)} · 已完成步骤会保留</small></details>
}
class AgentErrorBoundary extends Component<{resetKey:string|number;onReset?:()=>void;children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidUpdate(prev:{resetKey:string|number}){if(this.state.failed&&prev.resetKey!==this.props.resetKey)this.setState({failed:false})}
  render(){
    if(!this.state.failed)return this.props.children
    return <div className="agent-message" role="alert">证据助手面板遇到异常，已本地隔离保护，不影响左侧地图与审稿数据。
      <button type="button" onClick={()=>{this.setState({failed:false});this.props.onReset?.()}}>恢复本地显示</button></div>
  }
}

function Evidence({reply,runId,selectionMismatch}:{reply:AgentReply;runId?:string;selectionMismatch?:boolean}) {
  const list=Array.isArray(reply?.evidence)?reply.evidence:[]
  if(!list.length && !runId)return null
  return <details className="eco-details" onToggle={event=>{
    const details=event.currentTarget,log=details.closest('.agent-thread')
    if(!details.open || !log || details.getBoundingClientRect().bottom<=log.getBoundingClientRect().bottom)return
    log.scrollTop+=details.getBoundingClientRect().top-log.getBoundingClientRect().top-8
  }}><summary>依据 / 溯源{list.length?' · '+list.length+' 条':''}</summary><ul className="eco-evidence">{list.map((item,index)=>{
    const href=item.url?.startsWith('?scene=') || item.url?.startsWith('?board=') || item.url?.startsWith('https://') || item.url?.startsWith('/api/') && document.documentElement.dataset.jinshaMode!=='public'?item.url:undefined
    return <li key={index}>{href?<a href={href} target="_blank" rel="noreferrer">{item.label}</a>:<b>{item.label}</b>}<span>{item.detail}</span></li>
  })}{runId&&<li><b>林格证据溯源</b><span>试验运行编号 {runId}{selectionMismatch?' · 历史条件':''}</span></li>}</ul></details>
}

function ExportAnswer({turn}:{turn:Turn}){
  const [status,setStatus]=useState('')
  const timer=useRef<number|undefined>(undefined)
  useEffect(()=>()=>clearTimeout(timer.current),[])
  async function copy(){
    let copied=false
    try{
      if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(turn.reply.answer);copied=true}
    }catch{}
    if(!copied){
      try{
        const box=document.createElement('textarea')
        box.value=turn.reply.answer
        box.style.cssText='position:fixed;left:-9999px;opacity:0'
        document.body.append(box);box.select()
        copied=document.execCommand('copy')
        box.remove()
      }catch{}
    }
    setStatus(copied?'已复制':'请长按选中文字复制')
    clearTimeout(timer.current)
    timer.current=window.setTimeout(()=>setStatus(''),3000)
  }
  const forest=turn.reply.forest
  return <div className="agent-task-actions agent-exports">
    <button type="button" onClick={copy}>{status==='已复制'?<Check size={15}/>:<Clipboard size={15}/>}<span aria-live="polite">{status||'复制回答'}</span></button>
    {forest&&!turn.historical&&<button type="button" onClick={()=>download('林格核查-'+(forest.traces[0]?.id??'会审')+'-'+forest.runId.slice(0,8)+'.html',printableBrief(turn),'text/html;charset=utf-8')}><FileText size={15}/>下载简要说明</button>}
    <button type="button" title="下载可复核的 JSON 记录" onClick={()=>download('研究记录-'+(turn.task?.id??forest?.runId??'问答').slice(0,8)+'.json',JSON.stringify(exportTurn(turn),null,2),'application/json')}><Download size={15}/>保存研究记录</button>
    <button type="button" onClick={()=>download('研究摘要.txt',researchSummary(turn),'text/plain;charset=utf-8')}>下载摘要</button>
  </div>
}

function Prompts({questions,ask,disabled}:{questions:string[];ask:(text:string)=>void;disabled:boolean}){
  return <div className="eco-suggestions next-prompts">
    {questions.map(question=><button type="button" key={question} disabled={disabled} onClick={()=>ask(question)}>
      {question}<ArrowUpRight aria-hidden="true" size={15}/>
    </button>)}
  </div>
}

function answerError(reason:unknown){
  return reason instanceof TypeError?'当前资料连接中断。请检查本机服务，或联网载入本次研究所需的快照。':
    reason instanceof Error?reason.message:'暂时无法读取研究结果，请重试。'
}

export function ResearchAgent({ecology,onAction,canAmend,view}:{ecology:ReturnType<typeof useEcology>;onAction:(action:AgentAction)=>void;canAmend:boolean;view?:AgentMapContext}) {
  const [prompt,setPrompt]=useState(()=>{const draft=read(draftKey);return typeof draft==='string'&&!secretPattern.test(draft)?draft:''})
  const [cloud,setCloud]=useState(aiConfigured)
  const [pendingRerun,setPendingRerun]=useState<string|null>(null)
  const [focused,setFocused]=useState(false)
  const [online,setOnline]=useState(navigator.onLine)
  const publicMode=document.documentElement.dataset.jinshaMode==='public'
  const [showStart,start]=useState(false)
  const [requestText,setRequestText]=useState('')
  const [retry,reload]=useState(0)
  const [preview,previewResult]=useState<{key:string;reply?:AgentReply;message?:string}>()
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine)
    window.addEventListener('online',update)
    window.addEventListener('offline',update)
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}
  },[])
  const composer=useRef<HTMLTextAreaElement>(null),thread=useRef<HTMLDivElement>(null),promptId=useId()
  const [pending,setPending]=useState(false),[error,setError]=useState('')
  const [interactions,setInteractions]=useState<Turn[]>(()=>{
    const rows=read(conversationKey)
    return restoreText(rows,secretPattern).filter(row=>row&&row.reply&&typeof row.reply.answer==='string')
  })
  const [task,setTask]=useState<AgentTask|null>(()=>restoreAgentTask(read(taskKey)))
  const interactionsNow=useRef(interactions);interactionsNow.current=interactions
  const taskNow=useRef(task),controller=useRef<AbortController|null>(null)
  const [locked,setLocked]=useState<Record<string,unknown>|null>(null)
  const [applied,setApplied]=useState<string[]>([])
  const actionNow=useRef(onAction);actionNow.current=onAction
  useEffect(()=>save(conversationKey,interactions),[interactions])
  useEffect(()=>save(draftKey,secretPattern.test(prompt)?null:prompt),[prompt])
  useEffect(()=>()=>controller.current?.abort(),[])
  function capture() {
    return {study:view?.study,monitorBlock:view?.monitorBlock,stationId:ecology.selectedStationId ?? undefined,scope:ecology.activeScope,year:ecology.year?Number(ecology.year):undefined,
      ledger:!ecology.year,scenario:ecology.scenario,compareYear:ecology.compareYear?Number(ecology.compareYear):undefined,
      bbox:['bbox','stations'].includes(ecology.activeScope)?ecology.bbox:undefined,stationIds:ecology.activeScope==='stations'?ecology.stationIds:undefined,
      region:ecology.activeScope==='stations'?ecology.region:undefined,view,dataVersion:ecology.report?.run.sha256,scenarioName:ecology.options?.scenarios.find(row=>row.id===ecology.scenario)?.name ?? '等待条件',
      scopeName:ecology.report?.scope.id===ecology.activeScope?ecology.report.scope.name:ecology.activeScope}
  }
  function checkpoint(next:AgentTask|null) {taskNow.current=next;setTask(next);save(taskKey,next)}
  function append(turn:Turn) {const rows=[...interactionsNow.current.slice(-9),turn];interactionsNow.current=rows;save(conversationKey,rows);setInteractions(rows)}
  async function execute(initial:AgentTask,active:AbortController) {
    let current=initial
    checkpoint(current)
    try {
      for(let at=nextAgentStep(current);at>=0;at=nextAgentStep(current)) {
        active.signal.throwIfAborted()
        current={...current,steps:current.steps.map((step,index)=>index===at?{...step,state:'running',error:undefined}:step)};checkpoint(current)
        const expected=current.steps.find(step=>step.id==='compare' && step.state==='done')?.reply?.facts?.sha256
        const reply=await query({...current.input,prompt:current.prompt,phase:'step',stepId:current.steps[at].id,expectedRun:expected},active.signal)
        active.signal.throwIfAborted()
        if(reply.action && ['showStation','showAssessment'].includes(reply.action.type))actionNow.current(reply.action)
        current={...current,steps:current.steps.map((step,index)=>index===at?{...step,state:'done',reply}:step)};checkpoint(current)
      }
      const reply=current.steps.at(-1)!.reply!,action=current.steps.find(step=>step.id==='compare')?.reply?.action
      const answer=await answerFromEvidence(current.prompt,reply,cloud,active.signal)
      active.signal.throwIfAborted()
      append({prompt:current.prompt,reply:{...answer,action},input:current.input,task:current});checkpoint(null)
    } catch(problem) {
      const stopped=active.signal.aborted,message=problem instanceof Error?problem.message:String(problem)
      current={...current,steps:current.steps.map(step=>step.state==='running'?{...step,state:stopped?'queued':'failed',error:stopped?undefined:message}:step)}
      checkpoint(current);if(!stopped)setError(message)
    }
  }
  function ask(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    void send(prompt.trim(),true)
  }
  async function send(question:string,typed=false,overrideInput?:Record<string,unknown>) {
    if(!question || pending || controller.current || taskNow.current)return
    if(secretPattern.test(question)){setPrompt('');setError('疑似密钥或密码，已清空，未发送。请用本机配置脚本设置密钥。');return}
    const active=new AbortController();controller.current=active;setPending(true);setError('');setRequestText(question);start(false)
    const input={...(overrideInput ?? locked ?? capture()),history:showStart?[]:interactions.filter(turn=>!turn.historical&&(!recovery||gridKey((turn.input?.study as AgentMapContext['study'])?.recovery)===recoveryKey)).slice(-4).map(localHistory)}
    try {
      const local=await query({...input,prompt:question,phase:'plan',useCloud:false},active.signal)
      active.signal.throwIfAborted()
      const reply=local.plan?.length?local:await answerFromEvidence(question,local,cloud,active.signal)
      active.signal.throwIfAborted()
      if(active!==controller.current||latestKey.current!==recoveryKey)return
      if(typed)setPrompt(value=>value===prompt?'':value)
      if(reply.plan?.length)await execute({id:crypto.randomUUID(),prompt:question,input,createdAt:new Date().toISOString(),steps:reply.plan.map(step=>({...step,state:'queued'}))},active)
      else append({prompt:question,reply,input})
    } catch(problem) {if(!active.signal.aborted)setError(answerError(problem));else if(!typed&&controller.current===active)setPrompt(v=>v||question)}
    finally {if(controller.current===active){controller.current=null;setPending(false)}}
  }
  async function resume() {
    const current=taskNow.current
    if(!current || pending)return
    const active=new AbortController();controller.current=active;setPending(true);setError('')
    try{await execute(current,active)}finally{controller.current=null;setPending(false)}
  }
  const context=locked ?? capture()
  const capturedView=context.view as AgentMapContext|undefined
  const trial=capturedView?.study
  const recovery=trial?.recovery
  const describe=recovery?.eventSet?'跨区回升 · '+eventSetNames[recovery.eventSet]:trial?(recovery?'森林恢复 · '+(recovery.cell??'当前筛选')+' · '+(recovery.runId?.slice(0,8)??'等待读取'):
    plans[trial.plan as Plan]+' · '+trial.year+' 年 · '+trial.budget+' 个名额'):''
  const periodScope=capturedView?.period?.scope
  const prompts=periodScope?[windowLabel+' 年全站生态环境有哪些变化？','本站全期生态环境有哪些变化？','所在分区全期生态环境如何变化？']:
    recovery?.eventSet?['当前组合中有多少格次确认回升？','哪些偏干时段有随访缺测？','可以按样区排列恢复速度吗？']:
    recovery?recoveryPrompts:trial?['按当前选站规则，我的外业名单是什么？',...suggestions.slice(0,2)]:starterQuestions[view?.scene??'']??suggestions
  const recoveryKey=gridKey(recovery)
  const latestKey=useRef(recoveryKey)
  const cache=useCacheStatus(publicMode&&view?.active!==false)
  useLayoutEffect(()=>{
    if(latestKey.current===recoveryKey)return
    latestKey.current=recoveryKey
    if(!taskNow.current){
      controller.current?.abort()
      controller.current=null
      setPending(false);setError('');setRequestText('')
    }
  },[recoveryKey])
  const previewKey=JSON.stringify([recoveryKey,retry,online])
  const previewScope=JSON.stringify([gridKey(recovery&&{...recovery,frame:undefined}),retry,online])
  const cursorPreview=useRef('')
  const previousQuery=interactions.at(-1)?.input?.study as AgentMapContext['study']
  const previous=previousQuery?.recovery
  const changed=!!interactions.length&&(interactions.at(-1)?.historical||gridKey(previous)!==recoveryKey)
  const [seenKey,markSeen]=useState('')
  useEffect(()=>{
    if(!pendingRerun||pending||!recovery?.runId||!recovery?.selection||!recovery?.version)return
    const nextPrompt=pendingRerun
    setPendingRerun(null)
    markSeen(recoveryKey)
    void send(nextPrompt,false)
  },[pendingRerun,pending,recovery?.runId,recovery?.selection,recovery?.version,recoveryKey])
  const welcome=!pending&&!task&&!error&&(!interactions.length||showStart||changed&&seenKey!==recoveryKey)
  const {behind,jump}=useReadingPosition(thread,interactions,!!task||!!error||pending,welcome)
  const grid=!!recovery?.runId&&!!recovery.cell&&!recovery.eventSet
  const autoQuestion=recovery?.compareCells?.length===1&&recovery.compareCells[0]!==recovery.cell?'比较这两格':'当前林格怎么判的？'
  const visiblePreview=welcome&&grid
  useEffect(()=>{
    if(cursorPreview.current!==previewKey)cursorPreview.current=''
    if(!visiblePreview||view?.active===false){cursorPreview.current='';return}
    const active=new AbortController()
    query({study:{recovery},prompt:autoQuestion},active.signal).then(reply=>{
      if(!active.signal.aborted)previewResult({key:previewKey,reply})
    }).catch(e=>{if(!active.signal.aborted)previewResult({key:previewKey,message:answerError(e)})})
    return ()=>active.abort()
  },[visiblePreview,view?.active,previewKey,autoQuestion])
  useLayoutEffect(()=>{
    if(welcome&&thread.current&&cursorPreview.current!==previewKey)thread.current.scrollTop=0
  },[welcome,previewKey])
  // Keep the plot mounted while updating its own cursor. Hide the previous
  // explanation and all actions until the answer for this exact frame arrives.
  const moving=visiblePreview&&cursorPreview.current===previewKey&&preview?.key!==previewKey
  const initial=preview?.key===previewKey||moving?preview:undefined
  function clearHistory(){
    if(!window.confirm('清除本浏览器的研究对话和草稿？已归档的成果会保留。'))return
    interactionsNow.current=[];setInteractions([]);setApplied([]);setPrompt('');setError('')
    save(conversationKey,null);save(draftKey,null);start(false);markSeen('')
    composer.current?.focus()
  }
  const disabled=pending||!!task
  const mode=!online?'离线查询':publicMode?'公开快照':'本机服务'
  const showHistory=()=>{start(false);markSeen(recoveryKey);setError('')}
  const activeGrid=view?.study?.recovery
  const lastReply=welcome?initial?.reply:interactions.at(-1)?.reply
  const report=welcome||!changed?lastReply?.forest:undefined
  useEffect(()=>{
    if(publicMode&&lastReply)navigator.serviceWorker?.controller?.postMessage('jinsha-status')
  },[publicMode,lastReply])
  const target=[recovery?.cell,...(recovery?.compareCells??[])].filter(Boolean).join(' / ')
  const currentTitle=recovery&&!recovery.eventSet?(locked?'正按锁定条件回答 · ':'')+(target||'当前筛选')+
    (report&&report.context.selection===recovery.selection?' · '+report.site:''):
    describe||(context.monitorBlock?(context.monitorBlock==='noaa'?'NOAA 独立站网':'未匹配研究站'):
      [context.scopeName==='basin'?'全流域':String(context.scopeName),[context.compareYear,context.year??'台账基准'].filter(Boolean).join(' → ')].join(' · '))
  const sendQuick=(text:string)=>void send(text)
  function renderTurn(turn:Turn,index:number,automatic=false) {
    const {reply}=turn
    const historical=turn.historical||!automatic&&!!reply.forest&&gridKey((turn.input?.study as AgentMapContext['study'])?.recovery)!==recoveryKey
    const action=reply.action,key=index+'-'+turn.prompt
    const canRun=action&&(canAmend||!['draftAmendment','openCorrection','refreshData'].includes(action.type))
    const latest=automatic||index===interactions.length-1
    const list=Array.isArray(reply?.evidence)?reply.evidence:[]
    const forest=!historical&&reply.forest&&Array.isArray(reply.forest.traces)?reply.forest:undefined
    const Report=reply.answerModel?'details':'div'
    const changed=historical
    const questions=Array.isArray(reply?.suggestions)?reply.suggestions.filter(text=>text!==turn.prompt):undefined
    return <AgentErrorBoundary key={automatic?previewScope:key} resetKey={(automatic?previewScope:key)+':'+(reply.answerModel??reply.aiNotice??reply.mode)} onReset={()=>{if(!automatic){setCloud(false);setError('')}}}>
      <article className={'agent-turn'+(automatic?' agent-preview':'')} data-switching={automatic&&moving||undefined}>
      {!automatic&&<p className="eco-question">{turn.prompt}</p>}
      {!historical&&turn.task&&<TaskSteps task={turn.task}/>}
      {!automatic&&<div className="agent-response-label" data-ai={reply.answerModel||undefined}><ScanSearch size={16} aria-hidden="true"/>
        {historical?'历史回答':reply.answerModel?'AI 生成 · '+reply.answerModel:
          (reply.mode==='ollama'?'本机语言模型 · 项目资料':forest?'林格核查':'离线证据核查')}
        {changed&&!historical&&<small>提问时的条件</small>}
      </div>}
      {historical&&<p className="eco-note">历史回答 · 条件已解锁，依据已清除（历史条件）</p>}
      {(!forest||reply.answerModel)&&<p className="agent-response">{reply.answer??''}</p>}
      {reply.answerModel&&<small>服务返回用量：{reply.answerTokens??'未知'} tokens · 实付费用待对账</small>}
      {forest&&<Report className={reply.answerModel?'eco-details':'agent-response'} role="group" aria-label="林格核查结果">
        {reply.answerModel&&<summary>核对本地林格报告与逐期读数</summary>}
        <ForestResult report={forest} view={locked||!latest?undefined:activeGrid} onAction={action=>{
          if(action.grid?.preview&&automatic&&action.grid.cell===recovery?.cell){
            cursorPreview.current=JSON.stringify([gridKey({...recovery,frame:action.grid.frame}),retry,online])
          }
          if(action.grid?.preview&&!automatic&&action.grid.cell===recovery?.cell){
            const study=turn.input?.study as AgentMapContext['study']
            const rows=[...interactions.slice(0,-1),{...turn,input:{...turn.input,study:{...study,recovery:{...recovery,frame:action.grid.frame}}}}]
            interactionsNow.current=rows;setInteractions(rows)
          }
          onAction(action)
        }}/>
      </Report>}
      {!historical&&!(automatic&&moving)&&<>
        <MetricResults reply={reply}/>
        {!!reply.checks?.length&&<details className="eco-details agent-checks"><summary>逐站复核说明 · {reply.checks.length} 站</summary>
          {reply.checks.map(item=><div key={item.name}><b>{item.name}</b><ul>{item.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></div>)}
        </details>}
        {reply.notice&&<p className="agent-notice">{reply.notice}</p>}
        {latest&&reply.notice&&forest&&<button type="button" onClick={()=>automatic?reload(n=>n+1):sendQuick(turn.prompt)} disabled={disabled}>重新核对原始资料</button>}
        {reply.suggestion&&<p className="agent-suggestion">模型建议 · {reply.suggestion}</p>}
        {latest&&!!questions?.length&&!changed&&<Prompts questions={questions.slice(0,4)} ask={sendQuick} disabled={disabled}/>}
        {(list.length>0||(!forest&&reply.study?.runId))&&<Evidence reply={reply} runId={!forest?reply.study?.runId:undefined} selectionMismatch={!forest&&reply.study?.selection!==recovery?.selection}/>}
      </>}
      {!historical&&canRun&&<button className="eco-primary agent-command" type="button" disabled={pending||applied.includes(key)} onClick={()=>{
        if(action.type==='switchScope'&&action.switchTarget?.rerunPrompt){
          setLocked(null)
          setApplied(rows=>[...rows,key])
          setPendingRerun(action.switchTarget.rerunPrompt)
          onAction(action)
          return
        }
        onAction(action);setApplied(rows=>[...rows,key])
        if(action.type==='draftAmendment'||action.type==='openCorrection')requestAnimationFrame(()=>{
          thread.current?.closest('.agent-card')?.nextElementSibling?.scrollIntoView({block:'start'})
        })
      }}>{applied.includes(key)?'已交给工作区':actionNames[action.type]}</button>}
      {!historical&&latest&&!(automatic&&moving)&&<ExportAnswer turn={turn}/>}
      </article>
    </AgentErrorBoundary>
  }
  return <section className="hud eco-card agent-card"><div className="eco-content">
    <div className="agent-conditions">
      <details className="eco-details"><summary>{currentTitle}</summary>
        {report&&<p className="agent-condition-detail">{report.index} · {report.scope} · 数据 {report.context.version} · {report.algorithm}</p>}
        {publicMode&&<div className="agent-condition-detail">石鼓南侧默认会审 · {cache?.count??0} 格原始资料 · 缓存 {cache?.version??'未准备'}
          {cache?.time&&' · '+new Date(cache.time).toLocaleString()}
          {cache?.error&&<p>{cache.error}</p>}
          {!!cache?.missing?.length&&<p>缺少 {cache.missing.length} 项 · {cache.missing.slice(0,12).join('、')}</p>}
          <button type="button" onClick={()=>navigator.serviceWorker?.controller?.postMessage('jinsha-warm')}>重新准备离线资料</button>
        </div>}
        <p>{locked?'已锁定条件':'跟随工作区'} · {mode}</p>
        {trial?<p>{recovery?.eventSet?'按样区和偏干起止月合并 · P20 连续两月 · NDVI 主试验':recovery?
          '运行 '+(recovery.runId??'等待读取')+' · '+(recovery.where||'全部纳入格'):
          String(context.scopeName)+' · '+trial.base+' → '+trial.year+' · 降幅 '+trial.drop+' · '+(trial.source==='ledger'?'气候台账':'年度档案')+' · 修订 '+(trial.revision??'待读取')}</p>:
          <p>情景 {String(context.scenarioName)} · 数据版本 {String(context.dataVersion??'等待资料').slice(0,12)}</p>}
        {capturedView&&!trial&&<p>{capturedView.camera?'经度 '+capturedView.camera.lon.toFixed(5)+'°，纬度 '+capturedView.camera.lat.toFixed(5)+'°，缩放 '+capturedView.camera.zoom.toFixed(1)+' 级':'等待地图就绪'} · {Object.entries(capturedView.layers).filter(([,enabled])=>enabled).map(([name])=>layerNames[name]??name).join('、')}</p>}
      </details>
      <label className="agent-context-lock" title="锁定后提问沿用当前林格、期次或站点范围">
        <input type="checkbox" aria-label="锁定提问条件" disabled={disabled} checked={!!locked} onChange={event=>{
          if(!event.target.checked){
            setApplied([])
            markSeen(gridKey(view?.study?.recovery))
            const rows=interactions.map(turn=>turn.reply.study?{...turn,historical:true,reply:{mode:turn.reply.mode,answer:turn.reply.answer,evidence:[]}}:turn)
            interactionsNow.current=rows;setInteractions(rows)
          }
          setLocked(event.target.checked?capture():null)
        }}/>{locked&&<LockKeyhole size={13}/>}{locked?'已锁定':'锁定条件'}
      </label>
      {!!interactions.length&&<button aria-label={welcome?'最近问答':'新话题'} className="agent-history" type="button" disabled={disabled} onClick={()=>{
        if(welcome)showHistory()
        else {start(true);setError('');composer.current?.focus()}
      }}>{welcome?<><History size={15}/>最近问答</>:<><MessageCirclePlus size={15}/>{grid?'当前林格':'新话题'}</>}</button>}
    </div>
    <div ref={thread} className="agent-thread" role="region" aria-label="研究对话" tabIndex={0}>
      {welcome&&(!visiblePreview?<div className="agent-welcome">
        <h3>{trial||periodScope?'核对当前研究依据':'想核对什么？'}</h3>
        <p>{recovery?.eventSet?'核对当前的样区和偏干时段组合，查看确认回升、缺测和再旱。':
          recovery?'请先在地图选择林格，或直接提问当前筛选范围。':'指定站点、年份或指标。我会核对项目资料，列出可用样本、计算方法和缺口。'}</p>
        <Prompts questions={prompts} ask={sendQuick} disabled={disabled}/>
      </div>:initial?.reply?<div className="agent-conversation">{renderTurn({prompt:autoQuestion,reply:initial.reply},-1,true)}</div>:
        initial?.message?<div className="agent-message" role="alert">{initial.message}<button type="button" onClick={()=>reload(n=>n+1)}><RefreshCw size={15}/>重试</button></div>:
        <p role="status" className="agent-progress"><ScanSearch size={18}/>正在核对 {recovery?.cell} 的逐期观测…</p>)}
      {!welcome&&<div className="agent-conversation">{interactions.map((turn,index)=>renderTurn(turn,index))}</div>}
      {task&&<><p className="eco-question">{task.prompt}</p><TaskSteps task={task}/><div className="agent-task-actions">{!pending&&<>
        <button type="button" className="eco-primary" onClick={()=>void resume()}>继续未完成步骤</button>
        <button type="button" className="eco-text-button" onClick={()=>{checkpoint(null);setError('')}}>结束此任务</button></>}</div></>}
      {pending&&<p className="agent-progress" role="status"><ScanSearch size={18}/>{task?'正在执行研究工具，地图仍可操作…':cloud?'正在解析问题并核查本地资料…':'正在核对项目资料…'}</p>}
      {error&&<div className="agent-message" role="alert">{error}
        {!task&&requestText&&<button type="button" onClick={()=>sendQuick(requestText)}>重试</button>}
        {!task&&requestText&&<button type="button" onClick={()=>{setPrompt(requestText);setError('');composer.current?.focus()}}>重新编辑</button>}
      </div>}
    </div>
    <form className="eco-form agent-composer" onSubmit={ask}>
      <div className="agent-scope-bar">
        <span>当前范围：<strong>{recovery&&!recovery.eventSet?'石鼓南侧林格证据（9 格可逐期核对）':'全流域汇总'}</strong></span>
        <button type="button" disabled={disabled} onClick={()=>{
          setLocked(null)
          onAction({type:'switchScope',switchTarget:recovery&&!recovery.eventSet?{target:'basin'}:{target:'forest',runId:'14bd85748b407ac0b91c13b462f01f43'}})
        }}>{recovery&&!recovery.eventSet?'切到全流域汇总':'切到石鼓南侧林格'}</button>
      </div>
      {(grid||behind)&&<div className="agent-actions">
        {grid&&<>
          <button type="button" disabled={disabled} onClick={()=>sendQuick(recovery.compareCells?.length?'比较这两格':report?.contrast?'比较 '+recovery.cell+' 和 '+report.contrast:'比较这两格')}>对比</button>
          <button type="button" disabled={disabled} onClick={()=>sendQuick('哪些格最值得先补？')}>补证</button>
          <button type="button" disabled={disabled} onClick={()=>sendQuick('这批林格回升线试算')}>试算</button>
          <button type="button" disabled={disabled} onClick={()=>sendQuick('给我一段简要汇报摘要')}>汇报摘要</button>
        </>}
        {behind&&<button type="button" onClick={jump}>回到最新</button>}
      </div>}
      <div className="agent-composer-box">
        <label className="agent-sr" htmlFor={promptId}>问题或操作命令</label>
        <textarea id={promptId} ref={composer} value={prompt} onChange={event=>setPrompt(event.target.value)}
          onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
          onKeyDown={event=>{
            if(event.key!=='Enter'||event.shiftKey||event.nativeEvent.isComposing||event.keyCode===229||window.matchMedia('(pointer: coarse)').matches)return
            event.preventDefault()
            if(!disabled&&prompt.trim())event.currentTarget.form?.requestSubmit()
          }} maxLength={700} rows={2} placeholder={grid?'问 '+recovery?.cell+'，例如「哪两期决定了结论？」':'输入问题，例如「石鼓 2025 年 7 月下了多少雨？」'} required/>
        {pending?<button type="button" className="eco-primary agent-send" onClick={()=>controller.current?.abort()} aria-label="停止后续步骤" title="停止后续步骤"><Square size={18}/></button>:
          <button className="eco-primary agent-send" type="submit" disabled={!!task||!prompt.trim()} aria-label="发送" title="发送"><ArrowUp size={22} strokeWidth={2.4}/></button>}
      </div>
      <div className="agent-composer-footer">
        <small className="agent-origin" data-cache-ready={cache?.ready&&cache.runId===recovery?.runId?'true':undefined}>{!online&&<WifiOff size={14}/>}{mode}</small>
        {aiConfigured&&<label className="agent-context-lock"><input type="checkbox" disabled={disabled} checked={cloud} onChange={e=>setCloud(e.target.checked)}/>智能润色</label>}
        {interactions.length?<button className="agent-clear" type="button" onClick={clearHistory} disabled={disabled}><Trash2 size={13}/>清空对话</button>:
          <small className="agent-memory">保留最近 10 轮</small>}
        {focused && prompt.length > 500 && <small className="agent-limit-hint">还可输入 {700 - prompt.length} 字</small>}
      </div>
      {cloud&&<small className="agent-privacy">仅发送本次问题与对应证据，超时自动静默使用本地核查。</small>}
    </form>
  </div></section>
}
