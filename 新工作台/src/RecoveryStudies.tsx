import {ArrowRight,ChartNoAxesCombined,ChevronDown,Layers,MapPinned,Pin,X} from 'lucide-react'
import {compareSupport,faces,filterQuery,limitations,parseFilter,rainRules,selectCells,summarize} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {BlockRange,EventBook,HoldoutReport,Filter,TrialChecks,Totals} from '../server/recovery-types.ts'
import {studyYears} from '../server/study-window.ts'
import {deltaLabel,display,filterLabel as desc,eventLabel,eventText,path,soilLabel,useRecovery,type Context} from './recovery-data.ts'
import {RecoveryAreas} from './StudyMap'
import {Feedback} from './RecoveryEvidence'
import {ExportActions} from './RecoveryTable'
import RecoveryEvents from './RecoveryEvents'

function Events({cx}:{cx:Context}){
  const {info,catalog,switchRun,view,change}=cx
  const {spec}=info
  const month=view.rainMonth??info.event.start
  const meta=catalog.areas.find(a=>a.area===spec.area)!
  const result=useRecovery<EventBook>('/api/recovery/events?area='+spec.area+'&rain='+spec.rain+'&version='+spec.version)
  if(!result.value)return <Feedback error={result.error} retry={result.retry}/>
  const {events,gauges}=result.value
  const gauge=gauges.find(g=>g.id===view.rainGauge)
  const focused=gauge?[gauge]:gauges
  const pct=spec.rain==='p15'?'P15':spec.rain==='p25'?'P25':'P20'
  const active=focused.map(g=>({...g,record:g.months.find(m=>m.month===month)!}))
  return <div className="rg-studies">
    <section className="rg-surface rg-paper">
      <header><h2>{meta.name}的偏干月份</h2><span>{rainRules[spec.rain]} · 逐雨格识别</span>
        {catalog.primary&&<button data-return="event-index" onClick={()=>change({eventSet:'all'},true)}>跨区回升对照<ArrowRight/></button>}
      </header>
      <div className="rg-events">
        <div>
          <div className="rg-event-key"><strong>每月触发雨格数</strong><label>降水范围<select value={gauge?.id??''} onChange={e=>change({rainGauge:e.target.value===''?undefined:+e.target.value})}>
            <option value="">全部 {gauges.length} 格</option>{gauges.map(g=><option key={g.id} value={g.id}>降水网格 #{g.id}</option>)}</select></label></div>
          <div className="rg-scroll" tabIndex={0}><div className="rg-calendar"><b>年 / 月</b>{Array.from({length:12},(_,i)=><span key={i}>{i+1}</span>)}
            {studyYears.flatMap((year,y)=>[<b key={year}>{year}</b>,...Array.from({length:12},(_,m)=>{
              const rows=focused.map(g=>g.months[y*12+m]),key=rows[0].month
              const n=rows.filter(r=>r.dry).length,valid=rows.filter(r=>r.dry!==null).length
              const inEvent=key>=info.event.start&&key<=info.event.end
              return <button key={key} data-in={inEvent} data-grade={!valid?'missing':n===0?'zero':n/valid>.65?'dry':'some'}
                aria-pressed={month===key} aria-label={key+' · '+(valid?n+' / '+valid+' 个雨格触发':'三个月累计或参照不足')} onClick={()=>change({rainMonth:key})}>{valid?n:'—'}</button>
            })])}</div></div>
          <div className="rg-calendar-key"><span><i/>未触发</span><span><i/>≤ 65% 触发</span><span><i/>&gt; 65% 触发</span><span><i className="rg-hatch"/>资料不足</span><span><i/>当前事件</span></div>
          <p>近三个月累计降水（P3）不高于同期 {pct} 时触发。{studyYears[0]} 年前两个月缺少完整前值。</p>
        </div>
        <div className="rg-locations"><div className="rg-event-key"><strong>流域样区</strong><span>切换样区 · 事前候选林格</span></div>
          <RecoveryAreas areas={catalog.areas} current={spec.area} pick={area=>switchRun(catalog.areas.find(a=>a.area===area)!.defaultRun)}/>
          {catalog.excluded.map(a=><p key={a.area}><b>{a.name} · {a.forest} / {a.classified} 格。</b>{a.reason}</p>)}
          <p>样区为 NASA 返回的原生格网矩形。共享雨量格的林格不能算作独立降水观测。</p></div>
      </div>
      <h3 aria-live="polite">{month} · 月度降水核对 <small>{active.filter(r=>r.record.dry===true).length} 格触发，{active.filter(r=>r.record.dry===null).length} 格资料不足</small></h3>
      <div className="rg-scroll" tabIndex={0}><table><thead><tr>{['雨格','中心经度','中心纬度','月降水 mm','P3 mm',pct+' mm','参照年数','触发'].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{active.map(({id,lon,lat,record:r})=><tr key={id}><th>{id}</th><td>{lon}°E</td><td>{lat}°N</td>
          <td>{display(r.p,1)}</td><td>{display(r.p3,1)}</td><td>{display(r.threshold,1)}</td><td>{r.peers}</td>
          <td>{r.dry===null?'资料不足':r.dry?'达到':'未达到'}</td></tr>)}</tbody></table></div>
    </section>
    <section className="rg-surface rg-paper"><header><h2>候选事件 · {events.length} 个起止组合</h2></header>
      <p>仅将起止相同的雨格合并展示。点击时段打开相应的 NDVI 基础试验。累计缺口叠加了连续月的三月窗口，不等于净降水短缺。</p>
      <div className="rg-scroll" tabIndex={0}><table><thead><tr>{['起止时间','持续月数','雨格','候选林格','P3 缺口 mm','边界','下次偏干'].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{events.map(e=>{
          const choice=meta.choices.find(c=>c.spec.eventId===e.id&&c.spec.rain===spec.rain)
          const recurrence=[...new Set(e.exposures.map(g=>g.recurrence??'未再检出'))]
          const gap=e.exposures.map(g=>g.deficit)
          return <tr key={e.id} data-selected={spec.eventId===e.id}><th>
            <button disabled={!choice} onClick={()=>choice&&switchRun(choice.runId,'map')}>{eventText(e)}<ArrowRight/></button></th>
            <td>{e.duration}</td><td title={e.exposures.map(g=>g.rainId).join('、')}>{e.exposures.length}/{gauges.length}</td><td>{e.candidates}</td>
            <td>{display(Math.min(...gap),1)}{gap.length>1?'–'+display(Math.max(...gap),1):''}</td>
            <td>{e.exposures.some(g=>g.left)?'左截尾':e.exposures.every(g=>g.exited)?'已退出':'退出未定'}</td><td>{recurrence.join('、')}</td>
          </tr>
        })}</tbody></table></div>
    </section>
  </div>
}
function Confirmation({t}:{t:Totals}){
  if(!t.declined)return <p className="rg-muted">没有持续下降格，无法计算累计回升比例。</p>
  return <div className="rg-curve">{t.curve.map(p=><div key={p.step}>
    <span>第 {p.step} 期</span>
    {t.declined>=5?<div className="rg-track">
      <i className="rg-upper" style={{width:(100*p.possible/t.declined)+'%'}}/>
      <i style={{width:(100*p.confirmed/t.declined)+'%'}}/></div>:<span className="rg-muted">仅列原数</span>}
    <b>{p.confirmed} / {t.declined}</b><span>至多 {p.possible} 格</span>
  </div>)}</div>
}
function Comparison({cx}:{cx:Context}){
  const {rows,visible,view,change,totals}=cx
  const f=view.filter
  const a=view.groupA==null?null:parseFilter(new URLSearchParams(view.groupA))
  const b=view.groupB==null?null:parseFilter(new URLSearchParams(view.groupB))
  const support=a&&b?compareSupport(selectCells(rows,a),selectCells(rows,b)):null
  const what=view.metric??'support'
  const boundary=f.boundary??2500
  const included=visible
  const deltaLimit=cx.info.axes.delta
  const guides={
    support:'横条表示该组占当前 '+included.length+' 个纳入格的比例。无样本的组合仍可点开核对筛选条件。',
    decline:'持续下降格数 / 事件可判格数。横条从 0 到 100%，可判格少于 5 个时只列原数。',
    confirmed:'确认回升格数 / 持续下降格数。横条从 0 到 100%，下降格少于 5 个时只列原数。缺测会限制确认。',
    impact:'事件中位偏差沿零线左右展开，范围 ±'+deltaLimit+'。负值表示绿度偏低。少于 5 个可判格时不显示中位数。',
  }
  const open=(filter:Filter)=>change({page:'map',cell:undefined,filter},true)
  const pin=(key:'groupA'|'groupB',filter:Filter)=>change({[key]:filterQuery(filter).toString()})
  const cell=(filter:Filter,key:string,whole=false)=>{
    const t=summarize(selectCells(included,filter))
    const value=what==='decline'?(t.judged?t.declined+' / '+t.judged:'无可判格'):what==='confirmed'?(t.declined?t.confirmed+' / '+t.declined:'无下降格'):
      what==='impact'?(t.judged>=5?deltaLabel(t.impact):'样本不足'):t.included+' 格'
    const ratio=what==='support'?t.included/included.length:what==='impact'?t.judged>=5&&t.impact!==null?t.impact/deltaLimit:null:
      what==='decline'?t.judged>=5?t.declined/t.judged:null:t.declined>=5?t.confirmed/t.declined:null
    const full={...f,...filter}
    const track=what==='impact'?50:100
    return <td key={key} className={whole?'rg-whole':''} data-empty={!t.included}>
      <button className="rg-matrix-cell" data-return={'matrix-'+filter.altitude+'-'+key} aria-label={desc(full)+'，'+t.included+' 个样本'} onClick={()=>open(full)}>
        <b>{t.included?value:'0 格'}</b>
        {t.included>0&&ratio!==null&&<span className="rg-meter" data-metric={what} aria-hidden="true"><i
          style={{width:Math.abs(ratio)*track+'%',left:(track===50?50+Math.min(0,ratio)*50:0)+'%',background:ratio<0||what==='decline'?'var(--ui-negative)':what==='confirmed'?'var(--ui-blue)':'var(--ui-accent)'}}/></span>}
        <small>{t.included?(what==='impact'?t.judged+' 可判 · ':'')+t.rain+' 雨格 · '+t.soils+' 土点':'无样本'}</small></button>
      {!whole&&t.included>0&&<div>{(['A','B'] as const).map(k=><button key={k} title={'固定为 '+k} aria-label={desc(full)+' 固定为 '+k} aria-pressed={view[k==='A'?'groupA':'groupB']===filterQuery(full).toString()}
        onClick={()=>pin(k==='A'?'groupA':'groupB',full)}><Pin/>{k}</button>)}</div>}
    </td>
  }
  return <div className="rg-studies">
    <section className="rg-surface rg-paper">
      <header><h2>海拔与坡向 · {included.length} 格</h2>
        <div className="rg-toggle">{([['support','样本支持'],['decline','下降 / 可判'],['confirmed','确认 / 下降'],['impact','事件中位偏差']] as const)
          .map(([k,text])=><button key={k} aria-pressed={what===k} onClick={()=>change({metric:k})}>{text}</button>)}</div></header>
      <div className="rg-facets"><label>土壤分面<select aria-label="土壤分面" value={f.soil??''} onChange={e=>change({filter:{...f,soil:e.target.value as Filter['soil']||undefined}})}>
        <option value="">全部黏粒含量</option>{Object.entries(soilLabel).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
        {(f.altitude||f.face)&&<button onClick={()=>change({filter:{...f,altitude:undefined,face:undefined}})}>展开全部海拔与坡向</button>}
        <p>矩阵使用当前筛选范围。点击格数返回地图，或固定两组对照。</p></div>
      <div className="rg-scroll" tabIndex={0}><table className="rg-matrix"><thead>
        <tr><th>海拔</th>{faces.filter(v=>!f.face||v===f.face).map(v=><th key={v}>{v==='东西'?'偏东或偏西':v}</th>)}<th>合计</th></tr></thead>
        <tbody>{(['low','high'] as const).filter(v=>!f.altitude||v===f.altitude).map(altitude=><tr key={altitude}><th>{altitude==='low'?'< ':'≥ '}{boundary} m</th>
          {faces.filter(v=>!f.face||v===f.face).map(face=>cell({altitude,face,boundary},face))}{cell({altitude,boundary},'all',true)}</tr>)}</tbody></table></div>
      <p>{guides[what]} 黏粒比例只表示表层土壤背景。</p>
    </section>
    <section className="rg-surface rg-paper">
      <header><h2>累计确认 · 以持续下降格为分母</h2><span>蓝色为已确认，斜纹补至缺口全部达标的可能上限</span></header>
      <div className="rg-ab">{([a,b] as const).map((filter,i)=>{
        const label=i?'B':'A',key=i?'groupB':'groupA'
        const sample=filter?selectCells(rows,filter):visible
        const t=filter?summarize(sample):totals
        if(!filter&&(a||b||i))return <article key={key}><header><h3>{label} · 等待固定</h3>
          <button disabled={!visible.length} onClick={()=>pin(key,f)}><Pin/>固定为 {label}</button></header>
          <p>从矩阵选择一组林格，或固定当前筛选的 {visible.length} 格。</p></article>
        return <article key={key}><header><h3>{label} · {filter?desc(filter):'当前筛选'}</h3>
          {filter?<button onClick={()=>change({[key]:undefined})} aria-label={'解除固定 '+label}><X/></button>:
            <button disabled={!visible.length} onClick={()=>pin(key,f)}><Pin/>固定为 {label}</button>}</header>
          <p>纳入 {t.included} · 可判 {t.judged} · 下降 {t.declined} · 确认 {t.confirmed} · {t.rain} 雨格 · {t.soils} 土点</p>
          <Confirmation t={t}/>
          <p>中位确认时间 {t.median===null?'无法估计':'第 '+t.median+' 期'} · 未达 {t.statuses.censored} · 随访缺测 {t.statuses.unknown} · 再旱 {t.statuses.recurrent}</p>
          {filter&&<button onClick={()=>open(filter)}><MapPinned/>查看 {label} 组林格</button>}</article>
      })}</div>
      <p className="rg-explain">{support?'重叠 '+support.overlap+' 格，下降格共有 '+support.shared+' 种雨格、林型、黏粒组合。'+support.notes.join('。')+'。':'分别固定 A、B 组，核对共同暴露、林型、土壤和缺测范围。'}
        独立事件与外业证据不足，暂不做快慢排名。</p>
    </section>
  </div>
}

type Checks=TrialChecks&{runId:string;selection:string;holdouts:HoldoutReport}
function HeldEvents({cx,report}:{cx:Context;report:HoldoutReport}){
  return <section className="rg-surface rg-paper">
    <header><h2>跨区与整场事件留出</h2><strong>{report.episodes} 场 · {report.folds.length} 个样区留出折</strong></header>
    <p>独立核查所有样区的事前 P20 试验，固定 NDVI 与主质量规则，不随当前筛选改变。跨区时间相交的暴露合为一场，排除左截尾、退出未定或没有林格的 {report.excluded} 个时段。</p>
    <p>每折留出整个样区及相邻雨格。参照只用整场 8 期随访结束早于本场首个 P3 窗口的其他样区。样区、场次和雨格按有可判偏差的格次计数。不同折的格次可能重复。</p>
    <div className="rg-scroll" tabIndex={0}><table aria-label="跨区整场事件留出支持">
      <thead><tr>{['留出样区及整场时间','先前样区 / 场次','先前可判格次','留出雨格','留出可判 / 纳入','确认 / 下降','受抑偏差 MAE','试验与限制'].map(s=><th key={s}>{s}</th>)}</tr></thead>
      <tbody>{report.folds.map(f=><tr key={f.area+f.start} data-selected={f.area===cx.info.spec.area}>
        <th>{f.name}<br/>{f.start} 至 {f.end}</th><td>{f.train.areas} / {f.train.events}</td><td>{f.train.judged}</td>
        <td>{f.test.rain}</td><td>{f.test.judged} / {f.test.included}</td><td>{f.test.confirmed} / {f.test.declined}</td>
        <td>{f.impactMAE===null?'支持不足':display(f.impactMAE,4)}</td>
        <td><details className="rg-holdout"><summary>核对本折 · {f.notes.length} 项限制</summary>
          <p>降水输入始于 {f.cutoff}，此前随访最晚至 {f.latest??'无'}。先前偏差中位数 {f.impactReference===null?'无法估计':deltaLabel(f.impactReference)}。</p>
          <p>{f.notes.join('。')}</p>
          {([['留出',f.test],['参照',f.train]] as const).map(([label,g])=><div key={label}>
            <b>{label} · 候选 {g.candidates.areas} 区 / {g.candidates.events} 场 / {g.candidates.rain} 雨格，下降格对应 {g.declineRain} 个雨格</b>
            <div className="rg-facets">{g.trials.map(id=>{
              const a=cx.catalog.areas.find(a=>a.choices.some(c=>c.runId===id))
              const trial=a?.choices.find(c=>c.runId===id)
              return <button key={id} disabled={!trial} onClick={()=>cx.switchRun(id,'map')}>{a?.name} {trial?.spec.eventId.replace('_',' → ')}<ArrowRight/></button>
            })}</div></div>)}
        </details></td>
      </tr>)}</tbody>
    </table></div>
    <p>受抑偏差基准用先前可判格次的事件偏差中位数，MAE 为留出格次的平均绝对误差，单位为 NDVI。探索性显示门槛为先前至少两个异区与两场事件，双方各至少两个雨格及五个可判格次。</p>
    <p className="rg-explain">各折只核对历史资料支持。共享降水、气温和林地扰动对照有限，恢复风险、预测误差和校准暂不估计。跨区年度模型另用站点数据。</p>
    <div className="rg-facets">{cx.catalog.areas.map(a=><button key={a.area} onClick={()=>cx.switchRun(a.defaultRun,'map')}>{a.name} · {a.counts.candidates} 格 · {a.counts.rain} 雨格 <ArrowRight/></button>)}</div>
  </section>
}
function Outcomes({t}:{t:Totals}){
  const fraction=t.judged>=5?t.declined*100/t.judged:null
  return <><td>{t.included}</td><td>{t.judged}</td><td>{t.declined}</td>
    <td>{fraction===null?<small>{t.judged?'只列原数':'无可判格'}</small>:<div className="rg-frequency">
      <span className="rg-meter" aria-hidden="true"><i style={{width:fraction+'%'}}/></span>{display(fraction,1)}%</div>}</td>
    <td>{t.confirmed}</td>
    <td>{t.curve.at(-1)?.possible}</td><td>{t.statuses.unknown}</td><td>{t.declineRain}</td>
    <td>{t.median==null?'无法估计':'第 '+t.median+' 期'}</td></>
}
function BlockStability({check,totals,index}:{check:BlockRange;totals:Totals;index:string}){
  const {range,judged,blocks,minimum,replicates}=check
  return <div className="rg-block-check">
    <div><h3>整块重抽样 · {index} 事件中位偏差</h3>
      <p>{judged} 个可判林格分布在 {blocks} 个雨格。
        {range?'每次抽取同样数量的雨格，整块保留其中的林格。区间只描述本次样本对空间分布的敏感性。':
          '少于 '+minimum+' 个可判雨格，不估计重抽样区间。'}</p></div>
    {range&&<dl><div><dt>当前中位偏差</dt><dd>{deltaLabel(totals.impact)}</dd></div>
      <div><dt>{display(replicates)} 次抽样 · 2.5% 至 97.5% 分位</dt><dd>{deltaLabel(range[0])} 至 {deltaLabel(range[1])}</dd></div></dl>}
  </div>
}
function Validation({cx,annual,algorithms}:{cx:Context;annual:()=>void;algorithms:()=>void}){
  const {info,view,totals}=cx
  const fold=view.block
  const open=(block?:number)=>cx.change({block})
  const result=useRecovery<Checks>(path(info.runId)+'validation?'+filterQuery(view.filter),info.runId)
  const check=result.value
  if(!check||cx.selection!==check.selection)return <Feedback error={result.error??(check?{status:409,message:'筛选指纹已变化'}:undefined)} retry={result.retry}/>
  const headers=['纳入','可判','下降','下降 / 可判','确认','可能上限','随访缺测','下降雨格','中位确认']
  return <div className="rg-studies">
    <section className="rg-surface rg-paper">
      <header><h2>事件恢复 · 敏感性检验</h2><div className="rg-export"><button onClick={annual}><ChartNoAxesCombined/>年度规则回放</button>
        <button onClick={algorithms}>年度模型与验证</button></div></header>
      <p>每种判据只核对当前筛选中也有对应暴露的林格。橙条表示持续下降占可判格的比例，范围 0–100%。可判格少于 5 个时只列原数。</p>
      <div className="rg-scroll" tabIndex={0}><table className="rg-sensitivity" aria-label="各判据下降与回升对照"><thead><tr><th>判据</th>{headers.map(t=><th key={t}>{t}</th>)}<th>时间与限制</th></tr></thead>
        <tbody><tr data-selected="true"><th>当前试验</th><Outcomes t={totals}/><td>{eventLabel(info.event)}</td></tr>
          {check.alternatives.map(c=><tr key={c.title}><th>{c.runId?<button onClick={()=>cx.switchRun(c.runId!,'map')}>{c.title}<ArrowRight/></button>:c.title}</th>
            {c.totals?<Outcomes t={c.totals}/>:<td colSpan={headers.length}>无匹配暴露</td>}
            <td>{c.event&&<span>{c.event.replace('_',' → ')} · </span>}{c.note}</td></tr>)}</tbody></table></div>
      <p className="rg-explain">{limitations(totals).join('')}</p>
    </section>
    <section className="rg-surface rg-paper"><BlockStability check={check.impactRange} totals={totals} index={info.spec.index}/><h2>逐一移除降水网格</h2>
      <p>把同一 CHIRPS 雨量格内的整组林格一起移除。下表显示余下样本对单个空间块的依赖程度。点击被移除雨格核对其构成。</p>
      <div className="rg-scroll" tabIndex={0}><table><thead><tr><th>排除块</th>{headers.map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{check.blocks.map(c=><tr key={c.rainId}><th><button aria-expanded={fold===c.rainId} onClick={()=>open(fold===c.rainId?undefined:c.rainId)}>降水网格 #{c.rainId}<ChevronDown/></button></th>
          <Outcomes t={c.totals}/></tr>)}</tbody></table></div>
      {fold!==undefined&&check.blocks.some(g=>g.rainId===fold)&&<div className="rg-explain"><p>降水网格 #{fold} 的 {cx.visible.filter(c=>c.rainId===fold).length} 个当前样本</p>
        <div className="rg-facets">{cx.visible.filter(c=>c.rainId===fold).map(c=><button key={c.id} data-return={'block-'+c.id} onClick={()=>cx.choose(c.id)}>{c.id} · {statusNames[c.status]}</button>)}</div></div>}
      <h3>海拔分界的影响</h3><div className="rg-scroll"><table><thead><tr><th>分界</th><th>低海拔 · 下降 / 可判</th><th>高海拔 · 下降 / 可判</th>
        <th>低海拔 · 确认 / 下降</th><th>高海拔 · 确认 / 下降</th></tr></thead><tbody>{check.boundaries.map(({boundary,low,high})=><tr key={boundary}>
          <th>{boundary} m</th>{[low,high].map((t,i)=><td key={i}>{t.judged?t.declined+' / '+t.judged:'无可判格'}</td>)}
          {[low,high].map((t,i)=><td key={i}>{t.declined?t.confirmed+' / '+t.declined:'无下降格'}</td>)}</tr>)}</tbody></table></div>
    </section>
    <HeldEvents cx={cx} report={check.holdouts}/>
  </div>
}
export default function RecoveryStudies({cx,annual,algorithms}:{cx:Context;annual:()=>void;algorithms:()=>void}){
  if(cx.view.page==='events'&&cx.view.eventSet&&cx.catalog.primary)return <RecoveryEvents cx={cx}/>
  return <>
    {cx.view.page==='events'?<Events cx={cx}/>:cx.view.page==='groups'?<Comparison cx={cx}/>:<Validation cx={cx} annual={annual} algorithms={algorithms}/>}
    <div className="rg-tail"><button onClick={()=>cx.change({page:'map'},true)}><MapPinned/>空间证据</button><ExportActions cx={cx}/></div>
  </>
}
