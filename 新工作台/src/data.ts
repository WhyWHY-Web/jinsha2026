export type Scene = 'dashboard' | 'overview' | 'ecology' | 'vegetation' | 'water' | 'engineering' | 'dispatch' | 'flood' | 'quality' | 'emergency' | 'warning' | 'data' | 'forecast' | 'methods' | 'results'
export type Metric = 'ndvi' | 'temperature' | 'precipitation' | 'evapotranspiration' | 'discharge'

export interface MapLocation {
  id: string
  name: string
  lon: number
  lat: number
}

export interface StationMark {
  reading?: string
  color?: string
  priority?: number
}

export interface Station {
  id: string
  name: string
  en?: string
  lon: number
  lat: number
  type: string
  zone: string
  elevation: number | null
  temp: number | null
  precip: number | null
  cover: Record<string, number> | null
  assessment?: Record<string, unknown> | null
}
export interface ClimatePoint {
  year: number
  temp: number | null
  precip: number | null
  et: number | null
  samples?: number
  scope?: string
}
export interface Point {
  year: number
  value: number | null
  samples?: number
}
export interface RunoffPoint {
  station: string
  year: number
  mean: number | null
  min: number | null
  max: number | null
}
export interface MonthlyRunoffPoint {
  station: string
  year: number
  month: number
  mean: number | null
  max: number | null
  days?: number | null
}
export interface Dataset {
  id?: string
  name?: string
  label?: string
  source?: string
  count?: number
  records?: number
  rows?: number
  queryable?: boolean
  kind?: string
  startYear?: number
  endYear?: number
  description?: string
  sourceUrl?: string
  licenseUrl?: string
  note?: string
  years?: string | number[]
}
export interface MapConfig {
  bounds: [number, number, number, number]
  terrainUrl: string
  terrainMaxZoom?: number
  modelTerrain?: { url:string; maxZoom:number }
  regionalTerrain?: { url:string; bounds:[number,number,number,number] }
  imageryUrl?: string
  onlineImagery?: { url:string; minZoom:number; maxZoom:number; year:string; resolution:string; attribution:string; licenseUrl:string }
  imageryManifest?: { verified:boolean; note:string }
  fallbackImageUrl: string
  imagerySource?:string
  riverUrl: string
  mainstemProductUrl?: string
  basinUrl: string
  context?: { url: string, bounds: [number,number,number,number] }
  expandedRiverUrl?: string
  expandedRiverBounds?: [number, number, number, number]
}

export interface RseiLayer {
  year: number
  mask:'common'|'annual'
  coverageKm2:number|null
  values: Record<string,number | null>
  coverage: Record<string,number>
}
export interface Dashboard {
  rseiYears?:number[]
  stations: Station[]
  climate: ClimatePoint[]
  ndvi: Point[]
  ndviHistory?: Record<string, Point[]>
  catalog: Dataset[]
  runoffStations?: string[]
  runoff?: RunoffPoint[]
  runoffMonthly?: MonthlyRunoffPoint[]
  map: MapConfig
}
export interface Series {
  metric: Metric
  source?: string
  unit?: string
  data?: Point[]
  points?: Point[]
  values?: Point[]
}
