import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { ecologyHistory } from '../server/assessment-history.ts'
import { archiveAssessment, assessmentInputs, evaluateSnapshot, optionsFor } from '../server/ecology.ts'
import { climateYears, studyNdvi, studyRows, studyWindow } from '../server/study-window.ts'

const workbenchRoot = fileURLToPath(new URL('../', import.meta.url))
const sourceRoot = process.env.JINSHA_WORKBENCH_SOURCE || fileURLToPath(new URL('../../系统/', import.meta.url))
const sourceData = join(sourceRoot, 'data')
const newData = join(workbenchRoot, 'data')
const outputPath = resolve(workbenchRoot, 'src/data/station-snapshot-fallback.json')

const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))

function meanAnnualNdvi(ndvi) {
  const distribution = new Map()
  for (const stationRows of Object.values(ndvi)) {
    for (const [label, value] of stationRows) {
      const year = Number(label)
      if (!Number.isInteger(year) || typeof value !== 'number' || !Number.isFinite(value)) continue
      const group = distribution.get(year) || []
      group.push(value)
      distribution.set(year, group)
    }
  }
  return [...distribution]
    .sort(([a], [b]) => a - b)
    .map(([year, values]) => ({
      year,
      value: Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(4)),
      samples: values.length,
    }))
}

async function buildLiveStatus() {
  const seed = await readJson(join(newData, 'live-seed', 'status.json')).catch(() => null)
  const asOf = new Date().toISOString()
  const rawSources = Array.isArray(seed?.sources)
    ? seed.sources.filter(item => ['forecast', 'ghcn'].includes(item.id))
    : [
        {
          id: 'forecast',
          label: '未来七天气象',
          source: 'Open-Meteo',
          sourceUrl: 'https://open-meteo.com/en/docs',
          kind: '模型预报',
          version: 'v1 / best_match',
          observedAt: null,
          issuedAt: null,
          retrievedAt: null,
          lastSuccessAt: null,
          lastAttemptAt: null,
          nextCheckAt: null,
          staleAfterHours: 12,
          validFrom: null,
          validTo: null,
          state: 'offline',
          detail: '离线快照 · 未连接实时接口',
          coverage: null,
          contentHash: null,
        },
        {
          id: 'ghcn',
          label: '近期气象观测',
          source: 'NOAA GHCN-Daily',
          sourceUrl: 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily',
          kind: '站点观测',
          version: 'GHCN-Daily v3',
          observedAt: null,
          issuedAt: null,
          retrievedAt: null,
          lastSuccessAt: null,
          lastAttemptAt: null,
          nextCheckAt: null,
          staleAfterHours: 72,
          validFrom: null,
          validTo: null,
          state: 'offline',
          detail: '离线快照 · 未连接实时接口',
          coverage: null,
          contentHash: null,
        },
      ]
  return {
    mode: 'snapshot',
    collecting: false,
    asOf,
    sources: rawSources.map(source => ({
      ...source,
      nextCheckAt: null,
      state: 'offline',
      detail: '离线快照 · 当前展示内联 20 站基准数据',
    })),
    history: [],
  }
}

async function main() {
  const [registry, rawClimate, rawNdvi, rawRsei, inputs, history, liveStatus] = await Promise.all([
    readJson(join(sourceData, 'stations.json')),
    readJson(join(sourceData, 'climate_annual.json')),
    readJson(join(sourceData, 'gee', 'annual.json')),
    readJson(join(sourceData, 'rsei', 'rsei_all.json')),
    assessmentInputs(sourceData),
    ecologyHistory(sourceData, new URLSearchParams(), 0, () => ({})),
    buildLiveStatus(),
  ])

  const climate = climateYears(rawClimate)
  const ndviByStation = studyNdvi(rawNdvi.ndvi)
  const rsei = studyRows(rawRsei)

  const stations = registry.stations.map(row => {
    const stationClimate = climate.filter(item => item.station === row.name)
    const average = key => {
      const vals = stationClimate.map(item => item[key]).filter(v => typeof v === 'number' && Number.isFinite(v))
      return vals.length ? Number((vals.reduce((sum, v) => sum + v, 0) / vals.length).toFixed(4)) : null
    }
    return {
      id: row.id,
      name: row.name,
      en: row.en,
      lon: row.lon,
      lat: row.lat,
      type: row.type,
      zone: row.zone,
      elevation: row.elev,
      slope: row.slope,
      temp: average('temp_c'),
      precip: average('precip_mm'),
      cover: row.lc,
      forestCover: row.lc?.['林地'] ?? null,
      assessment: archiveAssessment(row, stationClimate),
      provenance: {
        location: row.coordSrc,
        elevation: row.elevSrc,
        landCover: row.lcSrc,
        climate: `${studyWindow.from}—${studyWindow.to} 年度档案有效均值 · NASA POWER`,
      },
    }
  })

  const basinClimate = climate
    .filter(row => row.station === '流域面平均')
    .sort((a, b) => a.year - b.year)
    .map(row => ({
      year: row.year,
      temp: row.temp_c,
      precip: row.precip_mm,
      et: row.et_mm,
      samples: null,
      scope: '流域面平均',
    }))

  const ndviHistory = Object.fromEntries(
    registry.stations.map(station => [
      station.id,
      (ndviByStation[station.name] || []).flatMap(([year, value]) =>
        value === null ? [] : [{ year: Number(year), value }]
      ),
    ])
  )

  const dashboard = {
    studyWindow,
    stations,
    climate: basinClimate,
    ndvi: meanAnnualNdvi(ndviByStation),
    rseiYears: rsei.map(row => row.year).sort((a, b) => a - b),
    ndviHistory,
    catalog: [],
    map: {
      bounds: [97.6, 25.9, 105.4, 32.5],
      terrainUrl: '/assets/source/terrain/{z}/{x}/{y}.png',
      fallbackImageUrl: '/assets/source/blue-marble.webp',
      riverUrl: '/api/layers/river-network',
      basinUrl: '/api/layers/basin',
      terrainEncoding: 'terrarium',
      terrainZoom: 10,
      terrainMinZoom: 5,
      terrainMaxZoom: 9,
      terrainSize: 256,
      imagerySource: '离线快照',
    },
  }

  const options = optionsFor(inputs)
  const assessBaseline2025 = await evaluateSnapshot(
    inputs,
    new URLSearchParams({ scope: 'basin', year: '2025', scenario: 'baseline' }),
    {},
    {},
    false
  )

  const ndviMapForYear = targetYear =>
    Object.fromEntries(
      registry.stations.map(station => {
        const match = ndviByStation[station.name]?.find(([label]) => Number(label) === targetYear)
        const val = match?.[1]
        return [station.id, typeof val === 'number' && Number.isFinite(val) ? val : null]
      })
    )

  const annualNdvi = {
    '2025': ndviMapForYear(2025),
    '2024': ndviMapForYear(2024),
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    dashboard,
    options,
    assessBaseline2025,
    annualNdvi,
    history,
    liveStatus,
  }

  const text = JSON.stringify(payload)
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, text, 'utf8')
  const gzBytes = gzipSync(text).length
  console.log(
    `Generated ${outputPath}: ${stations.length} stations, ${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB raw, ${(gzBytes / 1024).toFixed(1)} KiB gzip`
  )
}

await main()
