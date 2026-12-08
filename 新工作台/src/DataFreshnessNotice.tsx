import type { LiveStatus } from '../server/live-types'
import { dateTime,freshnessNames } from './live-state'

export function DataFreshnessNotice({status,version,error,onRefresh}:{status:LiveStatus|null;version?:string;error?:string;onRefresh?:()=>void}) {
  const snapshot=status?.mode==='snapshot'
  return <section className="sheet-card" aria-label="程序版本与资料时效">
    <h3>程序与资料时效{version?' · '+version:''}</h3>
    <p>{status?snapshot?'基础资料随发布更新；数据修正、现场导入和核查可在当前网页完成。刷新网页只核对资料时效。':status.collecting?'服务正在检查来源；各资料以实际观测和抓取时间为准。':'服务按来源周期检查；关闭网页后继续运行，停止服务后采集停止。':'正在读取资料运行方式…'}</p>
    {error && <p role="alert">状态核对失败，以下为最后已取得的信息：{error}</p>}
    <details><summary>查看各来源日期与更新入口（{status?.sources.length ?? 0} 项）</summary><dl>{status?.sources.map(source=><div key={source.id}><dt>{source.label} · {freshnessNames[source.state]}</dt><dd>观测时间 {dateTime(source.observedAt)} · 抓取时间 {dateTime(source.retrievedAt)}{source.validTo?' · 有效至 '+dateTime(source.validTo):''}</dd></div>)}</dl>
    {snapshot?<p>此网址尚未连接在线采集服务；自动采集与新增遥感任务需部署在线后端。当前网页的修正、导入和核查保存在此浏览器，刷新后保留。</p>
      :onRefresh && <button type="button" onClick={onRefresh} disabled={!status || status.collecting}>{status?.collecting?'正在检查来源…':'检查资料更新'}</button>}
    </details></section>
}
