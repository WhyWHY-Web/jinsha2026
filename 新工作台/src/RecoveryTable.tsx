import {assessmentDigest} from '../server/assessment-integrity.ts'
import {recoveryEvidence,saveRun,type RecoveryPacket} from './saved-runs'
import {useEffect,useMemo,useState} from 'react'
import {ArrowDown,ArrowUp,ArrowUpDown,Download,Search} from 'lucide-react'
import {filterQuery,forestNames} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import type {Filter,ResultCell} from '../server/recovery-types.ts'
import type {StudyView} from './recovery-view.ts'
import {dateLabel,display,deltaLabel,message,path,readRecovery,type Context} from './recovery-data.ts'
import {studyLink} from './recovery-report'
import {confirmText} from './RecoveryEvidence'
type Sort=NonNullable<StudyView['sort']>
export function download(name:string,text:string,mime:string){
  const url=URL.createObjectURL(new Blob([text],{type:mime+';charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url),3000)
}
export function csv(values:unknown[][]){
  return '\uFEFF'+values.map(row=>row.map(v=>{
    const str=String(v??'')
    return '"'+(typeof v==='string'&&/^\s*[=+@-]/.test(str)?"'":'')+str.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
export function exportCells(cx:Context){
  const {visible,totals,selection,info,frame}=cx
  return csv([['运行号','筛选指纹','样区','偏干事件','指标','当期起日','纳入数','可判数','持续下降数','确认数','林格','经度','纬度','海拔 m',
    '坡度 °','方向 °','方向一致度','坡向','林型','黏粒 %','匹配土点','土点距离 m','雨格','本期有效子格','本期观测','同季参照','本期偏差',
    '事件可判期数','完整事件期数','中位偏差','持续下降确认位置','回升确认期','回升确认日期','实际随访期数','随访缺测期数','最后有效期','结局'],
    ...visible.map(c=>[info.runId,selection,info.name,info.spec.eventId,info.spec.index,info.frames[frame].start,totals.included,
      totals.judged,totals.declined,totals.confirmed,c.id,c.lon,c.lat,c.z,c.slope,c.aspect,c.dirR,c.face,forestNames[c.forestType],
      c.clay,c.soilId,c.soilM,c.rainId,c.validity[frame],c.level[frame],c.base[frame],c.delta[frame],c.valid,c.total,c.impact,c.decline,c.confirm,
      c.confirm?dateLabel(info.frames.find(p=>p.step===c.confirm)!):null,c.followed,c.missing,c.lastValid,statusNames[c.status]])])
}
export function ExportActions({cx}:{cx:Context}){
  const [notice,set]=useState(''),[busy,wait]=useState(false)
  const name='森林恢复-'+cx.info.name+'-'+cx.info.runId.slice(0,10)
  useEffect(()=>set(''),[cx.selection])
  async function packet(save=false){
    wait(true);set('')
    try{
      const row=await readRecovery<Omit<RecoveryPacket,'view'|'source'|'digest'>>(path(cx.info.runId)+'export?'+filterQuery(cx.view.filter))
      if(row.selection!==cx.selection||row.totals.included!==cx.visible.length)throw Error('导出版本与当前筛选不符')
      const {review:_privateVisit,warning:_warning,...view}=cx.view
      const bundle={...row,view,source:studyLink(cx)}
      const data={...bundle,digest:await assessmentDigest(bundle)}
      if(save){await saveRun(recoveryEvidence(data));set('已保存只读副本，可在成果中心复核。')}
      else download(name+'.json',JSON.stringify(data,null,2),'application/json')
    }catch(error){set(message(error).message)}
    finally{wait(false)}
  }
  return <div className="rg-export"><button onClick={()=>download(name+'.csv',exportCells(cx),'text/csv')} disabled={!cx.visible.length}>
    <Download/>林格 CSV</button><button disabled={busy} onClick={()=>void packet()}>{busy?'导出中…':'复算包 JSON'}</button>
    {cx.view.page==='report'&&<button disabled={busy} onClick={()=>void packet(true)}>保存到成果中心</button>}
    {notice&&<span role="status">{notice}</span>}</div>
}
export function GridTable({cx}:{cx:Context}){
  const {view,visible,frame,change,selected,info}=cx
  const sort=view.sort??'id'
  const ordered=useMemo(()=>[...visible].sort((a,b)=>{
    const x=a[sort],y=b[sort]
    if(x==null||y==null)return x==null&&y==null?0:x==null?1:-1
    const n=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'zh-CN')
    return n*(view.desc?-1:1)||a.id.localeCompare(b.id)
  }),[sort,view.desc,visible])
  useEffect(()=>{
    const row=document.querySelector<HTMLElement>('.rg-table tr[data-selected=true]')
    const parent=row?.closest<HTMLElement>('.rg-scroll')
    if(row&&parent)parent.scrollTop=Math.max(0,row.offsetTop-75)
  },[selected?.id,sort,view.desc])
  function column(k:Sort,name:string){
    const active=k===sort,Icon=active?(view.desc?ArrowDown:ArrowUp):ArrowUpDown
    return <th aria-sort={active?view.desc?'descending':'ascending':'none'}><button onClick={()=>change({sort:k,desc:active?!view.desc:false})}>{name}<Icon/></button></th>
  }
  function row(c:ResultCell){
    return <tr key={c.id} data-selected={c.id===selected?.id} onClick={()=>cx.choose(c.id,true)}>
      <th scope="row"><button data-return={'table-'+c.id} aria-pressed={c.id===selected?.id}>{c.id}</button></th>
      <td>{display(c.z)}</td><td>{c.face}</td><td>{display(c.clay,1)}</td><td>{c.rainId}</td><td>{c.valid}/{c.total}</td>
      <td>{deltaLabel(c.delta[frame])}</td><td>{c.impact===null?'不可判':deltaLabel(c.impact)}</td><td>{statusNames[c.status]}</td>
      <td title={confirmText(c,cx)}>{c.confirm?'第 '+c.confirm+' 期':'—'}</td><td>{forestNames[c.forestType]}</td>
      <td>{c.soilId??'未匹配'}</td><td>{display(c.soilM)}</td>
    </tr>
  }
  const patch=(filter:Partial<Filter>)=>change({filter:{...view.filter,...filter},cell:undefined})
  return <section className="rg-surface rg-table" aria-label="林格明细">
    <header><h2>林格明细 <small>{visible.length} 格 · {info.frames[frame].start}</small></h2>
      <label className="rg-search"><Search/><input type="search" aria-label="按格号筛选" placeholder="查找格号" value={view.filter.search??''} maxLength={6}
        onChange={e=>patch({search:e.target.value.toUpperCase().replace(/[^RC\d]/g,'')||undefined})}/></label>
      <select aria-label="林型" value={view.filter.forestType??''} onChange={e=>patch({forestType:+e.target.value||undefined})}>
        <option value="">全部林型</option>{forestNames.slice(1).map((name,i)=><option key={name} value={i+1}>{name}</option>)}</select>
      <ExportActions cx={cx}/>
    </header>
    {ordered.length?<div className="rg-scroll" tabIndex={0} aria-label="林格明细，可横向滚动"><table>
      <thead><tr>{column('id','林格')}{column('z','海拔 m')}{column('face','坡向')}{column('clay','黏粒 %')}{column('rainId','雨格')}
        <th>事件可判</th><th>本期偏差</th>{column('impact','中位偏差')}{column('status','结局')}{column('confirm','确认时间')}
        <th>林型</th><th>土点</th><th>距离 m</th></tr></thead><tbody>{ordered.map(row)}</tbody></table></div>:
      <p className="rg-explain">当前筛选为 0 格，没有可列出的记录。</p>}
  </section>
}
