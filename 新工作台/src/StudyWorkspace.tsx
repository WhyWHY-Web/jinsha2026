import { lazy,Suspense,useEffect,useMemo,useRef,useState } from 'react'
import { ArrowRight,BookOpen,ChartColumn,ChartScatter,CloudRain,Download,FlaskConical,Layers3,Leaf,MapPinned,Route,ScanSearch,Sprout } from 'lucide-react'
import type { Dashboard,Station } from './data'
import type { AssessmentRegion } from './ecology-types'
import { studyDrops,type DashboardView } from './view-query'
import { screenStations,studyReason,shortlist,plans,inspection,type Plan,type StudySettings,type StudyRow,type StudyClimate,type Screen } from './rain-study'
import { evidence } from './study-export'
import { downloadText } from './assessment-export'
import { rainScatter } from './study-charts'
import { SiteEvidence,StudyReplay,FieldPlan,StudySources,StudyChart,useArchive,display,change } from './StudyPanels'
import './study.css'

type Page=NonNullable<DashboardView['study']>
const StudyMap=lazy(()=>import('./StudyMap'))
const pages=[
  ['overview','研究总览',ChartScatter],['site','土壤与植被',Sprout],['test','历史检验',FlaskConical],
  ['field','外业核查',Route],['sources','政策与研究',BookOpen]
] as const
const titles:Record<Page,string>={
  overview:'植被异常检测',site:'土壤、植被与降水的变化线索',test:'加上降水条件，选站效果更好吗？',
  field:'从影像核查到样地复测',sources:'为什么要追踪增雨后的绿度下降？'
}
type Props={
  data:Dashboard;regions?:AssessmentRegion[];scopeFailed:boolean;retryScope:()=>void
  board:DashboardView;update:(board:DashboardView)=>void;scope:string;changeScope:(scope:string)=>void
  selected:Station|null;select:(station:Station)=>void;year:number;base:number;onPeriod:(year:number,base:number)=>void
  dataVersion:number;assess:(id:string,year:number)=>void
  onData:(tab:'field'|'remote'|'algorithms'|'methods')=>void
}
function Trend({row,year}:{row:StudyRow;year:number}) {
  if(row.gap===null)return <span>资料不足</span>
  const values=[...row.history,row.now.ndvi] as number[]
  const min=Math.min(...values),span=Math.max(.04,Math.max(...values)-min)
  const y=(v:number)=>22-19*(v-min)/span
  const label=(year-5)+' 至 '+year+' 年 NDVI '+values.join('、')
  return <svg className="js-trend" role="img" aria-label={label} viewBox="0 0 78 26">
    <title>{label}</title>
    <polyline points={values.map((v,i)=>[3+i*14,y(v)].join(',')).join(' ')} stroke="currentColor" fill="none" strokeWidth="1.6"/>
    <circle cx="73" cy={y(values[5])} r="2.8" fill="currentColor"/>
  </svg>
}

function Overview({screen,settings,active,choose,go,assess,plan,setPlan,data,climate,onPeriod}:{
  screen:Screen;settings:StudySettings;active:StudyRow;choose:(station:Station)=>void;go:(page:Page)=>void;assess:()=>void
  plan:Plan;setPlan:(plan:Plan)=>void;data:Dashboard;climate:StudyClimate;onPeriod:Props['onPeriod']
}) {
  const [filter,setFilter]=useState<'all'|'candidate'|'missing'>('all')
  const [map,setMap]=useState(false)
  const {rows}=screen
  const candidates=shortlist(screen,plan)
  const low=plan==='low'
  const valid=useMemo(()=>screen.valid.filter(row=>!low || row.gap!==null),[screen,low])
  const missing=rows.filter(row=>!valid.includes(row))
  const priority=candidates.slice(0,settings.budget)
  const list=filter==='candidate'?candidates:filter==='missing'?missing:low?[...candidates,...rows.filter(row=>!row.low)]:rows
  const chart=useMemo(()=>rainScatter(valid,settings.drop,plan,candidates,active.station.id),[valid,settings.drop,plan,candidates,active])
  const lag=settings.year-settings.base
  const timeline=useMemo(()=>data.ndvi.map(d=>d.year).sort((a,b)=>a-b)
    .filter(year=>data.ndvi.some(t=>t.year===year-lag))
    .map(year=>{
      const past=screenStations(data,climate,{...settings,year,base:year-lag})
      const n=past.valid.filter(row=>!low || row.gap!==null).length
      return {year,n,count:shortlist(past,plan).length}
    }),[data,climate,plan,low,settings,lag])
  const max=Math.max(1,...timeline.map(t=>t.count))
  const pickName=(name:string)=>{
    const row=rows.find(row=>row.station.name===name)
    if(row){choose(row.station);if(!list.includes(row))setFilter('all')}
  }
  const selectFilter=(value:typeof filter)=>{
    setFilter(value)
    const first=value==='candidate'?candidates[0]:value==='missing'?missing[0]:undefined
    if(first)choose(first.station)
  }
  const hint=low?'研究年 NDVI 低于此前连续五年的最低值，按低出幅度排序。':
    plan==='rain'?'在降幅达标站中，保留同期降水增加的站点。':'两期资料齐全，按 NDVI 降幅从大到小选站。'
  return <>
    <section className="js-modes" aria-label="选择检测方法">
      {(Object.keys(plans) as Plan[]).map(key=>{
        const Icon=key==='rain'?CloudRain:key==='low'?ScanSearch:Leaf
        const matches=shortlist(screen,key)
        return <button key={key} aria-pressed={plan===key} onClick={()=>{setPlan(key);if(matches.length)choose(matches[0].station)}}>
          <Icon/>{plans[key]} <span><strong>{matches.length}</strong> 站</span></button>
      })}
      <p aria-live="polite">{hint}<b> 本轮拟查 {priority.length} 站</b></p>
    </section>
    <div className="js-pair js-detection">
      <section className="js-card js-queue">
        <header><h3>核查排序</h3><div className="js-switch">
          <button aria-pressed={filter==='all'} onClick={()=>selectFilter('all')}>全部 {rows.length}</button>
          <button aria-pressed={filter==='candidate'} onClick={()=>selectFilter('candidate')}>候选 {candidates.length}</button>
          <button aria-pressed={filter==='missing'} onClick={()=>selectFilter('missing')}>缺测 {missing.length}</button></div></header>
        <div className="js-scroll" tabIndex={0}><table aria-label="站点降水与绿度变化"><thead><tr><th>站点</th><th>近六年 NDVI</th><th>{low?'距前期最低':'ΔNDVI'}</th><th>Δ降水 mm</th><th>复核</th></tr></thead>
          <tbody>{list.map(row=><tr key={row.station.id} aria-selected={active===row} onClick={()=>choose(row.station)}>
            <td><button aria-pressed={active===row} onClick={event=>{event.stopPropagation();choose(row.station)}}>{row.station.name}</button></td>
            <td className={row.low?'js-amber':''}><Trend row={row} year={settings.year}/></td>
            <td className={candidates.includes(row)?'js-amber':''}>{change(low?row.gap:row.ndvi,4)}</td><td>{change(row.rain,1)}</td>
            <td>{priority.includes(row)?<b className="js-amber">入选</b>:candidates.includes(row)?'候补':missing.includes(row)?'缺测':row.low?'新低':'对照'}</td>
          </tr>)}</tbody></table>
          {!list.length && <p className="js-empty">当前筛选下没有站点。</p>}
        </div>
      </section>
      <section className="js-card js-plot">
        <header><h3>{settings.base} → {settings.year} · {valid.length} 站可比</h3><div className="js-switch">
          <button aria-pressed={!map} onClick={()=>setMap(false)}>降水与绿度</button>
          <button aria-pressed={map} onClick={()=>setMap(true)}>空间分布</button></div></header>
        <div className="js-key"><span>◆ 当前候选</span><span>● 其他可比站</span><span>{map?'金沙江干流 · 可缩放':'点选站点查看依据'}</span></div>
        {!valid.length?<p className="js-empty">当前范围无可比站点。{low?'需要研究年前连续五年 NDVI。':'请调整范围或年份。'}</p>:
          map?<Suspense fallback={<p role="status">正在准备流域图…</p>}><StudyMap rows={valid} candidates={candidates} selected={active.station.id} pick={pickName}/></Suspense>:
          <StudyChart label={'横轴年降水变化，纵轴'+(low?'距前五年最低值':'NDVI 变化')+'。阴影为候选范围。'} option={chart} onPick={pickName}/>}
        <div className="js-years" role="group" aria-label="逐年候选数，点击切换研究年">
          <span>候选站数<br/>{timeline[0]?.year} 起</span>
          {timeline.map(t=>{
            const title=t.year+' 年 · '+(t.n?t.count+' 站候选，'+t.n+' 站可比':'数据不足')
            return <button key={t.year} aria-pressed={settings.year===t.year} title={title} aria-label={title} onClick={()=>onPeriod(t.year,t.year-lag)}>
              <i style={{height:t.n?3+20*t.count/max:1,marginTop:24-(t.n?3+20*t.count/max:1)}}/>{t.year%5===0?String(t.year).slice(-2):''}</button>
          })}
        </div>
      </section>
    </div>
    {list.includes(active) && <section className="js-card js-focus">
      <div><h3>{active.station.name}<small>{active.station.zone} · 林地背景 {display(active.forest,1,'%')}</small></h3>
        <p>{!active.validPair?studyReason(active):active.gap===null?'前五年记录不足，无法判断新低。':active.low?'低于前五年最低值 '+display(-active.gap,4)+'。':'未低于前五年最低值。'}{inspection(active)}</p></div>
      <dl>{[['植被绿度',active.before.ndvi,active.now.ndvi,4,''],['年降水',active.before.rain,active.now.rain,1,' mm'],['年均温',active.before.temp,active.now.temp,2,' °C']].map(([name,a,b,n,unit])=>
        <div key={name}><dt>{name}</dt><dd>{display(a as number|null,Number(n))} → {display(b as number|null,Number(n),String(unit))}</dd></div>)}</dl>
      <div className="js-actions"><button onClick={()=>go('site')}>查看站点证据</button><button className="js-main" onClick={assess}>生态评估 <ArrowRight/></button></div>
    </section>}
    <div className="js-note"><span>各站折线独立缩放，金色折线表示五年新低。年绿度变化不能直接判定森林退化。</span><button onClick={()=>go('test')}>加上降水条件能提高命中数吗？ <ArrowRight/></button></div>
  </>
}

export default function StudyWorkspace({data,regions,scopeFailed,retryScope,board,update,scope,changeScope,selected,select,year,base,onPeriod,dataVersion,onData,assess}:Props) {
  const page=board.study ?? 'overview'
  const settings=useMemo(()=>({year,base,drop:board.drop ?? .02,budget:board.budget ?? 3}),[year,base,board.drop,board.budget])
  const {value:climate,failed,retry}=useArchive<StudyClimate>('/api/monitoring/climate-series',dataVersion)
  const years=data.ndvi.map(point=>point.year).sort((a,b)=>a-b)
  const periodOK=years.includes(base) && years.includes(year) && year>base
  const screen=useMemo(()=>climate && periodOK?screenStations(data,climate,settings):null,[data,climate,settings,periodOK])
  const plan=board.plan ?? 'decline'
  const setPlan=(plan:Plan)=>update({...board,plan})
  const active=screen?.rows.find(row=>row.station.id===selected?.id) ?? (screen && shortlist(screen,plan)[0]) ?? screen?.rows[0]
  const region=regions?.find(row=>row.id===scope)
  const ref=useRef<HTMLDivElement>(null)
  useEffect(()=>{ref.current?.scrollTo(0,0)},[page])
  function go(study:Page){update({...board,study})}
  function openBoard(view:'map'|'charts',station?:Station) {
    if(station)select(station)
    update({...board,view,level:'全部',remote:undefined,metric:'ndvi'})
  }
  const scopeName=region?.name ?? (scope==='bbox'?'自定义矩形':scope==='stations'?'已选监测站点':scope.startsWith('station:')?data.stations[0]?.name ?? '未找到站点':'当前范围')
  const name='金沙江-降水与绿度-'+base+'-'+year
  return <section className="js-study" aria-label="金沙江流域研究专题" ref={ref}>
    <nav aria-label="专题研究导航">
      <span>研究专题</span>
      {pages.map(([id,label,Icon])=><button key={id} aria-current={page===id?'page':undefined} onClick={()=>go(id)}><Icon/>{label}</button>)}
      <span>流域工具</span>
      <button onClick={()=>openBoard('map')}><MapPinned/>站点地图</button>
      <button onClick={()=>openBoard('charts')}><ChartColumn/>图表大屏</button>
      <button onClick={()=>onData('algorithms')}><Layers3/>算法与模型</button>
    </nav>
    <div className="js-content">
      <header className="js-intro">
        <div><h2>{titles[page]}</h2>
          <p>{page==='sources'?'把项目立项、论文证据和本项目的待检验假设分开核对。':page==='overview'?'对比站点绿度与降水变化，切换检测方法确定核查名单。':page==='field'?'记录影像复核结果，再安排样地调查。':'使用项目站点年度档案核对判断。'}</p>
        </div>
        <div className="js-actions"><button disabled={!screen || !climate || !regions} onClick={()=>{if(screen && climate)downloadText(name+'.json',JSON.stringify(evidence(data,climate,settings,screen,scope,plan),null,2))}}><Download/>研究数据 JSON</button>
          {page!=='field' && <button className="js-main" onClick={()=>go('field')}>外业核查 <ArrowRight/></button>}</div>
      </header>
      {page==='sources'?<StudySources start={()=>go('overview')}/>:<>
        <div className="js-controls">
          <label>研究范围<select value={scope} onChange={e=>changeScope(e.target.value)}>
            {!region && <option value={scope}>{scopeName}</option>}
            {regions?.filter(r=>['basin','section','zone','subbasin'].includes(r.kind)).map(r=><option value={r.id} key={r.id}>{r.name} · {r.count} 站</option>)}
          </select></label>
          <label>基期<select value={base} onChange={e=>onPeriod(year,Number(e.target.value))}>
            {!periodOK && <option value={base}>{base}</option>}{years.filter(y=>y<year).reverse().map(y=><option key={y}>{y}</option>)}</select></label>
          <label>研究年<select value={year} onChange={e=>{const end=Number(e.target.value);onPeriod(end,years.includes(base)&&base<end?base:years.filter(y=>y<end).at(-1)!)}}>
            {!years.slice(1).includes(year) && <option value={year}>{year}</option>}{years.slice(1).reverse().map(y=><option key={y}>{y}</option>)}</select></label>
          <label>NDVI 最小降幅<select disabled={plan==='low' && (page==='field' || page==='overview')} value={settings.drop} onChange={e=>update({...board,drop:Number(e.target.value)})}>{studyDrops.map(v=><option key={v} value={v}>{v?v.toFixed(2):'任意下降'}</option>)}</select></label>
          <label>外业名额<select value={settings.budget} onChange={e=>update({...board,budget:Number(e.target.value)})}>{Array.from({length:20},(_,i)=><option key={i} value={i+1}>{i+1} 站</option>)}</select></label>
          <button onClick={()=>{changeScope('basin');onPeriod(years.at(-1)!,years.at(-2)!);update({...board,drop:.02,budget:3,remote:undefined,plan:undefined})}}>重置</button>
        </div>
        {!periodOK?<p role="alert" className="js-empty">两期需有 NDVI 档案，且研究年晚于基期。可重置为最近两年。</p>:
         failed || scopeFailed?<p role="alert" className="js-empty">研究范围或气候资料读取失败。<button onClick={()=>{retry();retryScope()}}>重新读取</button></p>:
         !screen || !regions || !climate?<p role="status" className="js-empty">正在匹配同站、同年的降水和绿度…</p>:
         !active?<p className="js-empty">该范围内没有项目站点。<button onClick={()=>changeScope('basin')}>查看全流域站点</button></p>:
         <>
           {page==='overview' && <Overview key={[scope,year,base,settings.drop,settings.budget,plan].join('/')} {...{screen,settings,active,go,data,climate,plan,setPlan,onPeriod}} choose={select} assess={()=>assess(active.station.id,year)}/>}
           {page==='site' && <SiteEvidence {...{data,settings,screen,active,regions,select,climate}} locate={()=>openBoard('map',active.station)}
             evaluate={()=>assess(active.station.id,year)} remote={()=>{select(active.station);onData('remote')}}/>}
           {page==='test' && <StudyReplay {...{data,climate,settings,years}} setDrop={drop=>update({...board,drop})} inspect={(station,end,start)=>{select(station);onPeriod(end,start);update({...board,study:'site',plan:'decline'})}}/>}
           {page==='field' && <FieldPlan {...{screen,settings,plan,setPlan}}
             revision={climate.revision} inspect={station=>{select(station);go('site')}} upload={()=>onData('field')}/>}
           <footer className="js-meta">{scopeName} · {data.stations.length} 站 · 气候修订 {climate.revision} · MODIS MOD13Q1 / NASA POWER MERRA-2 / HydroBASINS / HydroRIVERS
             <button onClick={()=>go('sources')}>政策与方法依据 <ArrowRight/></button>
           </footer>
         </>}
      </>}
    </div>
  </section>
}
