import { lazy,Suspense,useEffect,useState,type ComponentProps } from 'react'
import { ArrowUpRight,Download,MapPinned,Upload } from 'lucide-react'
import type { Dashboard,Station } from './data'
import type { AssessmentRegion } from './ecology-types'
import type { ScientificSummary } from './SoilProfile'
import type { FieldState } from '../server/field-core'
import { plans,shortlist,type Plan,fieldId,replayStudy,studyReason,type StudyClimate,type StudySettings,type Screen,type StudyRow } from './rain-study'
import { decisions,type Review,fieldTemplate,planCsv } from './study-export'
import { studyDrops } from './view-query'
import { coverComposition } from './dashboard-charts'
import { downloadText } from './assessment-export'
import { annualGapChart,seriesChart } from './study-charts'
import { useTheme } from './theme'
import { getChartPalette } from './chart-palette'

const Charts=lazy(()=>import('./StudyCharts'))
export function StudyChart(props:ComponentProps<typeof Charts>) {
  return <Suspense fallback={<p role="status">正在加载图表…</p>}><Charts {...props}/></Suspense>
}
export function display(value:number|null|undefined,digits:number,unit='') {
  return value!=null && Number.isFinite(value)?value.toFixed(digits)+unit:'—'
}
export const change=(value:number|null,digits:number)=>(value!==null && value>0?'+':'')+display(value,digits)
export function useArchive<T>(url:string|null,version=0) {
  const [attempt,setAttempt]=useState(0)
  const key=[url,version,attempt].join('|')
  const [state,setState]=useState<{key:string;data:T|null}>()
  useEffect(()=>{
    if(!url)return
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
    fetch(url,{signal}).then(response=>{
      if(!response.ok)throw Error()
      return response.json()
    }).then(data=>{if(!controller.signal.aborted)setState({key,data})})
      .catch(()=>{if(!controller.signal.aborted)setState({key,data:null})})
    return ()=>controller.abort()
  },[url,key])
  return {value:state?.key===key?state.data:null,failed:state?.key===key && !state.data,retry:()=>setAttempt(n=>n+1)}
}
type Months={rows:{month:number;value:number|null}[];scope:string}
const monthLabels=Array.from({length:12},(_,i)=>String(i+1)+'月')
function monthly(archive:Months|null,station:string){
  return monthLabels.map((_,i)=>{
    const matches=archive?.scope===station?archive.rows.filter(row=>row.month===i+1):[]
    return matches.length===1 && Number.isFinite(matches[0].value)?matches[0].value:null
  })
}
export function SiteEvidence({data,settings,screen,active,regions,select,climate,locate,evaluate,remote}:{
  data:Dashboard;settings:StudySettings;screen:Screen;active:StudyRow;regions:AssessmentRegion[];select:(station:Station)=>void
  climate:StudyClimate;locate:()=>void;evaluate:()=>void;remote:()=>void
}) {
  const theme=useTheme()
  const {accent:mint,blue,gold}=getChartPalette(theme)
  const {station,before,now}=active
  const basin=regions.find(r=>r.kind==='subbasin' && r.stationIds?.includes(station.id))?.id.slice('subbasin:'.length)
  const soil=useArchive<ScientificSummary>(basin?'/api/scientific?basin='+basin:null)
  const path='/api/climate/months?station='+encodeURIComponent(station.id)+'&year='
  const left=useArchive<Months>(path+settings.base),right=useArchive<Months>(path+settings.year)
  const a=monthly(left.value,station.name),b=monthly(right.value,station.name)
  const [depth,setDepth]=useState('0-5cm')
  const profile=soil.value?.scope.id===basin?soil.value?.profiles.find(p=>p.depth===depth):null
  const cover=coverComposition([],station).sort((a,b)=>b.value-a.value)
  const years=data.ndvi.map(row=>row.year).filter(y=>y<=settings.year)
  const ndvi=years.map(y=>data.ndviHistory?.[station.id]?.find(v=>v.year===y)?.value ?? null)
  return <>
    <div className="js-note"><label>查看站点<select value={station.id} onChange={event=>select(screen.rows.find(row=>row.station.id===event.target.value)!.station)}>
      {screen.rows.map(r=><option value={r.station.id} key={r.station.id}>{r.station.name} · {r.station.zone}</option>)}</select></label>
      <span>{station.lon}°E · {station.lat}°N · DEM 站点高程 {display(station.elevation,0,' m')} · 坡向未登记 · {studyReason(active)}</span>
      <div className="js-actions"><button onClick={locate}><MapPinned/>定位地图</button><button onClick={remote}>遥感成果</button><button onClick={evaluate}>评估依据</button></div></div>
    <div className="js-grid">
      <section className="js-card">
        <header><h3>{station.name} · 年度植被绿度</h3><span>{settings.base} → {settings.year}　{change(active.ndvi,4)}</span></header>
        <StudyChart label={station.name+'历年 NDVI'} option={seriesChart(years.map(String),[{name:'MODIS NDVI',values:ndvi,color:mint}],'line',theme)}/>
        <p>MOD13Q1 站点缓冲区年均 NDVI · NASA POWER MERRA-2 {settings.source?'气候台账（独立对照）':'年度档案 · 修订 '+climate.revision}。缺测保留空白。</p><details><summary>年度原值与气候修正</summary><div className="js-scroll"><table>
          <thead><tr><th>年度</th><th>NDVI</th><th>降水 mm</th><th>气温 °C</th></tr></thead>
          <tbody>{years.map((y,i)=>{const c=climate.values[station.id]?.[y];return <tr key={y}><td>{y}</td><td>{display(ndvi[i],4)}</td><td>{display(c?.rain,1)}{c?.rainChanged?' 已修正':''}</td><td>{display(c?.temp,2)}{c?.tempChanged?' 已修正':''}</td></tr>}).reverse()}</tbody>
        </table></div></details>
      </section>
      <section className="js-card">
        <header><h3>两期逐月降水</h3><span>{settings.source?'台账':'年度档案'}年降水差 {change(active.rain,1)} mm</span></header>
        {left.failed || right.failed?<button onClick={()=>{left.retry();right.retry()}}>月档案读取失败，重试</button>:left.value && right.value?
          <><StudyChart label="各月降水，毫米" option={seriesChart(monthLabels,[{name:settings.base+' 年 (mm)',values:a,color:blue},{name:settings.year+' 年 (mm)',values:b,color:gold}],'bar',theme)}/>
          <details><summary>NASA POWER 月档案独立于年值修正 · 缺测 {a.concat(b).filter(v=>v===null).length} 个月次</summary>
            <div className="js-scroll"><table><thead><tr><th>月份</th><th>{settings.base} 年 mm</th><th>{settings.year} 年 mm</th></tr></thead>
              <tbody>{monthLabels.map((v,i)=><tr key={v}><td>{v}</td><td>{display(a[i],1)}</td><td>{display(b[i],1)}</td></tr>)}</tbody>
            </table></div></details></>:<p role="status">读取月档案…</p>}
      </section>
      <section className="js-card"><header><h3>站点周边土地覆盖</h3><span>固定 5 km 背景 · 无逐年观测</span></header>
        <div className="js-body">{cover.length?cover.map(item=><div key={item.name} className="js-bar"><span>{item.name}</span>
          <progress max={1} value={item.value} aria-label={item.name}/><b>{display(item.value*100,2,'%')}</b></div>):'未取得有效覆盖组成'}
          <p>先核对林地、农田和水体是否混在站点缓冲区内。岸线移动和作物轮作都可能改变年均绿度。</p></div>
      </section>
      <section className="js-card"><header><h3>子流域土壤背景</h3>
        <select aria-label="土壤剖面深度" value={depth} onChange={e=>setDepth(e.target.value)}>{['0-5cm','5-15cm','15-30cm'].map(d=><option key={d}>{d}</option>)}</select></header>
        {!basin?<p>未匹配到所属子流域。</p>:soil.failed?<button onClick={soil.retry}>剖面读取失败，重试</button>:!soil.value?<p role="status">正在读取剖面…</p>:!profile?<p>该深度暂无有效剖面。</p>:<>
          <p>SoilGrids · {basin} · 有效覆盖 {display(profile.coverage*100,1,'%')} · {profile.samples} 个网格</p>
          <table><thead><tr><th>属性</th><th>均值</th><th>P10 至 P90</th></tr></thead><tbody>{soil.value.archive.fields.map(f=>{
            const s=profile.properties[f.field]
            return <tr key={f.field}><td>{f.label} {f.unit==='pH'?'':f.unit}</td><td>{display(s?.mean,2)}</td><td>{s?display(s.p10,2)+' – '+display(s.p90,2):'—'}</td></tr>
          })}</tbody></table><p>分位数描述子流域内的空间分布。本站根区水分需要实测。</p></>}
      </section>
    </div>
    <div className="js-note">年均温 {display(before.temp,2,' °C')} → {display(now.temp,2,' °C')}。气候格点与植被缓冲区空间尺度不同，核查时应同时查看降雨时段、坡向与土地利用变化。</div>
  </>
}

export function StudyReplay({data,climate,settings,years,setDrop,inspect,lossOnly,setLossOnly}:{
  lossOnly:boolean;setLossOnly:(enabled:boolean)=>void
  inspect:(station:Station,end:number,start:number)=>void
  data:Dashboard;climate:StudyClimate;settings:StudySettings;years:number[];setDrop:(drop:number)=>void
}) {
  const theme=useTheme()
  const tests=studyDrops.map(drop=>({drop,...replayStudy(data,climate,{...settings,drop},years)}))
  const result=tests.find(t=>t.drop===settings.drop)!
  const {folds,workload,used,count,joint,simple,common}=result
  const losses=folds.filter(f=>f.included && f.jointHits<f.simpleHits)
  const wins=folds.filter(f=>f.included && f.jointHits>f.simpleHits).length
  const rate=(n:number,total:number)=>total?display(n/total*100,1,'%'):'—'
  const names=(list:typeof folds[number]['joint'])=>list.map(item=>item.name+(item.hit===null?'（缺测）':item.hit?' ✓':'')).join('、') || '—'
  return <>
    <section className="js-card">
      <header><h3>站点资料核查 · 工作量与漏选</h3><span>每年最多 {settings.budget} 站 · 保留空名单</span></header>
      <p>共 {folds.length} 轮。次年 NDVI 相对原基期仍{settings.drop?'下降至少 '+settings.drop:'下降'}的候选共 {workload.full.hits+workload.full.missed} 站次，另有 {workload.unknown} 站次缺少随访。命中率按入选且有随访的站次计算。</p>
      <div className="js-scroll" tabIndex={0}><table aria-label="不同名额使用方式的选站回放">
        <thead><tr><th>选站方式</th><th>有名单轮数</th><th>入选</th><th>有随访</th><th>命中</th><th>漏选</th><th>命中率</th></tr></thead>
        <tbody>{([['增雨且降绿',workload.joint],['仅按降幅 · 与上行逐年等额',workload.simple],['仅按降幅 · 用足可用名额',workload.full]] as const).map(([label,r])=>
          <tr key={label}><th scope="row">{label}</th><td>{r.rounds} / {folds.length}</td><td>{r.selected}</td><td>{r.observed}</td><td>{r.hits}</td><td>{r.missed}</td><td>{rate(r.hits,r.observed)}</td></tr>)}</tbody>
      </table></div>
      <p>仅按降幅用足名额，相对逐年等额多查 {workload.full.selected-workload.simple.selected} 站次，多命中 {workload.full.hits-workload.simple.hits} 站次。当前档案未还原历史发布延迟。命中不代表连续下降或实地林损，也不能据此判断单位工时效率。</p>
    </section>
    <section className="js-card js-body">
      <span className="js-kicker">历史回放 · 同年等额对照 · 五年新低未纳入本项检验</span>
      <h3>{!count?'没有可比较的历史轮次':joint===simple?'两种方法命中站次相同':'加入降水条件后，次年仍低于基期的站次'+(joint>simple?'多':'少')+'了 '+Math.abs(joint-simple)+' 次'}</h3>
      <p>在截至 {settings.year} 年的档案中，逐年按 {settings.year-settings.base} 年间隔回看。先排两张名单，再读取次年绿度。命中指次年 NDVI 相比原基期仍{settings.drop?'下降至少 '+settings.drop:'下降'}。</p>
      <p>每轮按联合组实际入选数分配相同名额。两组均按降幅从大到小选站，同值按站点 ID 排序。所选任一站缺次年值则整轮不计。</p>
      <div className="js-outcome">
        <div><span>增雨且降绿</span><b>{joint} / {count}</b><span>{rate(joint,count)}</span></div>
        <div><span>仅按绿度降幅</span><b>{simple} / {count}</b><span>{rate(simple,count)}</span></div>
        <div><span>可比较轮次</span><b>{used} / {folds.length}</b><span>共用 {common} 站次</span></div>
      </div>
      <p>这项比较只能检验次年遥感表现。重复站点、重叠名单及事后气候修订会影响结果，不能用于宣称独立预测精度或修复效果。</p>
    </section>
    <div className="js-pair js-results">
      <section className="js-card"><header><h3>加入降水后，命中率的变化</h3><span>提高 {wins} 轮 · 持平 {used-wins-losses.length} 轮 · 降低 {losses.length} 轮</span></header>
        {count?<StudyChart label="增雨且降绿减去仅按降幅，逐年命中率差值（百分点），n 为每组站数" option={annualGapChart(folds,theme)}/>:<p className="js-empty">请扩大站点范围或延后研究年。</p>}
      </section>
      <section className="js-card"><header><h3>降幅敏感性</h3><span>点击降幅切换</span></header>
        <table><thead><tr><th>最小降幅</th><th>联合命中</th><th>仅降幅</th><th>轮次</th></tr></thead>
        <tbody>{tests.map(t=><tr key={t.drop} aria-selected={t.drop===settings.drop}><td><button aria-pressed={t.drop===settings.drop} onClick={()=>setDrop(t.drop)}>{t.drop?t.drop.toFixed(2):'任意下降'}</button></td>
          <td>{t.joint} / {t.count}</td><td>{t.simple} / {t.count}</td><td>{t.used}</td></tr>)}</tbody></table>
        <p>不同降幅下可比较的年份、站次会变化。筛选值为探索性设定。</p>
      </section>
    </div>
    <section className="js-card"><header><h3>逐轮选站与次年结果</h3><button aria-pressed={lossOnly} onClick={()=>setLossOnly(!lossOnly)}>只看加降水后命中变少的年份 · {losses.length}</button></header>
      <p>✓ 表示次年仍达到下降条件。点击最右列的站名，回看当年证据。{lossOnly && !losses.length?'当前范围没有命中变少的年份。':''}</p>
      <div className="js-scroll" tabIndex={0}><table><thead><tr><th>基期 → 选站年</th><th>候选 / 命中 / 缺测</th><th>用足名额</th><th>增雨且降绿</th><th>仅按降幅 · 等额</th><th>等额比较</th><th>等额中联合筛选漏选</th></tr></thead>
        <tbody>{(lossOnly?losses:folds).slice().reverse().map(f=><tr key={f.year}><td>{f.base} → {f.year}</td><td>{f.candidates.length} / {f.possible} / {f.unknown}</td><td>{names(f.full)}</td><td>{names(f.joint)}</td><td>{names(f.simple)}</td>
          <td>{f.missing?'次年缺测':!f.valid?'无可比站点':!f.included?'无联合候选':f.jointHits+' 比 '+f.simpleHits}</td><td>{f.included && f.simple.filter(s=>s.hit && !f.joint.some(j=>j.id===s.id)).map(s=><button key={s.id} data-fold={[f.base,f.year,s.id].join('.')} onClick={()=>inspect(data.stations.find(row=>row.id===s.id)!,f.year,f.base)}>{s.name} ↗</button>)}</td></tr>)}</tbody>
      </table></div>
    </section>
  </>
}

function ReviewEditor({saved,commit}:{saved?:Review;commit:(review:Review)=>boolean}) {
  const [decision,setDecision]=useState<Review['decision']>(saved?.decision ?? '待判读')
  const [note,setNote]=useState(saved?.note ?? '')
  const [message,setMessage]=useState('')
  return <details className="js-review"><summary>{saved?.decision ?? '待判读'}</summary>
    <label>结论<select value={decision} onChange={e=>{setDecision(e.target.value as Review['decision']);setMessage('')}}>
      {decisions.map(d=><option key={d}>{d}</option>)}</select></label>
    <label>依据<input value={note} maxLength={500} placeholder="影像日期、编号和理由" onChange={e=>{setNote(e.target.value);setMessage('')}}/></label>
    <button onClick={()=>{
      if(decision!=='待判读' && !note.trim()){setMessage('请填写判读依据');return}
      setMessage(commit({decision,note:note.trim(),updated:new Date().toISOString()})?'已保存到本机':'保存失败，请检查浏览器存储')
    }}>保存判读</button><p role="status">{message}</p>
  </details>
}
export function FieldPlan({screen,settings,revision,inspect,upload,plan,setPlan}:{
  plan:Plan;setPlan:(plan:Plan)=>void
  screen:Screen;settings:StudySettings;revision:number;inspect:(station:Station)=>void;upload:()=>void
}) {
  const method=plans[plan]
  const list=shortlist(screen,plan).slice(0,settings.budget)
  const field=useArchive<FieldState>('/api/field-data')
  const records=field.value?.imports.flatMap(batch=>batch.records)
  const [,refresh]=useState(0)
  const reviewKey=(id:string)=>'jinsha-review-v2:'+fieldId(id,settings,revision)
  const reviews:Record<string,Review>={}
  let unavailable=false
  for(const {station} of list) {
    try {
      const saved=localStorage.getItem(reviewKey(station.id))
      if(!saved)continue
      const record=JSON.parse(saved)
      if(decisions.includes(record?.decision) && typeof record.note==='string' && typeof record.updated==='string')reviews[station.id]=record
      else unavailable=true
    } catch {unavailable=true}
  }
  const commit=(id:string,review:Review)=>{
    try {localStorage.setItem(reviewKey(id),JSON.stringify(review));refresh(n=>n+1);return true}
    catch {return false}
  }
  const visits=list.filter(({station})=>!['补充影像','暂缓外业'].includes(reviews[station.id]?.decision))
  const save=(template:boolean)=>downloadText('金沙江-'+settings.year+'-'+method+(template?'-观测回填.csv':'-外业核查单.csv'),
    template?fieldTemplate(visits,settings,revision):planCsv(list,settings,revision,method,reviews),'text/csv;charset=utf-8')
  return <>
    <section className="js-card">
      <header><h3>拟核查站点 · {list.length} 站</h3><div className="js-switch">
        {(Object.keys(plans) as Plan[]).map(key=><button key={key} aria-pressed={plan===key} onClick={()=>setPlan(key)}>{plans[key]}</button>)}</div></header>
      <p>{plan==='low'?'按低于此前连续五年最低值的幅度排序，独立于降幅门槛和历史对照。':'按降幅从大到小选站，候选不足时保留空额。'}点击“待判读”填写影像依据。判读仅保存在此浏览器，导出核查单可留档。</p>
      {unavailable && <p role="alert">无法读取本机判读记录。请检查浏览器存储，确认记录后再导出。</p>}
      {list.length?<div className="js-scroll js-field-plan" tabIndex={0} aria-label="拟核查站点"><table><thead><tr><th>站点</th><th>Δ降水 mm</th><th>ΔNDVI</th><th>距前五年最低值</th><th>影像判读</th><th>同号非空记录</th><th>核查</th></tr></thead>
        <tbody>{list.map(row=>{
          const id=fieldId(row.station.id,settings,revision)
          const hits=records?.filter(item=>item.recordId===id && item.name===row.station.name && item.value!==null && item.kind==='sensor' && ['ndvi','soil_moisture'].includes(item.variable))
          return <tr key={id}><td>{row.station.name}</td>
            <td><small aria-hidden="true">Δ降水 mm</small>{change(row.rain,1)}</td>
            <td><small aria-hidden="true">ΔNDVI</small>{change(row.ndvi,4)}</td>
            <td><small aria-hidden="true">距前五年最低</small>{change(row.gap,4)}</td>
            <td className="js-field-decision"><small aria-hidden="true">影像判读</small><ReviewEditor saved={reviews[row.station.id]} commit={review=>commit(row.station.id,review)}/></td>
            <td className="js-field-hits"><small aria-hidden="true">同号非空记录</small>{hits?.length?<details><summary>{hits.length} 条待核查</summary>{hits.map((h,i)=><p key={i}>{h.variable==='ndvi'?'NDVI':'土壤湿度'} {h.value}{h.unit==='1'?'':h.unit} · {h.observedAt} · {h.source}</p>)}</details>:hits?'待采集':field.failed?'未能读取':'读取中'}</td>
            <td><button onClick={()=>inspect(row.station)}>查证据</button></td></tr>
        })}</tbody></table></div>:<p className="js-empty">没有符合当前条件的站点。可以调整范围或选站方式。</p>}
      <p aria-live="polite">核查单保留全部 {list.length} 站。回填模板含 {visits.length} 站，已排除补充影像或暂缓外业的 {list.length-visits.length} 站。待判读站点出发前须复核。</p>
      <div className="js-actions js-body"><button className="js-main" disabled={!list.length || unavailable} onClick={()=>save(false)}><Download/>导出外业核查单</button>
        <button disabled={!visits.length || unavailable} onClick={()=>save(true)}><Download/>下载观测回填模板</button>
        <button onClick={upload}><Upload/>导入现场资料</button><button onClick={field.retry}>{field.failed?'重新读取':'刷新记录'}</button></div>
    </section>
    <div className="js-grid">
      <section className="js-card js-body"><span className="js-kicker">实践 01 · 遥感复核</span><h3>先排查影像和用地变化</h3>
        <p>遥感人员核对同物候期的有效像元、云影、地形阴影、林窗与耕作变化。库区先核对岸线，再圈定稳定陆地。</p>
        <p>将原影像编号、日期、共同掩膜和疑点写入核查单。没有可比影像时登记待补，单景预览不能代替两期验证。</p>
      </section>
      <section className="js-card js-body"><span className="js-kicker">实践 02 · 样地复测</span><h3>核实水分和群落更新</h3>
        <p>外业人员先确认植被类型。在相近海拔、坡向和用地背景下配对参照样地，同期测表层与根区水分、冠层状态、幼苗更新，旱雨季复访。</p>
        <p>回填模板支持点位 NDVI 和土壤湿度。填入真实坐标、带时区时间、值与来源，土层深度写入来源。样方、物种和更新记录另附核查单。</p>
      </section>
    </div>
    <p className="js-note">保留模板的记录号和站名。任务号关联站点、时段、降幅、名额与气候版本，同一站可被两种方案共用。导入后按编号找回人工记录，位置与独立性仍待核对，记录不会改变年度结论。</p>
  </>
}
const references=[
  ['国家政策','《中华人民共和国长江保护法》第八、九条','资源调查与监测信息共享为跨部门核查提供依据。保留空间范围、观测年份和来源，便于复核。','https://www.mee.gov.cn/ywgz/fgbz/fl/202012/t20201227_814985.shtml'],
  ['地方政策','云南省干热河谷生态带建设林草实施方案','云南干热河谷强调以水定绿和适地配置。先确认政策适用区和天然植被类型，不将该方案套用到整个流域。','https://www.forestry.gov.cn/lyj/1/dfdt/20260804/683101.html'],
  ['国家自然科学基金 · 校方列为结题','云南大学 · 夏既胜 · 42061038','2021–2024 年研究金沙江云南段林窗演变和生态效应。复核绿度下降时，应区分局部冠层缺口与大范围植被变化。','https://nrrsm.srees.ynu.edu.cn/page/article/kxyj/yjxm.html'],
  ['国家自然科学基金 · 校方列为结题','湖北工业大学 · 江维薇 · 2022–2024','梯级水库消落带优势植物演变已有专项研究。本站将岸线和水淹时段列为库区复核项，避免把出露差异当作林地变化。','https://cae.hbut.edu.cn/info/1748/8242.htm'],
  ['基金立项','西南林业大学 · 李亦然，2024','灌木截留降雨的多尺度研究提示我们，年降水量不能直接替代到达根区的水量。','https://stbc.swfu.edu.cn/kxyj/kyxm.htm'],
  ['基金立项','成都信息工程大学 · 李沁汶，2023','云雾凝结与土壤补水研究提出了另一种可能的水分来源，本站尚未监测这项过程。','https://rjgcxy.cuit.edu.cn/info/1027/3273.htm'],
  ['基金资助论文','植物多样性与立地环境 · 31670613','金沙江干热河谷 47 个样地的研究涉及海拔、坡向与植被类型。设计对照样地时需匹配立地条件。','https://zlxb.zafu.edu.cn/article/doi/10.11833/j.issn.2095-0756.20210572'],
  ['遥感研究','金沙江干热河谷植被对降水的响应 · Journal of Hydrology','既有研究已讨论多尺度滞后与累积效应。年度筛选后，需用逐月降水、同季影像检验替代解释。','https://www.sciencedirect.com/science/article/pii/S0022169425009436'],
  ['水分研究','金沙江干热河谷银合欢人工林的土壤水分变化特征','研究区土壤含水量随季节和土层深度而异。实地记录需标注深度和日期，不把单一林分结论外推到全域。','https://rdswxb.hainanu.edu.cn/cn/article/doi/10.15886/j.cnki.rdswxb.2018.01.008'],
  ['库区实践','白鹤滩库区消落带恢复试验 · 42407108','水淹和出露期环境都会影响岸带植被。识别变化时应先剔除非稳定陆地。','https://www.rmcjzz.cjw.cn/article/doi/10.16232/j.cnki.1001-4179.2026.02.010']
]
export function StudySources({start}:{start:()=>void}) {
  const [query,setQuery]=useState('')
  const filtered=references.filter(row=>row.slice(0,3).join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <section className="js-card js-body"><span className="js-kicker">本项目 · 可检验的科学问题</span>
      <h3>有限外业名额下，加入降水条件能否找到更多次年绿度仍偏低的站点？</h3>
      <p>一个可能的机制是降雨增加却未补给根区。另一些解释包括降雨季节错位、物候变化、耕作和库岸淹没。先以次年绿度检验选站价值，再通过匹配样地核对水分与更新。</p>
      <p>若联合组命中不多于仅按降幅组，当前档案就不支持以该条件提高命中数。增雨筛选仍可用于选择机制调查案例。</p>
      <div className="js-actions"><button className="js-main" onClick={start}>用本站档案检验</button>
        <a href="https://kd.nsfc.cn/finalSearchList?s=%E9%87%91%E6%B2%99%E6%B1%9F" target="_blank" rel="noreferrer">基金委 · 金沙江结题检索 <ArrowUpRight/></a></div>
    </section>
    <div className="js-note"><span>外部资料 {filtered.length} 条 · 立项信息与论文分别标注。检索入口供查重，未完成全部结题项目核对。</span>
      <input type="search" aria-label="搜索政策与研究" placeholder="标题、作者、基金号或关键词" value={query} onChange={e=>setQuery(e.target.value)}/></div>
    <div className="js-grid">{filtered.map(([type,title,note,href])=>
      <article key={href} className="js-card js-body"><span className="js-kicker">{type}</span>
        <h3><a href={href} rel="noreferrer" target="_blank">{title} <ArrowUpRight/></a></h3><p>{note}</p></article>)}</div>
    {!filtered.length && <p className="js-empty">本页资料中无匹配结果。可尝试“降水”“坡向”或清空搜索。</p>}
  </>
}
