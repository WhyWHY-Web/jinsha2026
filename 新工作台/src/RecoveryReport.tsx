import {useState} from 'react'
import {ChartNoAxesCombined,Database,Download,FileCheck2,History} from 'lucide-react'
import {limitations,qaNames,rainRules} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {RunInfo,Totals} from '../server/recovery-types.ts'
import {display,eventText,message,stageNote,type Context} from './recovery-data.ts'
import {verifyRecovery} from '../server/evidence.ts'
import {ExportActions} from './RecoveryTable'
import {methods,pdfReport} from './recovery-report'

export default function RecoveryReport({cx,onData}:{cx:Context;onData:(tab:'algorithms'|'sources')=>void}){
  const {info,totals:t}=cx,{spec,counts,provenance:p}=info
  const [error,set]=useState(''),[busy,wait]=useState(false)
  const [old,restore]=useState<{info:RunInfo;totals:Totals;selection:string}>()
  const submit=async()=>{
    wait(true);set('')
    try{await pdfReport(cx)}catch(e){set(message(e).message)}finally{wait(false)}
  }
  const load=async(file:File)=>{
    set('');restore(undefined)
    try{
      if(file.size>16_000_000)throw Error('请使用本工作台导出的林格复算包。')
      const payload=JSON.parse(await file.text())
      if(!await verifyRecovery(payload))throw Error('复算包内容或摘要未通过校验。')
      restore(payload)
    }catch{set('无法核对复算包。请使用未编辑的研究导出 JSON。')}
  }
  return <div className="rg-studies">
    <section className="rg-surface rg-paper">
      <header><h2>偏干之后，哪些林地恢复得更慢？</h2><div className="rg-export"><ExportActions cx={cx}/>
        <button className="rg-primary" disabled={busy} onClick={()=>void submit()}><Download/>{busy?'整理中…':'研究简报 PDF'}</button></div></header>
      {error&&<p role="alert">{error}</p>}
      <div className="rg-explain"><h3>{stageNote(t)}</h3><p>{limitations(t).join('')}</p></div>
      <h3>筛选过程 <small>各步保留格数，横条按初始 {counts.classified} 格等比例显示</small></h3>
      <div className="rg-flow">{([['分类格',counts.classified],['事前连续林地',counts.forest],['四子格完整',counts.complete],['高程支持充分',counts.candidates],
        ['共同暴露',info.event.candidates],['林地掩膜',info.totals.included],['当前筛选',t.included],['事件可判',t.judged],['持续下降',t.declined],
        ['确认回升',t.confirmed]] as const).map(([k,n])=><div key={k}><small>{k}</small><b>{n}</b>
          <span className="rg-meter" aria-hidden="true"><i style={{width:100*n/counts.classified+'%'}}/></span></div>)}</div>
      <div className="rg-facets">{Object.entries(statusNames).map(([k,v])=><button key={k} onClick={()=>cx.change({filter:{...cx.view.filter,status:k as keyof typeof statusNames},page:'map'},true)}>
        {v} {t.statuses[k as keyof typeof statusNames]}</button>)}</div>
      <p>每个林格只计一次，持续下降后可能遇到再旱、转类或随访不足。非偏干对照、门槛变化、分组支持和缺测上限见历史验证。</p>
      <div className="rg-facets"><button onClick={()=>cx.change({page:'validation'},true)}><ChartNoAxesCombined/>查看反证与敏感性</button>
        <button onClick={()=>cx.change({page:'groups'},true)}>查看分组</button><button onClick={()=>onData('sources')}><Database/>数据管理</button></div>
    </section>
    <section className="rg-surface rg-paper">
      <header><h2>判据与数据版本</h2><span>{rainRules[spec.rain]} · {spec.index} · {qaNames[spec.qa]}</span></header>
      <ol>{methods(cx).map(v=><li key={v}>{v}</li>)}</ol>
      <dl className="rg-meta"><dt>运行号</dt><dd>{info.runId}</dd><dt>筛选指纹</dt><dd>{cx.selection}</dd>
        {info.gitCommit&&<><dt>代码提交</dt><dd>{info.gitCommit}</dd></>}
        <dt>数据 SHA-256</dt><dd>{spec.version}</dd><dt>算法 SHA-256</dt><dd>{info.algorithm}</dd>
        <dt>空间基准</dt><dd>MODIS 正弦投影 · 球半径 6371007.181 m · 地形 EPSG:{p.site.utm}</dd>
        <dt>原生格长</dt><dd>MCD12Q1 {display(p.grid[4],2)} m · MOD13Q1 {display(p.viGrid[4],2)} m · CHIRPS 0.05°</dd>
        <dt>资料校验</dt><dd>{p.batches.length} 批 · {p.checks.map(c=>c.bands).join(' 和 ')} 个波段通过独立单点行列校验</dd>
        <dt>高程 SHA-256</dt><dd>{p.dem}</dd><dt>土点 SHA-256</dt><dd>{p.soil}</dd>
        <dt>复算脚本 SHA-256</dt><dd>{p.script}</dd>
        <dt>输入来源</dt><dd>{p.license}</dd>
        <dt>资料说明</dt><dd><a href="https://modis.ornl.gov/data/modis_webservice.html">ORNL DAAC</a> · CHIRPS 月雨量 {p.rainUrls.map(r=><a key={r.file} href={r.url}>{r.first}{r.last!==r.first?'—'+r.last:''} </a>)} · <a href="https://soilgrids.org/">SoilGrids</a></dd>
      </dl>
      <details><summary>逐批来源、获取时间与校验码</summary>
        <div className="rg-scroll"><table><thead><tr><th>子集请求</th><th>本地保存时间 UTC</th><th>响应 SHA-256</th></tr></thead>
          <tbody>{p.batches.map(b=><tr key={b.file}><th><a href={b.request}>{b.file}</a></th><td>{b.savedAt}</td><td>{b.responseSha256}</td></tr>)}</tbody></table></div>
      </details>
    </section>
    <section className="rg-surface rg-paper"><header><h2><History/> 复核已导出的快照</h2></header>
      <p>文件在本机核对 SHA-256 和当前筛选统计。旧版结果以只读方式展示，载入文件不会更改原始资料。摘要校验只能检测内容变化，无法验证第三方身份。</p>
      <input aria-label="导入复算包" type="file" accept=".json,application/json" onChange={e=>{if(e.target.files?.[0])void load(e.target.files[0])}}/>
      {old&&<div className="rg-explain"><h3><FileCheck2/> 已核对 · {old.info.name} · {eventText(old.info.event)}</h3>
        <p>{old.selection}</p><p>纳入 {old.totals.included} 格 · 可判 {old.totals.judged} 格 · 持续下降 {old.totals.declined} 格 · 回升 {old.totals.confirmed} 格</p>
        <p>{old.info.runId===info.runId?'与当前运行版本相同。':'与当前试验不同，仅查看原始结果。'}{stageNote(old.totals)}</p></div>}
    </section>
  </div>
}
