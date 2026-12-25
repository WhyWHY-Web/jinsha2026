import type { LiveStatus } from '../server/live-types'
import { dateTime,freshnessNames,isPublishedSnapshot,useOfflineSnapshot } from './live-state'

export function DataFreshnessNotice({status,version,error,onRefresh}:{status:LiveStatus|null;version?:string;error?:string;onRefresh?:()=>void}) {
  const offlineSnapshot=useOfflineSnapshot()
  const snapshot=isPublishedSnapshot(status)
  return <section className="sheet-card" aria-label="程序版本与资料时效">
    <h3>程序与资料时效{version?' · '+version:''}</h3>
    {offlineSnapshot?<p role="status">当前显示 <strong>离线快照</strong>，可继续核对 20 站基准数据与评估结论；恢复连接后可重新核对。</p>
      :snapshot?<p>基础资料随发布更新。可在本浏览器修正数据、导入现场资料和核查记录。</p>
      :status?<p>{status.collecting?'服务正在检查来源，请留意实际观测和抓取时间。':'服务按来源周期检查。关闭网页后继续运行，停止服务后采集停止。'}</p>
      :!error && <p>正在读取资料运行方式…</p>}
    {error && !offlineSnapshot && <p role="status">离线快照 · {status?'下方沿用上次取得的来源信息。':'恢复连接后可重新核对，已加载的历史资料仍可查看。'}</p>}
    {status && <details><summary>查看各来源日期与更新入口（{status.sources.length} 项）</summary><dl>{status.sources.map(source=><div key={source.id}><dt>{source.label} · {freshnessNames[source.state]}</dt><dd>观测时间 {dateTime(source.observedAt)} · 抓取时间 {dateTime(source.retrievedAt)}{source.validTo?' · 有效至 '+dateTime(source.validTo):''}</dd></div>)}</dl>
    {snapshot?<p>此网址尚未连接在线采集服务；自动采集与新增遥感任务需部署在线后端。当前网页的修正、导入和核查保存在此浏览器，刷新后保留。</p>
      :onRefresh && <button type="button" onClick={onRefresh} disabled={status.collecting || !!error}>{status.collecting?'正在检查来源…':'检查资料更新'}</button>}
    </details>}</section>
}
