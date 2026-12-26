import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const directory = fileURLToPath(new URL('../dist/',import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(directory,'.vite/manifest.json'),'utf8'))
const kib = bytes => (bytes/1024).toFixed(1)+' KiB'
const read = file => readFileSync(resolve(directory,file))
function collect(keys) {
  const visited = new Set()
  const code = new Set()
  const assets = new Set()
  function visit(key) {
    if (visited.has(key)) return
    visited.add(key)
    const chunk = manifest[key]
    if (!chunk) throw new Error('构建清单缺少 '+key)
    code.add(chunk.file)
    for (const file of chunk.css ?? []) code.add(file)
    for (const file of chunk.assets ?? []) assets.add(file)
    for (const dependency of chunk.imports ?? []) visit(dependency)
  }
  keys.forEach(visit)
  return {code,assets,visited}
}

function budget(label,files,maximum,compressed=false) {
  const bytes = [...files].reduce((sum,file)=>{
    const contents=read(file)
    return sum+(compressed?gzipSync(contents).length:contents.length)
  },0)
  console.log(`${label} · ${kib(bytes)} / ${maximum} KiB`)
  if (bytes>=maximum*1024) throw new Error(`${label}超过 ${maximum} KiB 预算`)
}

const entries=Object.keys(manifest).filter(key=>manifest[key].isEntry)
const dashboard='src/EcologicalDashboard.tsx', charts='src/DashboardChart.tsx', map='src/TerrainMap.tsx'
const entry=collect(entries)
const kpi=collect([...entries,dashboard])
const full=collect([...entries,dashboard,charts])
if (kpi.visited.has(charts) || kpi.visited.has(map) || [...kpi.code].some(file=>file.includes('vendor-maplibre'))) {
  throw new Error('默认大屏的首批模块包含延迟加载的图表或地图')
}
budget('入口 JS/CSS gzip',entry.code,200,true)
if (entry.visited.has('src/data/station-snapshot-fallback.json') || [...entry.code].some(file=>file.includes('station-snapshot-fallback'))) {
  throw new Error('入口首批模块不得包含离线兜底 JSON')
}
budget('默认大屏首批 JS/CSS gzip',kpi.code,200,true)
budget('默认大屏首批图像与静态资源',kpi.assets,64)
budget('默认大屏图表加载完成后 JS/CSS gzip',full.code,420,true)
const recovery=collect([...entries,...(manifest['src/RecoveryWorkspace.tsx']?['src/RecoveryWorkspace.tsx']:[])])
if(recovery.visited.has(charts)||recovery.visited.has(map))
  throw Error('林格研究首批模块不能包含图表或三维地图')
budget('林格空间证据首批 JS/CSS gzip',recovery.code,200,true)
const meeting=collect([...recovery.visited,...(manifest['src/Meeting.tsx']?['src/Meeting.tsx']:[])])
if(meeting.visited.has('src/ClaimReview.tsx')||meeting.visited.has('src/ledger-workbook.ts')||meeting.visited.has('src/YearExplorer.tsx')||meeting.visited.has(dashboard)||[...meeting.code].some(file=>/echarts|maplibre|jspdf|html2canvas|station-snapshot-fallback/i.test(file)))
  throw Error('会审首页不得提前加载逐句审稿、年度/大屏视图、兜底快照、图表库、三维地图或 PDF 工具')
budget('会审首页含林格地图与随访曲线 JS/CSS gzip',meeting.code,200,true)
const annual=collect([...recovery.visited,'src/YearExplorer.tsx'])
if(annual.visited.has(charts)||annual.visited.has(map)||[...annual.code].some(file=>/echarts|maplibre/i.test(file)))
  throw Error('年度小图不得拉取完整图表库和三维地图')
budget('年度生态地图含趋势图 JS/CSS gzip',annual.code,200,true)
