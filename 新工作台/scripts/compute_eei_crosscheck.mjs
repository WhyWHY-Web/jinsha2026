import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { assessmentInputs, evaluateSnapshot, ecologyRseiSeries } from '../server/ecology.ts'
import { studyYears } from '../server/study-window.ts'

const workbenchRoot = fileURLToPath(new URL('../', import.meta.url))
const dataDir = process.env.JINSHA_WORKBENCH_SOURCE
  ? join(process.env.JINSHA_WORKBENCH_SOURCE, 'data')
  : join(workbenchRoot, '..', '系统', 'data')

function pearson(xs, ys) {
  const n = xs.length
  if (n < 3) return { n, r: null, r2: null }
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0, dx2 = 0, dy2 = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my
    num += dx * dy
    dx2 += dx * dx
    dy2 += dy * dy
  }
  if (dx2 <= 0 || dy2 <= 0) return { n, r: null, r2: null }
  const r = num / Math.sqrt(dx2 * dy2)
  return { n, r: Number(r.toFixed(4)), r2: Number((r * r).toFixed(4)) }
}

const inputs = await assessmentInputs(dataDir)

// 1. 站点年度 EEI 与 MODIS MOD13Q1 NDVI 对照 (2015-2025)
const pooledEei = []
const pooledNdvi = []
const annual2025Eei = []
const annual2025Ndvi = []
const stationMeans = []
const perStation = new Map()

for (const year of studyYears) {
  const report = await evaluateSnapshot(inputs, new URLSearchParams({ scope: 'basin', year: String(year), scenario: 'baseline' }), undefined, undefined, true)
  for (const st of report.stations) {
    const eei = st.metrics.eei
    const ndvi = st.ndvi
    if (typeof eei === 'number' && Number.isFinite(eei) && typeof ndvi === 'number' && Number.isFinite(ndvi)) {
      pooledEei.push(eei)
      pooledNdvi.push(ndvi)
      if (year === 2025) {
        annual2025Eei.push(eei)
        annual2025Ndvi.push(ndvi)
      }
      if (!perStation.has(st.id)) perStation.set(st.id, { name: st.name, eei: [], ndvi: [] })
      perStation.get(st.id).eei.push(eei)
      perStation.get(st.id).ndvi.push(ndvi)
    }
  }
}

for (const [id, row] of perStation.entries()) {
  if (row.eei.length) {
    stationMeans.push({
      id,
      name: row.name,
      meanEei: row.eei.reduce((a, b) => a + b, 0) / row.eei.length,
      meanNdvi: row.ndvi.reduce((a, b) => a + b, 0) / row.ndvi.length,
    })
  }
}

// 2. 2015/2020/2025 三期全站均值 EEI 与 Landsat RSEI 共同像元均值对照
const rsei = await ecologyRseiSeries(dataDir, join(workbenchRoot, 'data'))
const rseiEei = []
const rseiVals = []
const rseiYears = []
for (const rec of rsei.values ?? []) {
  if (typeof rec.value === 'number' && Number.isFinite(rec.value)) {
    const report = await evaluateSnapshot(inputs, new URLSearchParams({ scope: 'basin', year: String(rec.year), scenario: 'baseline' }), undefined, undefined, true)
    const meanEei = report.summary.means?.eei
    if (typeof meanEei === 'number' && Number.isFinite(meanEei)) {
      rseiYears.push(rec.year)
      rseiEei.push(meanEei)
      rseiVals.push(rec.value)
    }
  }
}

const out = {
  generatedAt: new Date().toISOString(),
  note: '基于仓库内真实年度档案计算的皮尔逊相关系数 r 与决定系数 R²。仅反映公开遥感/再分析变量间的统计一致性，不替代独立地面样地校准。',
  comparisons: [
    {
      id: 'station-ndvi-pooled',
      label: '全期站年样本：EEI 生态筛查指数 vs MODIS NDVI',
      scope: '20 站 × 2015–2025 年（站点缓冲区尺度）',
      ...pearson(pooledEei, pooledNdvi),
      interpretation: '反映站点植被绿度与经验筛查分在全样本中的线性相关程度。',
    },
    {
      id: 'station-ndvi-2025',
      label: '2025 年横截面：EEI 生态筛查指数 vs MODIS NDVI',
      scope: '20 站（2025 单年站间差异）',
      ...pearson(annual2025Eei, annual2025Ndvi),
      interpretation: '反映单年不同站点间背景条件（林地占比/地形）下 EEI 与绿度分布的一致性。',
    },
    {
      id: 'station-ndvi-means',
      label: '11 年站点均值：EEI 均值 vs MODIS NDVI 均值',
      scope: '20 站多年均值对照',
      ...pearson(stationMeans.map(s => s.meanEei), stationMeans.map(s => s.meanNdvi)),
      interpretation: '反映各站长期平均水平的一致性，消除单年气候波动。',
    },
    {
      id: 'basin-rsei-3period',
      label: '三期时间节点：全站 EEI 均值 vs 全流域 Landsat RSEI（共同有效像元）',
      scope: `${rseiYears.join('/')} 共 ${rseiYears.length} 期`,
      ...pearson(rseiEei, rseiVals),
      interpretation: '仅 3 个时间节点，样本极少且空间支持不同（20 站均值 vs 全流域共同有效像元），仅作参考。',
    },
  ],
}

const targetPath = join(workbenchRoot, 'src', 'data', 'eei-crosscheck.json')
mkdirSync(dirname(targetPath), { recursive: true })
writeFileSync(targetPath, JSON.stringify(out, null, 2) + '\n', 'utf8')
console.log('Written:', targetPath)
console.log(JSON.stringify(out.comparisons, null, 2))
