import type {Frame,Status} from './recovery-types.ts'

export type Topic='cell'|'period'|'terrain'|'method'|'limits'|'compare'|'gaps'|'batch'|'speech'|'sensitivity'|'decline'
export type Context={selection:string;workspace:string;version:string;anchor?:string;workspaceFrame?:number;ids:string[];step?:number;topic:Topic}
export type Point=Pick<Frame,'start'|'end'|'step'|'phase'> & {
  value:number|null;base:number|null;delta:number|null;valid:number
  years?:number;excluded?:string[];reference?:(number|null)[]
}
export type CellTrace={
  id:string;status:Status;label:string;rainId:number;confirm:number|null;followed:number
  points:Point[];url:string;raw:boolean
}
export type ForestBrief={
  context:Context;title:string;detail:string;next:string;limit:string
  site:string;index:'NDVI'|'EVI';line:number;mainLine:number;minimum:number;frame:number;runId:string
  traces:CellTrace[];roster:{id:string;label:string;status:Status;gaps:number[];url:string;priority:number[];frame:number;reason:string;alternative?:number[]}[]
  requested?:number
  tests?:{line:number;confirmed:number;unknown:number;label:string;rows:{id:string;status:Status;confirm:number|null;followed:number;change:string}[]}[]
  scope:string;drop:number;algorithm:string
  contrast?:string
}
