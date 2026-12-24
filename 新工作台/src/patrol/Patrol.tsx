import {useState} from 'react'
import {Download} from 'lucide-react'
import type {Context} from '../recovery-data.ts'
import {patrolTabs} from '../recovery-view.ts'
import {data,gaps,qualityReason,sceneUrl,sources,ticket,verifyScope,windows} from './study.ts'
import Site from './Site'
import Task from './Task'
import './patrol.css'

type Locate=(cell:string,frame:number)=>void
function GapTable({cx,locate,bring,disabled}:{cx:Context;locate:Locate;bring?:(id:string,step:number)=>void;disabled?:boolean}){
  const [pick,select]=useState([0,0])
  const {id,periods}=gaps[pick[0]],p=periods[pick[1]]
  const frame=cx.info.frames.findIndex(f=>f.step===p.step)
  const distinct=new Set(p.scenes.map(s=>s.date))
  const entries=gaps.flatMap(g=>g.periods)
  const after=cx.info.frames.flatMap((f,i)=>f.phase==='after'?[i]:[])
  const missing=cx.visible.reduce((n,c)=>n+after.filter(i=>c.delta[i]===null).length,0)
  const number=(tier:string)=>entries.filter(t=>t.tier===tier).length
  return <>
    <div className="pt-split">
      <div>
        <h3>16 个缺口，哪些还有影像可看？</h3>
        <p>单景覆盖至少 80% 的有 {number('可补看')} 个，局部可见 {number('局部')} 个，无有效覆盖 {number('无有效覆盖')} 个。点百分比查看检索结果。</p>
        <p>整批 {cx.visible.length} 格共 {cx.visible.length*after.length} 个随访位置，{missing} 个缺少可判偏差。本表只追未定格的 {entries.length} 项首达补查；已首达格另有 {missing-entries.length} 个持续性观察缺口，两种口径不重复相加。</p>
        <table className="pt-gaps">
          <caption className="pt-sr">各林格各随访期最大单景陆地覆盖率</caption>
          <thead><tr><th>未定格</th>{windows.map(w=><th key={w.step}>第{w.step}期</th>)}</tr></thead>
          <tbody>{gaps.map((g,i)=><tr key={g.id}><th scope="row">{g.id}</th>
            {g.periods.map((w,j)=><td key={w.step}>
              <button aria-label={g.id+' 第'+w.step+'期 '+w.percent+' '+w.tier} data-tier={w.tier}
                aria-pressed={pick[0]===i&&pick[1]===j} onClick={()=>select([i,j])}>
                {w.percent}<span>{w.tier==='无有效覆盖'?'无覆盖':w.tier}</span>
              </button>
            </td>)}
          </tr>)}</tbody>
        </table>
        <small>分母为格内 20 m 像元中心数。仅保留 SCL 4 植被和 5 非植被，80% 是本次补看门槛，覆盖率不能解释为森林比例。</small>
      </div>
      <div className="pt-story" aria-live="polite">
        <h3>{id} · 随访第 {p.step} 期</h3>
        <p>{p.start} 至 {p.end}，{p.scenes.length} 条记录、{distinct.size} 个成像日。{p.scene?'最佳景有效 '+p.valid+' / '+p.total+' 个像元。':'所有候选景均无合格陆地像元。'}</p>
        <table className="pt-scene-list">
          <thead><tr><th>Sentinel-2 影像编号</th><th>有效数</th></tr></thead>
          <tbody>{p.scenes.map(s=><tr key={s.id} data-best={s===p.scene}><td><a href={sceneUrl(s.id)} rel="noreferrer" target="_blank">{s.id}</a></td>
            <td>{s.counts[id]}</td></tr>)}</tbody>
        </table>
        <p>{qualityReason(id,p.step)}</p>
        <button className="rg-primary" onClick={()=>locate(id,frame)}>回到会审核对这期</button>
        {bring&&<button disabled={disabled} onClick={()=>bring(id,p.step)}>带入台账 · 候选待判</button>}
        {bring&&<small>带入景号、时间窗、掩膜与单景覆盖，不填补原始缺测；须由判读员写理由并交另一人复核。</small>}
      </div>
    </div>
    <details><summary>未定的含义与检索边界</summary>
      <p>MOD13Q1 每 16 天合成，按至少 3 个合格子格取中位数，减去 2016—2020 年同一合成序号的有效年份中位数。事件内连续两期偏差 ≤ −0.03 进入九格。随访 8 期内连续两期 ≥ −0.02 才确认首次达线，缺测会中断连续计数。</p>
      <p>2022 年 3 月 22 日至 6 月 9 日在 Earth Search 的 sentinel-2-l2a 目录检出 {data.queries['2022']} 条，四个缺口窗内 {data.coverage.length} 条，按日去重 11 天。逐格取单景最大覆盖，既不拼接同日条目，也不替换 MODIS 数值。四格仍是未定。</p>
    </details>
  </>
}

export default function Patrol({cx,locate,bring,disabled}:{cx:Context;locate:Locate;bring?:(id:string,step:number)=>void;disabled?:boolean}){
  const [busy,wait]=useState(false),[error,report]=useState('')
  if(!verifyScope(cx.info,cx.visible))return <p role="alert">样区版本与九格清单不符。请刷新后重开石鼓南侧主试验。</p>
  async function getPack(){
    wait(true);report('')
    try{await (await import('./pack')).downloadPack(cx)}
    catch{report('核查包未能生成。请检查网络并重试，个人记录可单独导出。')}
    finally{wait(false)}
  }
  return <div className="pt-study">
    <div className="pt-menu">
      <div className="pt-options" role="group" aria-label="样区核查步骤">
        {patrolTabs.map((tab,i)=><button key={tab} aria-pressed={cx.view.patrol===tab}
          onClick={()=>cx.change({patrol:tab})}>{['样区对照','影像补查','岗位任务单'][i]}</button>)}
      </div>
      <button className="rg-primary" disabled={busy} onClick={getPack}><Download/>{busy?'准备中…':'下载核查包'}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {cx.view.patrol==='site'?<Site cells={cx.visible} locate={locate}/>:cx.view.patrol==='gaps'?<GapTable cx={cx} locate={locate} bring={bring} disabled={disabled}/>:<Task/>}
    <div className="pt-basis">
      <div><strong>{ticket} · 拟供巡林前讨论</strong>　按
        <a href={sources.yunnan} target="_blank" rel="noreferrer">《云南省林长巡林工作制度（试行）》第六条</a>
        整理问题清单和跟踪台账。样区底稿仅汇总公开历史观测与复核清单，不能直接据此认定灾损或违规。</div>
      <div>核查包固定含九格和空白表，不含本机填报。<a href={sources.national} target="_blank" rel="noreferrer">林长制依据</a> · <a href={sources.local} target="_blank" rel="noreferrer">玉龙县巡林背景</a></div>
    </div>
  </div>
}
