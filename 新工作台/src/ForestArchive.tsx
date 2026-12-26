import {useEffect,useState} from 'react'
import {Play} from 'lucide-react'
import type {Catalog} from '../server/recovery-types.ts'
import {windowLabel} from '../server/study-window.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import {filterLabel,stageNote,useRecovery} from './recovery-data'
import {newStudy,writeStudyView,type StudyView} from './recovery-view'
import {canReplace,readBatch,storeBatch} from './meeting-storage.ts'
import {presetArchiveMeta,presetArchives,type PresetArchiveEntry,type SavedRecovery} from './saved-runs'
import {downloadText} from './assessment-export'

function link(view:StudyView){
  const query=new URLSearchParams({board:'study',scene:'dashboard'})
  writeStudyView(query,view)
  return '?'+query
}
export function ForestSources(){
  const {value:catalog,error,retry}=useRecovery<Catalog>('/api/recovery/catalog')
  return <article className="sheet-card forest-sources">
    <div className="management-section-title"><h3>森林恢复 · {windowLabel} 年</h3>
      {catalog&&<span>{catalog.mode==='snapshot'?'发布只读快照':'研究服务'} · {catalog.areas.length} 个分析样区</span>}</div>
    {error?<p role="alert">{error.message} <button onClick={retry}>重试</button></p>:!catalog?<p role="status">正在核对林格版本…</p>:<>
      <p>MOD13Q1 植被与质量、MCD12Q1 事前林地、CHIRPS 月降水。按原生格网配准高程和土壤。各样区均须通过波段、独立单点、时间轴和双程序复算校验。保存时间为获取资料的日期。</p>
      <div className="research-table"><table aria-label="森林恢复样区校验">
        <thead><tr><th>样区</th><th>候选林格</th><th>植被期</th><th>降水月</th><th>降水网格</th><th>土点</th><th>最后保存 UTC</th><th>版本 SHA-256</th></tr></thead>
        <tbody>{catalog.areas.map(area=><tr key={area.area}>
          <th><a href={link({...newStudy(),runId:area.defaultRun,page:'report'})}>{area.name}</a></th>
          <td>{area.counts.candidates}</td><td>{area.periods}</td><td>{area.months}</td><td>{area.counts.rain}</td>
          <td>{area.counts.soils}</td><td>{area.updated.slice(0,10)}</td><td title={area.version}>{area.version.slice(0,12)}</td>
        </tr>)}</tbody></table></div>
      {catalog.excluded.map(area=><p key={area.area}><b>{area.name} · 事前林地 {area.forest} / {area.classified} 格。</b>
        {area.reason} <a href={area.batches[0].request}>核查 MCD12Q1</a></p>)}
      <p>表土黏粒为 0–30 cm 土点背景。年度档案与气候台账的差异由下方气候来源核查单独管理。两者均不替换 CHIRPS 偏干判据。</p>
    </>}
  </article>
}

export function SavedForest({run}:{run:SavedRecovery}){
  const {info,totals,selection,view}=run.packet
  const {value:catalog,error,retry}=useRecovery<Catalog>('/api/recovery/catalog')
  const [preset,setPreset]=useState<PresetArchiveEntry|undefined>(()=>presetArchiveMeta(run.id))
  const [replaying,setReplaying]=useState(false)
  useEffect(()=>{
    let active=true
    presetArchives().then(list=>{if(active)setPreset(list.find(e=>e.run.id===run.id))}).catch(()=>{})
    return ()=>{active=false}
  },[run.id])
  const area=catalog?.areas.find(a=>a.area===info.spec.area)
  const same=area?.version===info.spec.version&&catalog?.algorithm===info.algorithm
  const replay=area?.choices.find(c=>Object.entries(info.spec).every(([k,v])=>k==='version'||c.spec[k as keyof typeof info.spec]===v))
  const targetRunId=same?info.runId:(replay?.runId??info.runId)
  const trial=link({...view,page:'report',runId:targetRunId})
  const meetingTrial=link({...newStudy(),page:'meeting',layer:'progress',filter:{status:'drop'},runId:targetRunId})
  async function replayInMeeting(){
    setReplaying(true)
    try{
      if(preset?.meetingSeed){
        const batchKey=targetRunId+'?status=drop'
        const existing=await readBatch(batchKey).catch(()=>undefined)
        if(!existing||(!existing.state.issued&&canReplace(existing.state,preset.meetingSeed))){
          await storeBatch(batchKey,existing?.token,preset.meetingSeed).catch(()=>{})
        }
      }
    }finally{
      setReplaying(false)
      window.location.search=meetingTrial
    }
  }
  return <>
    <p className="preset-meta-line">
      <span>范围：{info.name}</span> · <span>期次：{info.event.start} → {info.event.end}</span>
      {preset&&<> · <span>裁决留痕：{preset.adjudicationLabel}</span></>}
    </p>
    {preset?.replacementSlot&&<p className="preset-replacement-note">初始第 2 条占位 · 当前真实用户 0 位（下方为模拟走查记录），完成后续真人试用并保存新分析后，可点下方「移除本地副本」删除本占位并替换为新归档。</p>}
    <p>{filterLabel(view.filter)} · {totals.rain} 个雨量格 · {totals.soils} 个土点</p>
    <div className="saved-key-metrics">{([['纳入',totals.included],['可判',totals.judged],['持续下降',totals.declined],['确认回升',totals.confirmed]] as const)
      .map(([k,n])=><div key={k}><span>{k}</span><strong>{n} 格</strong></div>)}</div>
    <p><b>{stageNote(totals)}</b></p>
    <p>{Object.entries(statusNames).map(([k,v])=>v+' '+totals.statuses[k as keyof typeof statusNames]).join(' · ')}</p>
    <p className="run-hash">筛选指纹 {selection}</p>
    <p className="run-hash">数据 SHA-256 {info.spec.version}</p>
    <p className="run-hash">算法 SHA-256 {info.algorithm}</p>
    {catalog?<p>{same?'数据与算法均匹配。':'这是旧版试验。原始快照保留，按当前数据重放会产生新的运行号。'}</p>:
      error?<p role="alert">无法核对当前版本。<button onClick={retry}>重试</button></p>:<p>正在核对试验版本…</p>}
    <div className="research-actions">
      <button type="button" className="desk-primary" disabled={replaying} onClick={()=>void replayInMeeting()}><Play size={15}/> {replaying?'正在打开会审…':'一键回放'}</button>
      <button type="button" onClick={()=>downloadText('林格复算-'+info.runId+'.json',JSON.stringify(run.packet,null,2),'application/json')}>原始复算包 JSON</button>
      {same||replay?<button type="button" onClick={()=>{window.location.search=trial}}>{same?'查看研究报告':'按新版数据重放'}</button>:
        catalog&&<span>当前数据未提供相同判据和事件。</span>}
    </div>
  </>
}
