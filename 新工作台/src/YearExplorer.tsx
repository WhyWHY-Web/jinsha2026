import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,ChartNoAxesCombined,ChevronLeft,ChevronRight,ClipboardList,Download,Info,MapPinned,Maximize2,Minimize2,Pause,Play,TriangleAlert} from 'lucide-react'
import {studyWindow,studyYears,windowLabel} from '../server/study-window.ts'
import {assessPeriod,type PeriodAssessment as Summary,type PeriodScope} from '../server/period-assessment.ts'
import type {EcologyHistory,YearMetric} from '../server/year-types.ts'
import type {AreaInfo} from '../server/recovery-types.ts'
import type {MapConfig} from './data'
import {fixedReference,mapMetrics,mapModes,stationFilters,type ChangeView,type StudyView,type StationFilter} from './recovery-view'
import {useRecovery} from './recovery-data'
import {Feedback,Modal} from './RecoveryEvidence'
import {StationCheck} from './AssessmentReview'
import {annualCsv,annualLabels,matchesStation,metricAlert,modes,reading,sourceConflicts,valuesFor,type Mode,type YearRow} from './year-series'
import {downloadText} from './assessment-export'
import YearMap from './YearMap'
import YearTraces from './YearTraces'
import {PeriodAssessment,ScopePicker} from './PeriodAssessment'
import './year-explorer.css'

type Props={view:StudyView;change:ChangeView;map?:MapConfig;areas?:AreaInfo[]
  onAssess:()=>void;onSample:(area:AreaInfo)=>void}
const {to,from}=studyWindow
const modeHints:Record<Mode,string>={
  previous:'对比相邻前一年的变化幅度',
  level:'查看当年原始监测读数',
  difference:'对比固定基年（如 2015 年）的累计变化',
  pair:'左右并排显示两个年份，支持联动缩放与拖拽'
}
const side=(n:number|null)=>n===null?'missing':n<0?'down':n>0?'up':'same'

function TimeRail({year,mode,seek,playing,play,history,summary,metric}:{
  year:number;mode:Mode;seek:(n:number)=>void;playing:boolean;play:()=>void;history:EcologyHistory;summary:Summary;metric:YearMetric
}){
  const {series,n}=summary.metrics.find(m=>m.metric===metric)!
  const label=summary.name+(summary.scope==='station'?'':'均值')
  const timeline=history.frames.map((frame,i)=>{
    const current=series[i],prior=series[history.frames.findIndex(f=>f.year===frame.before)]
    const level=mode==='level'||mode==='pair'
    const v=level?current:current==null||prior==null?null:Number((current-prior).toFixed(9))
    const value=reading(metric,v,!level)
    return {year:frame.year,value,sign:level?'level':side(v),
      label:label+' · '+n+' 站 · '+frame.year+' 年 '+annualLabels[metric].short+' '+(level?'年度值':modes[mode])+' '+value+' '+annualLabels[metric].unit}
  })
  return <div className="yr-time" role="group" aria-label="逐年回放">
    <button className="yr-run" onClick={play} aria-label={playing?'暂停年份回放':'播放年份变化'}>{playing?<Pause/>:<Play/>}<span>{playing?'暂停':'回放'}</span></button>
    <span className="yr-series-name">{label}<small>{summary.scope!=='station'&&n+' 站 · '}{mode==='pair'?'年度值':modes[mode]}</small></span>
    <button aria-label="上一年" disabled={year===from} onClick={()=>seek(year-1)}><ChevronLeft/></button>
    <div className="yr-years">{timeline.map(t=><button key={t.year} aria-label={String(t.year)} aria-current={t.year===year?'date':undefined}
      onClick={()=>seek(t.year)} title={t.year===from&&mode==='previous'?'研究窗内无上年':t.label}>
      {t.year}<small data-sign={t.sign}>{t.value}</small>
    </button>)}</div>
    <select className="yr-pick-year" aria-label="选择回放年份" value={year} onChange={e=>seek(+e.target.value)}>
      {studyYears.map(y=><option key={y} value={y}>{y} 年</option>)}
    </select>
    <button aria-label="下一年" disabled={year===to} onClick={()=>seek(year+1)}><ChevronRight/></button>
  </div>
}

function StationTable({rows,active,metric,year,before,pick,highlight,hover,review,filter,selectFilter,download}:{
  rows:YearRow[];active:string;metric:YearMetric;year:number;before:number|null;pick:(s:string)=>void
  highlight?:string;hover:(s?:string)=>void;review:(s:string)=>void;filter:StationFilter
  selectFilter:(filter:StationFilter)=>void;download:(sorted:YearRow[])=>void
}){
  const body=useRef<HTMLDivElement>(null)
  const [order,sort]=useState('river')
  const sorted=order==='river'?rows:[...rows].sort((a,b)=>order==='alert'?
    (b.review?.flags.length??0)-(a.review?.flags.length??0):
    (b.delta===null?-1:Math.abs(b.delta))-(a.delta===null?-1:Math.abs(a.delta)))
  useEffect(()=>{
    const area=body.current!,el=area.querySelector<HTMLTableRowElement>('[aria-selected="true"]')
    if(!el)return
    const reveal=()=>{
      const box=area.getBoundingClientRect(),row=el.getBoundingClientRect()
      if(row.top<box.top+34||row.bottom>box.bottom)area.scrollTop+=row.top-box.top-box.height*.45
    }
    reveal()
    const observer=new ResizeObserver(reveal)
    observer.observe(area)
    return ()=>observer.disconnect()
  },[active,order,rows])
  return <div className="yr-list">
    <div className="yr-list-title">
      <select aria-label="站点资料筛选" value={filter} onChange={e=>selectFilter(e.target.value as StationFilter)}>
        {Object.entries(stationFilters).filter(([value])=>['all','flagged','green'].includes(value)).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <select aria-label="站点表顺序" value={order} onChange={e=>sort(e.target.value)}>
        <option value="change">变化幅度</option><option value="alert">异常提示</option><option value="river">流域上下游</option>
      </select>
      <button disabled={!rows.length} onClick={()=>download(sorted)} title={year+' 年 · '+stationFilters[filter]+' · 同地图及表格'}>导出当前 {rows.length} 站</button>
    </div>
    <div ref={body} className="yr-rows" onPointerLeave={()=>hover()}>
      <table aria-label="年度站点对照表">
        <thead><tr><th>站点</th><th>{before??'对照'}</th><th>{year}</th><th>变化差值</th><th>异常提示</th></tr></thead>
        <tbody>{sorted.map(s=><tr key={s.id} data-station={s.id} aria-selected={s.id===active} data-hover={s.id===highlight}
          onPointerEnter={()=>hover(s.id)} onClick={()=>pick(s.id)}>
          <th scope="row"><button aria-label={'选择'+s.name} onFocus={()=>hover(s.id)} onBlur={()=>hover()}>{s.name}</button></th>
          <td>{reading(metric,s.prior)}</td><td>{reading(metric,s.current)}</td>
          <td data-sign={side(s.delta)}>{reading(metric,s.delta,true)}</td>
          <td><button aria-label={'查看'+s.name+'核查依据'} title={s.review?.flags.map(f=>f.message).join('。')||'输入核查'}
            onClick={e=>{e.stopPropagation();review(s.id)}}>
            {!s.review?'缺':s.review.flags.length?<><TriangleAlert/>{s.review.flags.length} 项</>:'0 项'}
          </button></td>
        </tr>)}</tbody>
      </table>
      {!rows.length&&<p className="yr-no-flags">本期没有符合条件的站点，请切换年份或显示全部站。</p>}
    </div>
  </div>
}

function Explorer({view,change,map,history,mode,onAssess,onSample,areas}:{history:EcologyHistory;mode:Mode}&Props){
  const year=view.trendYear??to,metric=view.trendMetric??'ndvi'
  const frame=history.frames.find(f=>f.year===year)!
  const {before}=frame
  const [playing,setPlaying]=useState(false)
  const [highlight,hover]=useState<string>()
  const [open,show]=useState(false)
  const [overview,setOverview]=useState(false)
  const [caliberOpen,setCaliberOpen]=useState(false)
  const [onboardOpen,setOnboardOpen]=useState(()=>{
    try{return window.localStorage.getItem('jinsha-onboard-v1')!=='0'}catch{return false}
  })
  const dismissOnboard=()=>{setOnboardOpen(false);try{window.localStorage.setItem('jinsha-onboard-v1','0')}catch{}}
  const [toast,setToast]=useState('')
  const showToast=(msg:string)=>{
    setToast(msg)
    window.setTimeout(()=>setToast(cur=>cur===msg?'':cur),3200)
  }
  const filter=view.trendFilter??'all'
  const selectFilter=(next:StationFilter)=>{setPlaying(false);hover(undefined);change({trendFilter:next==='all'?undefined:next})}
  const [wide,expand]=useState(false)
  const [shelfOpen,setShelfOpen]=useState(true)
  const expandButton=useRef<HTMLButtonElement>(null)
  const meta=annualLabels[metric]
  const archive=useMemo(()=>valuesFor(history,year,metric,mode),[history,year,metric,mode])
  const rows=useMemo(()=>archive.filter(row=>matchesStation(row,filter)),[archive,filter])
  const anchor=archive.find(row=>row.id===view.trendStation)??archive.find(row=>row.id==='shigu')??archive[0]
  const s=rows.includes(anchor)?anchor:rows[0]??anchor
  useEffect(()=>{
    if(s!==anchor)change({trendStation:s.id})
  },[s,anchor])
  const warning=metricAlert(s,metric)
  const conflicts=sourceConflicts(s)
  const comparable=rows.flatMap(r=>{
    const d=r.review?.delta
    return d?.eei!=null&&d.ndvi!==null?[d.eei*d.ndvi]:[]
  })
  const opposite=comparable.filter(product=>product<0).length
  const scope=view.trendScope??'station'
  const summary=useMemo(()=>assessPeriod(history,scope,s.id),[history,scope,s.id])
  const choose=(trendScope:PeriodScope)=>{setPlaying(false);change({trendScope})}
  const locate=(trendMetric:YearMetric,trendBase:number,trendYear:number)=>{
    setOverview(false)
    change({trendMode:'pair',trendBase,trendYear,trendMetric,trendFilter:undefined},true)
  }
  const sample=areas?.find(area=>area.area===s.id)
  const counts={up:rows.filter(r=>r.delta!==null&&r.delta>0).length,down:rows.filter(r=>r.delta!==null&&r.delta<0).length,
    same:rows.filter(r=>r.delta===0).length,alerts:archive.filter(r=>matchesStation(r,'flagged')).length}
  const valid=rows.filter(r=>r.value!==null).length
  const select=(trendMetric:YearMetric)=>{setPlaying(false);change({trendMetric})}
  const pick=(trendStation:string)=>{
    setPlaying(false)
    hover(undefined)
    change({trendStation,trendScope:scope==='zone'?'zone':'station'})
  }
  const seek=(trendYear:number)=>{setPlaying(false);change({trendYear})}
  const play=()=>{
    if(!playing&&year===to)change({trendYear:mode==='previous'?from+1:from})
    setPlaying(!playing)
  }
  useEffect(()=>{
    if(!playing)return
    if(year===to){setPlaying(false);return}
    const timer=setTimeout(()=>change({trendYear:year+1}),1550)
    return ()=>clearTimeout(timer)
  },[playing,year,view])
  useEffect(()=>{
    const pause=()=>{if(document.hidden||document.querySelector('dialog[open]'))setPlaying(false)}
    const esc=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!open&&!overview){
        setPlaying(false)
        if(wide){expand(false);expandButton.current?.focus()}
      }
    }
    document.addEventListener('visibilitychange',pause)
    document.addEventListener('keydown',esc)
    return ()=>{document.removeEventListener('visibilitychange',pause);document.removeEventListener('keydown',esc)}
  },[wide,open,overview])
  const audit=(trendStation:string)=>{setPlaying(false);change({trendStation});show(true)}
  const source='数据截至 '+to+' 年（MOD13Q1 年度合成） · '+meta.source+(history.revision?' · 修订版 '+history.revision:'')
  const hasStationIssue=Boolean(warning||conflicts.length>0||matchesStation(s,'missing')||!s.review)
  return <section className="yr-explorer" aria-label={windowLabel+' 生态环境评估'} data-wide={wide}>
    <header className="yr-heading">
      <div><h2><MapPinned/>{windowLabel} 生态环境评估</h2></div>
      <div className="yr-controls">
        <button className="yr-period" title="查看全流域 2015–2025 全期综合对比与子流域覆盖" onClick={()=>{setPlaying(false);setOverview(true)}}><ChartNoAxesCombined/>全期评估</button>
        <select aria-label="地图年度指标" value={metric} onChange={e=>select(e.target.value as YearMetric)}>
          {(['ndvi','precip','temp','eei'] as const).map(m=><option key={m} value={m}>{{ndvi:'植被长势 NDVI',precip:'年降水量',temp:'年均气温',eei:'综合生态指数 EEI'}[m]}</option>)}
        </select>
        <div className="yr-modes">{mapModes.map(m=><button key={m} aria-pressed={m===mode}
          title={modeHints[m]}
          onClick={()=>{setPlaying(false);change({trendMode:m,
            ...(m==='pair'&&view.trendBase===undefined?{trendBase:before??to}:{})})}}>{modes[m]}</button>)}</div>
        {fixedReference(mode)&&<select aria-label="固定基年" value={view.trendBase??from} onChange={e=>{setPlaying(false);change({trendBase:+e.target.value})}}>
          {studyYears.map(y=><option key={y} value={y}>相对 {y}</option>)}
        </select>}
        <button title="查看数据口径、尺度和指标反向说明" aria-label="口径说明" onClick={()=>{setPlaying(false);setCaliberOpen(true)}}><Info/></button>
        <button title={'导出全部档案 · '+archive.length+' 站 × '+history.frames.length+' 年'} aria-label="导出历年 CSV" onClick={()=>{downloadText('金沙江站点-'+windowLabel+'.csv',annualCsv(history,mode),'text/csv;charset=UTF-8');showToast('已导出全期 CSV 档案（'+archive.length+' 站 × '+history.frames.length+' 年）')}}><Download/></button>
        <button ref={expandButton} title="放大或还原地图" aria-label={wide?'还原年度地图':'放大年度地图'} onClick={()=>expand(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      </div>
    </header>
    {toast&&<div className="yr-note-toast" role="status">{toast}</div>}
    {onboardOpen&&!wide&&<div className="yr-onboard" role="region" aria-label="快速上手指引">
      <span><strong>快速上手</strong>① 点地图圆点或右侧按钮聚焦中下游看 20 站变化 → ② 切「生态评估」看三维地形 → ③ 点「森林会审」核查简报</span>
      <button type="button" onClick={dismissOnboard}>不再提示</button>
    </div>}
    <TimeRail year={year} mode={mode} seek={seek} playing={playing} play={play} history={history} summary={summary} metric={metric}/>
    {view.trendStation&&view.trendStation!==anchor.id&&<p role="alert">链接站点不在档案中，当前展示 {anchor.name}。</p>}
    <div className="yr-body">
      <div className="yr-scope">
        <header><strong>{meta.name} · {modes[mode]}{meta.unit?' / '+meta.unit:''}</strong>
          <div className="yr-counts" aria-live={playing?'off':'polite'}>
            <span>{mode==='pair'?'两期可比':'有效'} <b>{mode==='pair'?counts.up+counts.down+counts.same:valid}/{rows.length}</b> 站</span>
            {before===null?<span>研究窗内无上年，不能计算同比</span>:before===year?<span>当前年即基年，请切换年份比较</span>:<>
              <span>同站比较</span><span data-sign="up">升 <b>{counts.up}</b></span>
              <span data-sign="down">降 <b>{counts.down}</b></span><span>持平 <b>{counts.same}</b></span>
            </>}
          </div>
        </header>
        {rows.length?<YearMap map={map} year={year} before={before} rows={rows} active={s.id} mode={mode} metric={metric} pick={pick} hover={hover} highlight={highlight} basinCount={history.basinCount} wide={wide}/>:
          <div className="yr-no-flags" role="status" data-stations="0">{year} 年 · {stationFilters[filter]} · 0 站</div>}
      </div>
      <aside>
        {rows.length>0&&<div className="yr-focus">
          <div className="yr-locale">
            <h3>{s.name}<small>{s.zone} · {s.elevation.toLocaleString('zh-CN')} m</small></h3>
            <button onClick={()=>audit(s.id)}><ClipboardList/>资料核查</button>
          </div>
          <div className="yr-numbers">
            <span>{year} 年 {meta.short}<b>{reading(metric,s.current)} <small>{meta.unit}</small></b></span>
            <span>{before?before+' 年':'无对照'}<b>{reading(metric,s.prior)}</b></span>
            <span>变化差值<b data-sign={side(s.delta)}>{reading(metric,s.delta,true)}</b></span>
          </div>
          {warning&&<div className="yr-caution"><TriangleAlert/>{warning.message}</div>}
          {hasStationIssue&&<div className="yr-caution">{s.review?(conflicts.length?'资料冲突 '+conflicts.length+' 项':'')+(conflicts.length&&matchesStation(s,'missing')?' · ':'')+(matchesStation(s,'missing')?'存在缺测月份或记录不足':''):'缺少资料核查记录'}</div>}
        </div>}
        <StationTable rows={rows} year={year} before={before} metric={metric} active={s.id} pick={pick} hover={hover} highlight={highlight} review={audit}
          filter={filter} selectFilter={selectFilter} download={sorted=>{downloadText('金沙江站点-'+year+'-'+stationFilters[filter]+'-'+sorted.length+'站.csv',annualCsv(history,mode,{year,filter,metric,rows:sorted}),'text/csv;charset=UTF-8');showToast('已导出当前 '+sorted.length+' 站对照表 CSV')}}/>
        <div className="yr-audit-count">
          <button title="同步筛选地图、站点表和当前导出" aria-pressed={filter!=='all'} onClick={()=>selectFilter(filter==='all'?'flagged':'all')}>
            {filter!=='all'?'显示全部 '+archive.length+' 站':(before??year)+' → '+year+'：'+counts.alerts+' 站需复核'}</button>
          {sample&&rows.length>0&&<button onClick={()=>onSample(sample)} title="切换到独立林格试验，事件年份与年度站点数据分开">查看{sample.name}林格<ArrowUpRight/></button>}
        </div>
      </aside>
    </div>
    {!wide&&<section className="yr-shelf">
      <header><ScopePicker scope={scope} station={s} choose={choose}/>
        <h3>年度序列</h3><span>滚轮/点选联动 · 实线为当前年</span>
        {!!comparable.length&&before!==year&&opposite>0&&<button type="button" onClick={()=>setCaliberOpen(true)} title="查看植被长势与 EEI 指标反向原因">{opposite}/{comparable.length} 站指标反向 · 口径</button>}
        <button type="button" onClick={()=>setShelfOpen(v=>!v)} aria-expanded={shelfOpen}>{shelfOpen?'收起趋势':'展开趋势'}</button>
      </header>
      {shelfOpen&&<YearTraces history={history} summary={summary} year={year} metric={metric} select={select} seek={seek}/>}
    </section>}
    {caliberOpen&&<Modal title="历年监测数据口径说明" close={()=>setCaliberOpen(false)}>
      <p><b>数据来源与修订：</b>{source}。</p>
      <p><b>交互与空间尺度边界：</b>滚轮可定点缩放地图、拖拽平移，点击站点圆点同步联动趋势；站点值为站周缓冲区观测，森林小格（约 463 m）为独立网格追踪，两者尺度不同，站点读数也不代表全子流域整体均值。</p>
      {!!comparable.length&&before!==year&&<p><b>指标差异提示：</b>图中 {opposite}/{comparable.length} 站出现植被绿度（NDVI）与 EEI 生态筛查指数变化反向。原因是 EEI 主要由降水和气温驱动，而 NDVI 仅反映地表植被绿度，两者反映的生态维度不同。</p>}
      <p><b>图例与摘要校验：</b>带小三角的站点代表触发本指标年度突变提示；当前帧 SHA-256 <code>{frame.sha256??'缺失'}</code>。</p>
    </Modal>}
    {overview&&<PeriodAssessment summary={summary} station={s} choose={choose} locate={locate} close={()=>setOverview(false)}/>}
    {open&&<Modal title={s.name+' · '+year+' 年站点资料核查'} close={()=>show(false)}>
      {s.review?<StationCheck record={s.review} rainSha256={history.rainSha256}/>:<p>评估或对照输入不完整，无法核验该期变化。</p>}
      <p className="yr-hash">{history.method} · 评估 SHA-256 <code>{frame.sha256??'缺失'}</code></p>
      <div className="yr-actions">
        <button onClick={onAssess}>查看本站生态评估与来源<ArrowUpRight/></button>
      </div>
    </Modal>}
  </section>
}

export default function YearExplorer(props:Props){
  const mode=props.view.trendMode??'previous'
  const base=fixedReference(mode)?'?baseYear='+(props.view.trendBase??from):''
  const {value,error,retry}=useRecovery<EcologyHistory>('/api/ecology/history'+base)
  if(!value)return <Feedback error={error} retry={retry} label="正在核对历年站点与气候档案…"/>
  if(!value.stations.length||value.frames.length!==studyYears.length||!studyYears.every((y,i)=>value.frames[i].year===y)||
    value.frames.some(f=>new Set(f.points.map(p=>p.id)).size!==f.points.length))
    return <Feedback error={{message:'站点或年度档案不完整，请重新读取。'}} retry={retry}/>
  return <Explorer {...props} history={value} mode={mode}/>
}
