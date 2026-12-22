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
budget('默认大屏首批 JS/CSS gzip',kpi.code,200,true)
budget('默认大屏首批图像与静态资源',kpi.assets,64)
budget('默认大屏图表加载完成后 JS/CSS gzip',full.code,420,true)
const study=collect([...entries,dashboard,'src/StudyWorkspace.tsx'])
if(study.visited.has(charts) || study.visited.has(map))throw new Error('研究首页需延迟加载图表和地图')
budget('研究首页首批 JS/CSS gzip',study.code,200,true)
budget('研究首页图表加载完成后 JS/CSS gzip',collect([...study.visited,'src/StudyCharts.tsx']).code,420,true)

const recovery=collect([...entries,'src/RecoveryWorkspace.tsx'])
if(recovery.visited.has(charts)||recovery.visited.has(map)||recovery.visited.has('src/RecoveryStudies.tsx'))
  throw Error('林格研究首批模块不能包含图表、跨区验证或三维地图')
budget('林格空间证据首批 JS/CSS gzip',recovery.code,200,true)
budget('林格证据图表加载后 JS/CSS gzip',collect([...recovery.visited,'src/RecoveryCharts.tsx']).code,420,true)
const meeting=collect([...recovery.visited,'src/Meeting.tsx'])
if(meeting.visited.has('src/ClaimReview.tsx')||meeting.visited.has('src/ledger-workbook.ts')||[...meeting.code].some(file=>/echarts|maplibre|jspdf|html2canvas/i.test(file)))
  throw Error('会审首页不得提前加载逐句审稿、图表库、三维地图或 PDF 工具')
budget('会审首页含林格地图与随访曲线 JS/CSS gzip',meeting.code,200,true)
const annual=collect([...recovery.visited,'src/YearExplorer.tsx'])
if(annual.visited.has(charts)||annual.visited.has(map)||[...annual.code].some(file=>/echarts|maplibre/i.test(file)))
  throw Error('年度小图不得拉取完整图表库和三维地图')
budget('年度生态地图含趋势图 JS/CSS gzip',annual.code,200,true)
