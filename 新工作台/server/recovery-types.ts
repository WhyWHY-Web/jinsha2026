import type { StudyWindow } from './study-window.ts'

export type Face = '偏北'|'偏南'|'东西'|'混合'|'缓坡'
export type Point = [number,number]
export type Extent = [number,number,number,number]
export type Period = {start:string;end:string;slot:number}
export type RainCell = {id:number;lat:number;lon:number;p:(number|null)[]}
export type RainRecord = {month:string;p:number|null;p3:number|null;threshold:number|null;peers:number;dry:boolean|null}
export type Exposure = {
  rainId:number;start:string;end:string;deficit:number;duration:number;peers:number
  left:boolean;exited:boolean;recurrence:string|null
}
export type EventGroup = {
  id:string;start:string;end:string;duration:number;exposures:Exposure[];candidates:number
}
export type RainRule = 'p20'|'p15'|'p25'|'three'|'prior'
export type EventBook = {
  area:string;version:string;rule:RainRule;events:EventGroup[]
  gauges:Array<Omit<RainCell,'p'> & {months:RainRecord[]}>
}
export type GridCell = {
  id:string;lon:number;lat:number;xy:Point[];polygon:Point[];east:number;north:number
  z:number;slope:number;aspect:number|null;face:Face;dirR:number|null;demCount:number;rainId:number
  soilId:string|null;soilM:number;clay:number|null;soilPoint:Point|null;forestType:number
}
// Actual day of year, NDVI, EVI, VI QA, reliability, exclusion flags. Scale indices only after QA.
export type Child = [number,number,number,number,number,number]
export type SourceCell = GridCell & {
  childIndices:number[];cover:number[];forest:boolean[];landQA:number[];landWater:number[];raw:Child[][]
}
export type Terrain = {width:number;height:number;west:number;north:number;step:number;shade:string}
export type AreaCounts = {
  classified:number;forest:number;complete:number;candidates:number;stable:number;rain:number;soils:number
}
export type Provenance = {
  site:{name:string;lon:number;lat:number;utm:number};crs:string;grid:number[];viGrid:number[];bounds:Point[]
  method:string;checks:{row0:number;col0:number;bands:number}[]
  batches:{file:string;sha256:string;responseSha256:string;request:string;records:number;savedAt:string;tiles:string[]}[]
  inputs:Record<string,string>;dem:string;soil:string;soilMatchMetres:number;script:string;license:string;rainUrls:{file:string;first:number;last:number;url:string}[]
}
export type AreaSource = {
  area:string;name:string;window:StudyWindow;counts:AreaCounts;provenance:Provenance
  periods:Period[];terrain:Terrain;gauges:RainCell[];cells:SourceCell[]
  validation:[string,string,string,number,number,number|null,number|null,number|null,Status][]
}
export type StudySpec = {
  area:string;version:string;eventId:string;rain:RainRule;index:'NDVI'|'EVI';qa:'standard'|'four'|'marginal'
  mask:'baseline'|'stable';drop:0.02|0.03|0.04;tolerance:0.01|0.02|0.03;lag:0|1
}
export type Frame = Period & {i:number;phase:'before'|'event'|'cross'|'after';step:number|null}
export type Observation = {value:number|null;baseline:number|null;delta:number|null;valid:number;years:number}
export type ChildEvidence = {
  id:number;date:string|null;ndvi:number;evi:number;quality:number;reliability:number;flags:number;reasons:string[]
}
export type Status = 'insufficient'|'noDrop'|'confirmed'|'censored'|'unknown'|'recurrent'|'cover'|'truncated'
export type Outcome = {
  status:Status;impact:number|null;valid:number;total:number;decline:number|null;confirm:number|null
  possible:number|null;lastValid:number|null;followed:number;missing:number;change:string|null
}
export type ResultCell = GridCell & Outcome & {
  delta:(number|null)[];validity:number[];level:(number|null)[];base:(number|null)[]
}
export type Filter = {
  altitude?:'low'|'high';face?:Face;soil?:'clayLow'|'clayHigh'|'unknown';status?:Status|'drop'|'judged'
  bbox?:Extent;boundary?:2400|2500|2600;rainId?:number;forestType?:number;search?:string
}
export type Evidence = {
  runId:string;cell:ResultCell;exposure:Exposure;months:RainRecord[]
  forest:boolean[];cover:number[];landQA:number[];landWater:number[]
  observations:(Observation & Frame & {children:ChildEvidence[];reference:(number|null)[]})[]
}
export type Totals = {
  included:number;judged:number;declined:number;confirmed:number;rain:number;soils:number;declineRain:number
  missingSoils:number;impact:number|null;median:number|null;statuses:Record<Status,number>
  curve:{step:number;confirmed:number;possible:number}[]
}
export type RunInfo = {
  groupFilters?:'full'
  gitCommit?:string|null;runId:string;spec:StudySpec;algorithm:string;window:StudyWindow;name:string;event:EventGroup
  axes:{delta:number;rain:number;indexMin:number}
  frames:Frame[];counts:AreaCounts;totals:Totals;warnings:string[];layers:string[]
  provenance:Provenance;phase:'completed';progress:100;excluded:{exposure:number;mask:number}
}
export type Run = {info:RunInfo;cells:ResultCell[]}
export type Choice = {runId:string;spec:StudySpec}
export type AreaInfo = {
  area:string;name:string;version:string;counts:AreaCounts;defaultRun:string;choices:Choice[]
  bounds:Point[];periods:number;months:number;resolution:number;viResolution:number;updated:string;license:string
}
type Exclusion={area:string;name:string;window:StudyWindow;classified:number;forest:number;reason:string;batches:Provenance['batches']}
export type PrimaryEvent = Pick<Totals,'included'|'judged'|'declined'|'confirmed'|'rain'|'statuses'> & {
  area:string;name:string;runId:string;start:string;end:string;lastFrame:number
}
export type Catalog = {excluded:Exclusion[];gitCommit?:string|null;mode:'snapshot'|'service';canReview:boolean;algorithm:string;window:StudyWindow;areas:AreaInfo[];primary:PrimaryEvent[]}
export type Group = {filter:Filter;totals:Totals}
export type Sensitivity = {
  title:string;runId:string|null;event:string|null;totals:Totals|null;note:string
}
export type BlockRange = {
  blocks:number;minimum:number;judged:number;replicates:number;seed:number
  quantiles:[.025,.975];range:[number,number]|null
}
export type TrialChecks={
  impactRange:BlockRange;alternatives:Sensitivity[];blocks:{rainId:number;totals:Totals}[]
  boundaries:{boundary:number;low:Totals;high:Totals}[]
}
export type Review = {
  runId:string;eventId:string;cellId:string;visitId:string;revision:number;recordedAt:string;role:'late'|'gap'|'control'|'verified'
  date:string;source:string;kind:'scene'|'field';lon:number|null;lat:number|null;depth:number|null;moisture:number|null
  canopy:number|null;disturbance:string;photoRef:string;reason:string
}

export type Support={
  candidates:{areas:number;events:number;rain:number}
  areas:number;events:number;rain:number;declineRain:number;included:number;judged:number
  declined:number;confirmed:number;known:number;trials:string[]
}
export type Holdout={
  start:string;end:string;cutoff:string;latest:string|null;area:string;name:string
  train:Support;test:Support;impactReference:number|null;impactMAE:number|null;notes:string[]
}
export type HoldoutReport={algorithm:string;versions:Record<string,string>;episodes:number;excluded:number;folds:Holdout[]}
