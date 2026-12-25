export type AmendmentField = 'temperature' | 'precipitation'

export interface AmendmentDraft {
  stationIds: string[]
  field: AmendmentField
  year: number
  value: number
  source: string
  reason: string
}

export interface AmendmentEntry extends AmendmentDraft {
  id: number
  createdAt: string
  reverted: boolean
  revertedAt?:string|null
}

export interface AmendmentHistory {
  revision: number
  entries: AmendmentEntry[]
}

export interface AmendmentPreview {
  revision: number
  previous: { stationId: string; name: string; value: number | null; original?:number|null }[]
  count: number
}

export interface AgentAction {
  type: 'showStation' | 'showAssessment' | 'showData' | 'draftAmendment' | 'openCorrection' | 'refreshData' | 'navigate' | 'setMapView' | 'showGrid' | 'sendToReview' | 'switchScope'
  grid?:{cell:string;frame:number;selection:string;preview?:boolean}
  draft?:string
  switchTarget?:{target:'forest'|'basin';runId?:string;cell?:string;frame?:number;rerunPrompt?:string}
  stationId?: string
  metric?:string
  scope?: string
  year?: number
  field?: AmendmentField
  value?: number
  tab?: 'sources'|'observations'|'remote'|'field'|'algorithms'|'methods'|'history'|'compliance'
  scene?:'dashboard'|'overview'|'ecology'|'forecast'|'results'
  view?:'flat'|'model'|'rivers'|'border'|'online'|'relief'
  enabled?:boolean
  compareYear?:number
  scenario?:string
  bbox?:string
  stationIds?:string
  region?:string
}

export interface AgentStep {id:string;label:string}
export type AgentStudy={year:number;base:number;drop:number;budget:number;plan:string;source:string;revision?:number
  recovery?:{runId?:string;version?:string;metric?:string;selection:string;cell?:string;frame?:number;where:string;page:string;layer:string;groupA?:string;groupB?:string;
    eventSet?:import('../server/recovery-common.ts').EventSet;compareCells?:string[]}}
export interface AgentMapContext {active?:boolean;scene?:string;monitorBlock?:'empty'|'noaa';period?:{scope:'station'|'zone'|'all'};study?:AgentStudy;camera:{lon:number;lat:number;zoom:number}|null;layers:Record<string,boolean>}
export interface AgentFacts {metric:string;unit:string;fromYear:number|null;toYear:number|null;earlier:number|null;current:number|null;delta:number|null;count:number;runId:string;sha256:string}
export interface AgentMetricResult extends AgentFacts {stationId:string;station:string;label:string}

export interface AgentReply {
  answerModel?:string
  answerTokens?:number|null
  aiNotice?:string
  forest?:import('../server/agent-forest-types.ts').ForestBrief
  study?:{tool:string;runId?:string;selection?:string}
  answer: string
  evidence: { label: string; detail: string; url?: string }[]
  mode: 'local' | 'ollama'
  model?:string
  notice?:string
  suggestion?:string
  suggestions?:string[]
  stationIds?:string[]
  checks?:{name:string;reasons:string[]}[]
  action?: AgentAction
  plan?:AgentStep[]
  facts?:AgentFacts
  results?:AgentMetricResult[]
}

export interface AssessmentScope {
  id: string
  name: string
  kind: string
  stationIds?:string[]
  region?:string|null
}

export interface AssessmentRegion extends AssessmentScope {
  count: number
  stationIds?:string[]
}

export interface AssessmentScenario {
  id: string
  name: string
  description: string
  inputRole?:string
}

export interface EcologyMetric {
  id: string
  name: string
  unit: string
  description: string
  inputRole?:string
}

export type MetricValues = Record<string, number | null>

export interface ClimateInputTrace {
  raw:number|null
  originalRecord:{file:string;field?:string;rawField?:string|null;station?:string;stationId?:number|string;year?:number;years?:number[]}
  source:string
  inputVersion:string|null
  method:string
  processed:number|null
  correction:{id:number;value:number;source:string;reason:string;createdAt:string}|null
  correctionValue:number|null
  adopted:number
  modeled:number
  rawToAdoptedDelta?:number|null
  provenance?:{
    stationElevationM:number|null;gridElevationM:number|null;referenceStationElevationM:number
    temperatureCorrectionC:number|null;correctionMethod:string;adoptionReason:string;reviewStatus:string
  }
  archiveComparison?:{file:string;years:number[];version:string|null;value:number|null;delta:number|null}
}

export interface ClimateReconciliation {
  method:string
  sources:{ledger:{file:string;source:string;version:string|null};annual:{file:string;source:string}}
  stations:Record<string,{ledger:NonNullable<ClimateInputTrace['provenance']>;annual:NonNullable<ClimateInputTrace['provenance']>}>
  summary:{paired:number;tempOverOneDegree:number;explained:number;pending:number}
  elevationDiagnosis?:{
    totalOverOneDegree:number;elevationLapsePairs:number;gridMismatchPairs:number;attributedPairs:number;lapseRate:number
    stations:{stationId:string;station:string;pairs:number;registeredElevM:number;monthlyStationElevM:number|null;monthlyGridElevM:number|null;ledgerGridElevM:number|null
      meanTempDeltaC:number;lapseEstimatedC:number|null;residualC:number|null;sharedGridWith:string[];category:string;summary:string;attributed:boolean}[]
    note:string
  }
  records:{stationId:string;station:string;year:number;ledger:{temp:number;precip:number};
    annual:{temp:number;precip:number;rawTemp:number|null;rawPrecip:number|null;version:string|null;source:string};
    delta:{temp:number;precip:number};status:string}[]
  note:string
}

export interface EcologyOptions {
  regions: AssessmentRegion[]
  years: number[]
  scenarios: AssessmentScenario[]
  metricDefinitions: EcologyMetric[]
}

export interface EcologyStation {
  id: string
  name: string
  lat: number
  lon: number
  zone: string
  metrics: MetricValues
  grade: string
  riskLevel: string
  inputs: {
    temp: number
    precip: number
    slope: number
    relief: number
    cover: Record<string, number>
    year: number | null
    climateSource: string
    coverSource: string
    amendedFields: ('temp' | 'precip')[]
    climate?:Record<'temp' | 'precip', ClimateInputTrace>
  }
  baselineMetrics: MetricValues
  eeiContributions?: Record<string,number>
  baselineInputs?: Pick<EcologyStation['inputs'],'temp'|'precip'|'cover'>
  delta: MetricValues
  ndvi: number | null
}

export interface AssessmentReport {
  ok: boolean
  method: string
  scope: AssessmentScope
  year: number | null
  scenario: AssessmentScenario
  summary: {
    spatialSupport:string
    totalBasins:number
    sampledBasins:number
    sampledBasinIds?:string[]
    basinCoverage?:{id:string;projectStationIds:string[];eligibleStationIds:string[];validStationIds:string[];status:string}[]
    count: number
    eligible: number
    eligibleStationIds?:string[]
    means: MetricValues | null
    grades: Record<string,number>
    riskLevels: Record<string,number>
  }
  stations: EcologyStation[]
  metricDefinitions: EcologyMetric[]
  quality: {
    review?:import('../server/assessment-review.ts').AssessmentReview
    notes: string[]
    missingStations: string[]
    anomalies: {
      stationId: string
      station: string
      field: string
      name: string
      unit: string
      value: number
      reference: number
      z: number
      relativePct: number
      nearestKm: number
      elevationDifferenceM:number
      referenceInsufficient:boolean
      level: string
      note: string
    }[]
  }
  comparison: {
    sampledBasinIds?:string[]
    year: number
    count: number
    means: MetricValues | null
    delta: MetricValues | null
    currentMeans:MetricValues | null
    failureReason?:string|null
    stations?:{id:string;current:MetricValues;earlier:MetricValues;delta?:MetricValues;inputs?:Pick<EcologyStation['inputs'],'temp'|'precip'|'climate'>}[]
  } | null
  scenarioMatrix?: (AssessmentScenario & {means:MetricValues|null;delta:MetricValues|null})[]
  run:{
    id:string;sha256:string;generatedAt:string
    parameters:{scope:string;bbox:number[]|null;year:number|null;compareYear:number|null;scenario:string;stationIds?:string[];region?:string|null}
    hashScope:string;hashVersion?:number
  }
  modelCard:{version:string;purpose:string;eeiRange:string;formula:string;gradeBasis:string;spatialSupport:string;inputs:{annual:string;fixed:string;validation:string};domain:string;validation:string;standard:string}
}

export interface RseiArchive {
  source: string
  mode: string
  spatialResultsVerified: boolean
  records: {
    year: number
    sensor: string
    scenes: number
    value: number | null
    coverageKm2: number | null
    loadings: Record<string, number>
    components: Record<'ndvi' | 'wet' | 'ndbsi' | 'lst', number>
    classes: (number | null)[]
  }[]
  research: {
    version: string
    source: string
    boundarySha256: string
    rasterSources: { year:number; file:string; sha256:string }[]
    pixelSizeDegrees: number
    crs: string
    note: string
    region: {
      id: string
      areaKm2: number
      records: {
        year: number
        value: number | null
        coverageKm2: number
        validPixels: number
        ambiguousZeroPixels: number
        allYearsCommon: { value:number | null; coverageKm2:number; validPixels:number }
      }[]
      pairs: {
        startYear: number
        endYear: number
        startValue: number | null
        endValue: number | null
        delta: number | null
        coverageKm2: number
        validPixels: number
      }[]
    }
  } | null
  notes: string[]
}

type RseiPeriod={value:number|null;coverageKm2:number;validPixels:number}
export type RseiPair={
  startYear:number;endYear:number;mask:'pair'|'annual';method:string;source:string;boundarySha256:string
  rasterSources:NonNullable<RseiArchive['research']>['rasterSources']
  commonSources?:NonNullable<RseiArchive['research']>['rasterSources']
  areas:Record<string,{areaKm2:number;start:RseiPeriod;end:RseiPeriod;pairedDelta:number|null
    commonCheck?:{years:number[];validPixels:number;coverageKm2:number;startValue:number;endValue:number;delta:number;opposite:boolean}|null}>
}

export interface SoilArchive {
  archive: {
    rows: number
    source: string
    description: string
    fields: { field:string; label:string; unit:string }[]
  }
  scope: { kind:string; id:string }
  profiles: {
    depth: string
    inside: number
    samples: number
    coverage: number
    properties: Record<string, { mean:number | null; min:number | null; max:number | null; p10:number | null; median:number | null; p90:number | null }>
  }[]
}
