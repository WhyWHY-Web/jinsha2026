const FALLBACK_ENDPOINTS = new Set([
  '/api/dashboard',
  '/api/ecology/options',
  '/api/ecology/assess',
  '/api/monitoring/annual',
  '/api/ecology/history',
  '/api/live/status',
])

type FallbackStation = {
  id: string
  name: string
  zone: string
  metrics: Record<string, number | null>
  grade: string
  riskLevel: string
  cover?: Record<string, number> | null
}

type FallbackBundle = {
  dashboard: {
    stations: Array<{ id: string; zone: string; cover?: Record<string, number> | null }>
    [key: string]: unknown
  }
  options: {
    regions: Array<{ id: string; name: string; kind: string; count: number; stationIds?: string[] }>
    [key: string]: unknown
  }
  assessBaseline2025: {
    scope: { id: string; name: string; kind: string }
    summary: {
      count: number
      eligible: number
      eligibleStationIds?: string[]
      means: Record<string, number> | null
      grades: Record<string, number>
      riskLevels: Record<string, number>
      [key: string]: unknown
    }
    stations: FallbackStation[]
    [key: string]: unknown
  }
  annualNdvi: Record<string, Record<string, number | null>>
  history: {
    frames: Array<{
      year: number
      before: number | null
      sha256: string | null
      points: Array<{ id: string; values: Record<string, number | null>; review: unknown }>
    }>
    [key: string]: unknown
  }
  liveStatus: Record<string, unknown>
}

let installed = false

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Jinsha-Offline-Snapshot': '1',
    },
  })
}

function markOfflineSnapshot() {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.jinshaOfflineSnapshot = '1'
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jinsha-offline-snapshot', { detail: true }))
  }
}

function buildAssessPayload(snapshot: FallbackBundle, params: URLSearchParams) {
  const base = snapshot.assessBaseline2025
  const scope = params.get('scope') || 'basin'
  if (scope === 'basin') return base

  const region = snapshot.options.regions.find(item => item.id === scope)
  let ids: Set<string> | null = null
  let scopeObj = base.scope

  if (scope.startsWith('station:')) {
    const id = scope.slice('station:'.length)
    const found = base.stations.find(row => row.id === id)
    if (found) {
      ids = new Set([id])
      scopeObj = { id: scope, name: found.name, kind: 'station' }
    }
  } else if (scope === 'stations') {
    const requested = (params.get('stationIds') || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    if (requested.length) {
      ids = new Set(requested)
      scopeObj = { id: scope, name: '已选站点集合', kind: 'stations' }
    }
  } else if (scope.startsWith('zone:')) {
    const zone = scope.slice('zone:'.length)
    ids = new Set(base.stations.filter(row => row.zone === zone).map(row => row.id))
    scopeObj = { id: scope, name: zone, kind: 'zone' }
  } else if (region?.stationIds?.length) {
    ids = new Set(region.stationIds)
    scopeObj = { id: region.id, name: region.name, kind: region.kind }
  }

  if (!ids) return base
  const filtered = base.stations.filter(row => ids.has(row.id))
  if (!filtered.length) return base

  const metricKeys = Object.keys(filtered[0].metrics)
  const means = Object.fromEntries(
    metricKeys.map(key => {
      const vals = filtered.map(row => row.metrics[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      return [key, vals.length ? Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(4)) : 0]
    })
  )
  const grades: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 }
  const riskLevels: Record<string, number> = { 高: 0, 中: 0, 低: 0 }
  for (const row of filtered) {
    if (row.grade in grades) grades[row.grade] += 1
    if (row.riskLevel in riskLevels) riskLevels[row.riskLevel] += 1
  }
  return {
    ...base,
    scope: scopeObj,
    stations: filtered,
    summary: {
      ...base.summary,
      count: filtered.length,
      eligible: filtered.length,
      eligibleStationIds: filtered.map(row => row.id),
      means,
      grades,
      riskLevels,
    },
  }
}

function buildAnnualPayload(snapshot: FallbackBundle, params: URLSearchParams) {
  const metric = params.get('metric') || 'ndvi'
  const yearParam = Number(params.get('year'))
  const year = Number.isInteger(yearParam) ? yearParam : 2025

  if (metric === 'ndvi' && Object.hasOwn(snapshot.annualNdvi, String(year))) {
    return {
      year,
      metric,
      values: snapshot.annualNdvi[String(year)],
      source: 'MODIS MOD13Q1 · 站点缓冲区（离线快照）',
    }
  }

  if (metric === 'forest') {
    const values = Object.fromEntries(
      snapshot.dashboard.stations.map(station => {
        const raw = station.cover?.['林地']
        const pct = typeof raw === 'number' && Number.isFinite(raw) ? (raw <= 1 ? raw * 100 : raw) : null
        return [station.id, pct]
      })
    )
    return {
      year,
      metric,
      values,
      source: '站点土地覆盖台账 · 固定背景（离线快照）',
    }
  }

  const frame = snapshot.history.frames.find(f => f.year === year) ?? snapshot.history.frames.at(-1)
  const field = metric === 'temperature' ? 'temp' : metric === 'precipitation' ? 'precip' : metric
  const values = Object.fromEntries(
    (frame?.points ?? []).map(point => [
      point.id,
      typeof point.values[field] === 'number' && Number.isFinite(point.values[field]) ? point.values[field] : null,
    ])
  )
  return {
    year,
    metric,
    values,
    source: '离线快照 · 20 站基准档案',
  }
}

function buildHistoryPayload(snapshot: FallbackBundle, params: URLSearchParams) {
  const baseParam = params.get('baseYear')
  if (!baseParam || !/^\d{4}$/.test(baseParam)) return snapshot.history
  const base = Number(baseParam)
  return {
    ...snapshot.history,
    frames: snapshot.history.frames.map(frame => ({
      ...frame,
      before: base,
    })),
  }
}

async function resolveFallback(pathname: string, params: URLSearchParams): Promise<unknown> {
  const snapshot = (await import('./data/station-snapshot-fallback.json', { with: { type: 'json' } })).default as unknown as FallbackBundle
  switch (pathname) {
    case '/api/dashboard':
      return snapshot.dashboard
    case '/api/ecology/options':
      return snapshot.options
    case '/api/ecology/assess':
      return buildAssessPayload(snapshot, params)
    case '/api/monitoring/annual':
      return buildAnnualPayload(snapshot, params)
    case '/api/ecology/history':
      return buildHistoryPayload(snapshot, params)
    case '/api/live/status':
      return { ...snapshot.liveStatus, asOf: new Date().toISOString() }
    default:
      return null
  }
}

function isCallerAbort(error: unknown, signal?: AbortSignal | null) {
  if (!signal?.aborted) return false
  if (signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') return false
  return error instanceof DOMException && error.name === 'AbortError'
}

export function installStationFallback() {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return
  installed = true
  const previousFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (method !== 'GET') return previousFetch(input, init)

    let url: URL
    try {
      url = new URL(input instanceof Request ? input.url : input, document.baseURI)
    } catch {
      return previousFetch(input, init)
    }

    if (url.origin !== location.origin || !FALLBACK_ENDPOINTS.has(url.pathname)) {
      return previousFetch(input, init)
    }

    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)

    try {
      const response = await previousFetch(input, init)
      if (response.status >= 500) {
        const payload = await resolveFallback(url.pathname, url.searchParams)
        if (payload !== null) {
          markOfflineSnapshot()
          return jsonResponse(payload)
        }
      }
      return response
    } catch (error) {
      if (isCallerAbort(error, signal)) throw error
      const payload = await resolveFallback(url.pathname, url.searchParams)
      if (payload !== null) {
        markOfflineSnapshot()
        return jsonResponse(payload)
      }
      throw error
    }
  }
}
