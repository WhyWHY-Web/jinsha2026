import type { LiveStatus } from '../server/live-types'
import { dateTime,freshnessNames } from './live-state'

export function DataFreshnessNotice({status,version,error,onRefresh}:{status:LiveStatus|null;version?:string;error?:string;onRefresh?:()=>void}) {
  const snapshot=status?.mode==='snapshot'
  return <section className="sheet-card" aria-label="程序版本与资料时效">
    <h3>程序与资料时效{version?' · '+version:''}</h3>
    <p>{status?snapshot?'公开只读快照；资料随重新导出与发布更新。刷新网页只重新核对时效，不会采集新资料。':status.collecting?'本机服务正在检查来源；各资料以实际观测和抓取时间为准。':'本机服务按来源周期检查；关闭网页后服务可继续，退出服务或关闭电脑后采集停止。':'正在读取资料运行方式…'}</p>
    {error && <p role="alert">状态核对失败，以下为最后已取得的信息：{error}</p>}
    <details><summary>查看各来源日期与更新入口（{status?.sources.length ?? 0} 项）</summary><dl>{status?.sources.map(source=><div key={source.id}><dt>{source.label} · {freshnessNames[source.state]}</dt><dd>观测时间 {dateTime(source.observedAt)} · 抓取时间 {dateTime(source.retrievedAt)}{source.validTo?' · 有效至 '+dateTime(source.validTo):''}</dd></div>)}</dl>
    {snapshot?<p>需要新增采集或修订资料时，请打开本机「金沙江研究启动台」，在数据管理检查更新；公开站需重新发布后才包含新资料。<a href="https://github.com/WhyWHY-Web/jinsha2026/releases/latest" target="_blank" rel="noreferrer">软件下载与版本说明</a></p>
      :onRefresh && <button type="button" onClick={onRefresh} disabled={!status || status.collecting}>{status?.collecting?'正在检查来源…':'检查资料更新'}</button>}
    </details></section>
}
