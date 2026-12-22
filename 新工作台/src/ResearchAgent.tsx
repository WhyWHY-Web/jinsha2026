import { useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent } from 'react'
import { Download,Send,Square } from 'lucide-react'
import {plans,type Plan} from './rain-study.ts'
import {windowId,windowLabel} from '../server/study-window.ts'
import { AgentAvatar } from './AgentAvatar'
import './agent.css'
import type { useEcology } from './ecology-state'
import type { AgentAction,AgentMapContext,AgentReply } from './ecology-types'
import {eventSetNames} from '../server/recovery-common.ts'
import { nextAgentStep,restoreAgentTask,type AgentTask } from './agent-task'

type Turn={historical?:boolean;prompt:string;reply:AgentReply;input?:Record<string,unknown>;task?:AgentTask}
function MetricResults({reply}:{reply:AgentReply}) {
  if(!reply.results || reply.results.length<2)return null
  const fmt=(value:number|null)=>value===null?'缺测（无有效输入）':value.toFixed(4)
  const comparison=reply.results.some(row=>row.fromYear!==null)
  return <div className="research-table agent-metric-results" tabIndex={0} role="region" aria-label="研究指标表滚动区"><table aria-label="助手逐对象逐指标结果"><thead><tr><th>对象</th><th>指标 / 单位</th>{comparison && <th>对照期</th>}<th>{reply.results[0].toYear ?? '台账'} 年</th>{comparison && <th>本期−对照</th>}</tr></thead>
    <tbody>{reply.results.map(row=><tr key={row.stationId+'|'+row.metric}><th scope="row">{row.station}</th><td>{row.label}<small>{row.unit}</small></td>{comparison && <td>{row.fromYear} · {fmt(row.earlier)}</td>}<td>{fmt(row.current)}<small>有效 {row.count} 站</small></td>{comparison && <td>{fmt(row.delta)}</td>}</tr>)}</tbody></table></div>
}
function researchSummary(turn:Turn) {
  const results=turn.reply.results?.map(row=>`${row.station} · ${row.label} [${row.unit}]：${row.fromYear===null?'':row.fromYear+' 年 '+(row.earlier ?? '缺测')+' → '}${row.toYear ?? '台账'} 年 ${row.current ?? '缺测'}${row.fromYear===null?'':'；差值 '+(row.delta ?? '缺测')}；有效 ${row.count} 站`) ?? []
  const checks=turn.reply.checks?.map(row=>row.name+' · '+row.reasons.join('。'))??[]
  return [turn.prompt,turn.reply.answer,...results,...checks,...turn.reply.evidence.map(item=>item.label+' · '+item.detail+(item.url?'\n'+item.url:'')),
    ...(turn.reply.suggestion?['智谱研究建议，需人工确认　'+turn.reply.suggestion]:[])].join('\n\n')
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
  return {prompt:turn.prompt,answer:turn.reply.answer,action,
    metrics:[...new Set(results?.map(row=>row.metric)??(facts?[facts.metric]:[]))],
    stationIds:turn.reply.stationIds??[...new Set(results?.map(row=>row.stationId)??[])]}
}
const layerNames:Record<string,string>={online:'在线增强',relief:'卫星影像',rivers:'河网',border:'子流域边界',model:'流域三维模型',flat:'二维地图'}
const actionNames={showStation:'在地图定位',showAssessment:'回到本次评估条件',showData:'打开对应工作区',draftAmendment:'预览修正草稿',openCorrection:'打开区域修正',refreshData:'执行后台资料检查',navigate:'切换工作区',setMapView:'应用地图显示'}
function read(key:string,fallback:unknown=null) {try{return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback}catch{return fallback}}
function save(key:string,value:unknown) {try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value))}catch{}}
function download(name:string,content:string,type:string) {
  const url=URL.createObjectURL(new Blob([content],{type})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
async function query(input:Record<string,unknown>,signal:AbortSignal):Promise<AgentReply> {
  const response=await fetch('/api/ecology/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error ?? '研究工具暂不可用')
  return result
}
function TaskSteps({task}:{task:AgentTask}) {
  return <details className="agent-task" open={task.steps.some(step=>step.state!=='done')?true:undefined}><summary>研究任务 · {task.steps.filter(step=>step.state==='done').length}/{task.steps.length} 步</summary><ol>{task.steps.map(step=><li key={step.id} data-state={step.state}>
    {({queued:'待执行',running:'执行中',done:'已完成',failed:'需重试'})[step.state]} · {step.label}{step.error && <p role="alert">{step.error}</p>}
    {step.reply && <details><summary>查看本步结果</summary><p className="agent-response">{step.reply.answer}</p></details>}
  </li>)}</ol><small>任务 {task.id.slice(0,8)} · 已完成步骤会保留</small></details>
}
function Evidence({reply}:{reply:AgentReply}) {
  return reply.evidence.length>0 && <details className="eco-details" onToggle={event=>{
    const details=event.currentTarget,log=details.closest('.agent-thread')
    if(!details.open || !log || details.getBoundingClientRect().bottom<=log.getBoundingClientRect().bottom)return
    log.scrollTop+=details.getBoundingClientRect().top-log.getBoundingClientRect().top-8
  }}><summary>查看 {reply.evidence.length} 条依据</summary><ul className="eco-evidence">{reply.evidence.map((item,index)=>{
    const href=item.url?.startsWith('?scene=') || item.url?.startsWith('?board=') || item.url?.startsWith('https://') || item.url?.startsWith('/api/') && document.documentElement.dataset.jinshaMode!=='public'?item.url:undefined
    return <li key={index}>{href?<a href={href} target="_blank" rel="noreferrer">{item.label}</a>:<b>{item.label}</b>}<span>{item.detail}</span></li>
  })}</ul></details>
}

export function ResearchAgent({ecology,onAction,canAmend,view}:{ecology:ReturnType<typeof useEcology>;onAction:(action:AgentAction)=>void;canAmend:boolean;view?:AgentMapContext}) {
  const [prompt,setPrompt]=useState(()=>{const draft=read(draftKey);return typeof draft==='string'&&!secretPattern.test(draft)?draft:''})
  const [canUseCloud,setCanUseCloud]=useState(false)
  const [cloud,setCloud]=useState(false)
  useEffect(()=>{
    if(document.documentElement.dataset.jinshaMode==='public')return
    const request=new AbortController()
    fetch('/api/agent/capabilities',{signal:request.signal})
      .then(r=>r.ok?r.json():null).then(reply=>{if(!request.signal.aborted)setCanUseCloud(reply?.cloud===true)}).catch(()=>{})
    return ()=>request.abort()
  },[])
  const composer=useRef<HTMLTextAreaElement>(null),thread=useRef<HTMLDivElement>(null),promptId=useId()
  const [pending,setPending]=useState(false),[error,setError]=useState('')
  const [interactions,setInteractions]=useState<Turn[]>(()=>{
    const rows=read(conversationKey)
    return Array.isArray(rows)?rows.filter(turn=>typeof turn?.prompt==='string' && !secretPattern.test(turn.prompt) && typeof turn?.reply?.answer==='string' && Array.isArray(turn?.reply?.evidence)).slice(-10):[]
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
  useLayoutEffect(()=>{
    const log=thread.current
    if(!log?.closest('.global-agent'))return
    // Only move this scroll area. A reply may arrive while the window is minimized.
    const position=()=>{
      if(!log.clientHeight)return false
      const latest=log.querySelector<HTMLElement>('.agent-turn:last-child')
      if(task || error || pending)log.scrollTop=log.scrollHeight
      else if(latest)log.scrollTop+=latest.getBoundingClientRect().top-log.getBoundingClientRect().top-12
      return true
    }
    if(position())return
    const observer=new ResizeObserver(()=>{if(position())observer.disconnect()})
    observer.observe(log)
    return ()=>observer.disconnect()
  },[interactions,task,error,pending])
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
      append({prompt:current.prompt,reply:{...reply,action},input:current.input,task:current});checkpoint(null)
    } catch(problem) {
      const stopped=active.signal.aborted,message=problem instanceof Error?problem.message:String(problem)
      current={...current,steps:current.steps.map(step=>step.state==='running'?{...step,state:stopped?'queued':'failed',error:stopped?undefined:message}:step)}
      checkpoint(current);if(!stopped)setError(message)
    }
  }
  async function ask(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const question=prompt.trim()
    if(!question || pending || taskNow.current)return
    if(secretPattern.test(question)){setPrompt('');setError('疑似密钥或密码，已清空，未发送。请用本机配置脚本设置密钥。');return}
    const active=new AbortController();controller.current=active;setPending(true);setError('')
    const input={...(locked ?? capture()),history:interactions.filter(turn=>!turn.historical).slice(-4).map(localHistory)}
    try {
      const reply=await query({...input,prompt:question,phase:'plan',useCloud:canUseCloud&&cloud},active.signal)
      active.signal.throwIfAborted();setPrompt(value=>value===prompt?'':value)
      if(reply.plan?.length)await execute({id:crypto.randomUUID(),prompt:question,input,createdAt:new Date().toISOString(),steps:reply.plan.map(step=>({...step,state:'queued'}))},active)
      else append({prompt:question,reply,input})
    } catch(problem) {if(!active.signal.aborted)setError(problem instanceof Error?problem.message:String(problem))}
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
  function compose(question:string){
    setPrompt(question)
    composer.current?.focus()
  }
  function clearHistory(){
    if(!window.confirm('清除本浏览器的研究对话和草稿？已归档的成果会保留。'))return
    interactionsNow.current=[];setInteractions([]);setApplied([]);setPrompt('');setError('')
    save(conversationKey,null);save(draftKey,null)
    composer.current?.focus()
  }
  return <section className="hud eco-card agent-card"><div className="eco-content">
    <div className="agent-conditions">
    <details className="eco-details"><summary>{locked?'已锁定条件':'跟随工作区'} · {describe||(context.monitorBlock?(context.monitorBlock==='noaa'?'NOAA 独立站网':'未匹配研究站'):
      [String(context.scopeName),[context.compareYear,context.year??'台账基准'].filter(Boolean).join(' → ')].join(' · '))}</summary>
      <p className="eco-note">情景 {String(context.scenarioName)} · 数据版本 {String(context.dataVersion ?? '等待资料').slice(0,12)}</p>
      {trial&&<p className="eco-note">{recovery?.eventSet?'按样区和偏干起止月合并 · P20 连续两月 · NDVI 主试验':recovery?'运行 '+recovery.runId+' · 第 '+((recovery.frame??0)+1)+' 帧 · '+(decodeURIComponent(recovery.where)||'全部纳入格'):
        String(context.scopeName)+' · '+trial.base+' → '+trial.year+' · 降幅 '+trial.drop+' · '+(trial.source==='ledger'?'气候台账':'年度档案')+' · 修订 '+(trial.revision??'待读取')}</p>}
      {capturedView && !trial && <p className="eco-note">{capturedView.camera?`经度 ${capturedView.camera.lon.toFixed(5)}°，纬度 ${capturedView.camera.lat.toFixed(5)}°，缩放 ${capturedView.camera.zoom.toFixed(1)} 级`:'等待地图就绪'} · {Object.entries(capturedView.layers).filter(([,enabled])=>enabled).map(([name])=>layerNames[name] ?? name).join('、')}</p>}
    </details>
    <label className="agent-context-lock" title="锁定后，后续提问沿用当前范围、年份与情景"><input type="checkbox" disabled={pending} checked={Boolean(locked)} onChange={event=>{
      if(!event.target.checked){
        setApplied([])
        setInteractions(rows=>rows.map(turn=>turn.reply.study?{...turn,historical:true,reply:{...turn.reply,evidence:[]}}:turn))
      }
      setLocked(event.target.checked?capture():null)
    }}/>锁定提问条件</label>
    </div>
    <div ref={thread} className="agent-thread" role="region" aria-label="研究对话" tabIndex={0}>
    {!interactions.length && !task && <><div className="agent-welcome"><h3>{trial||periodScope?'核对当前研究依据':'想核对什么？'}</h3>
      <p>可以问具体站点、计算方法或交付步骤。涉及数值时，我会查项目资料，标出可用样本和缺口。</p></div>
      <div className="eco-suggestions">{prompts.map(suggestion=><button key={suggestion} type="button" disabled={pending} onClick={()=>compose(suggestion)}>{suggestion}</button>)}</div></>}
    <div className="agent-conversation">{interactions.map((turn,index)=>{
      const action=turn.reply.action,key=index+'-'+turn.prompt,canRun=action && (canAmend || !['draftAmendment','openCorrection','refreshData'].includes(action.type))
      return <article className="agent-turn" key={key}><p className="eco-question">{turn.prompt}</p>
        {!turn.historical && turn.task && <TaskSteps task={turn.task}/>}
        <div className="agent-response-label"><AgentAvatar size={21}/>{turn.reply.model?'智谱 '+turn.reply.model+' 解析 · 本地核算':turn.reply.mode==='ollama'?'本机语言模型 · 项目资料':'项目资料与本地计算'}</div>
        {turn.historical?<p className="eco-note">历史回答 · 条件已解锁，依据已清除</p>:turn.reply.study?.runId&&<p className="eco-note">林格证据 · 运行 {turn.reply.study.runId.slice(0,10)}{turn.reply.study.selection!==recovery?.selection?' · 历史条件':''}</p>}
        <p className="agent-response">{turn.reply.answer}</p>{!turn.historical&&<>
          <MetricResults reply={turn.reply}/>
          {!!turn.reply.checks?.length&&<details className="eco-details agent-checks"><summary>逐站复核说明 · {turn.reply.checks.length} 站</summary>
            {turn.reply.checks.map(item=><div key={item.name}><b>{item.name}</b><ul>{item.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></div>)}
          </details>}
          {turn.reply.notice&&<p className="eco-note">{turn.reply.notice}</p>}
          {turn.reply.suggestion&&<p className="agent-suggestion">模型建议 · {turn.reply.suggestion}</p>}
          <Evidence reply={turn.reply}/>
        </>}
        {!turn.historical && canRun && <button className="eco-primary agent-command" type="button" disabled={pending || applied.includes(key)} onClick={()=>{
          onAction(action);setApplied(rows=>[...rows,key])
          if(action.type==='draftAmendment' || action.type==='openCorrection')requestAnimationFrame(()=>{
            thread.current?.closest('.agent-card')?.nextElementSibling?.scrollIntoView({block:'start'})
          })
        }}>{applied.includes(key)?'已交给工作区':actionNames[action.type]}</button>}
        <div className="agent-task-actions"><button type="button" className="eco-text-button" onClick={()=>download('研究记录-'+(turn.task?.id.slice(0,8) ?? index)+'.json',JSON.stringify(turn,null,2),'application/json')}><Download size={13}/>保存研究记录</button><button type="button" className="eco-text-button" onClick={()=>download('研究摘要.txt',researchSummary(turn),'text/plain;charset=utf-8')}>下载摘要</button></div>
        {!turn.historical&&index===interactions.length-1&&!!turn.reply.suggestions?.length&&<div className="eco-suggestions next-prompts">
          {turn.reply.suggestions.slice(0,3).map(question=><button type="button" key={question} disabled={pending} onClick={()=>compose(question)}>{question}</button>)}
        </div>}
      </article>
    })}</div>
    {task && <><p className="eco-question">{task.prompt}</p><TaskSteps task={task}/><div className="agent-task-actions">{!pending && <><button type="button" className="eco-primary" onClick={()=>void resume()}>继续未完成步骤</button><button type="button" className="eco-text-button" onClick={()=>{checkpoint(null);setError('')}}>结束此任务</button></>}</div></>}
    {pending && <p className="eco-note" role="status">{task?'正在执行研究工具，地图仍可操作…':cloud?'正在解析问题并核查本地资料…':'正在核对项目资料…'}</p>}
    {error && <p className="eco-error" role="alert">{error}</p>}
    </div>
    <form className="eco-form agent-composer" onSubmit={ask}>
      <div className="agent-composer-heading"><label className="eco-agent-label" htmlFor={promptId}>问题或操作命令</label>
        {canUseCloud&&<label className="agent-context-lock"><input type="checkbox" disabled={pending} checked={cloud} onChange={e=>setCloud(e.target.checked)}/>智谱辅助</label>}
        <small>{prompt.length} / 700</small></div>
      {canUseCloud&&<small className="agent-privacy">开启后，仅将本次只读问题发给智谱。请勿输入敏感信息。</small>}
      <textarea id={promptId} ref={composer} value={prompt} onChange={event=>setPrompt(event.target.value)}
        onKeyDown={event=>{
          if(event.key!=='Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode===229 || window.matchMedia('(pointer: coarse)').matches)return
          event.preventDefault()
          if(!pending && !task && prompt.trim())event.currentTarget.form?.requestSubmit()
        }} maxLength={700} rows={3} placeholder="例如，石鼓 2025 年的绿度和降水分别变了多少？" required/>
      <div className="agent-composer-footer">
        {interactions.length?<button className="agent-clear" type="button" onClick={clearHistory} disabled={pending||!!task}>清空对话</button>:
          <small>本机保留最近 10 轮</small>}
        <small className="agent-shortcut">Shift + Enter 换行</small>
        {pending?<button type="button" className="eco-primary" onClick={()=>controller.current?.abort()}><Square size={16}/>停止后续步骤</button>:<button className="eco-primary" type="submit" disabled={Boolean(task) || !prompt.trim()}><Send size={17}/>发送</button>}
      </div>
    </form>
  </div></section>
}
