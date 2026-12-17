import type {StationReview} from './assessment-review.ts'

export const annualMetrics=['ndvi','precip','temp','eei','risk','water','carbon'] as const
export type YearMetric=typeof annualMetrics[number]
export type HistoryPoint={
  id:string;values:Record<YearMetric,number|null>;review:StationReview|null
}
export type HistoryFrame={year:number;before:number|null;sha256:string|null;points:HistoryPoint[]}
export type HistoryStation={id:string;name:string;lat:number;lon:number;elevation:number;zone:string;basins:string[]}
export type EcologyHistory={
  method:string;revision:number;rainSha256:string|null;basinCount:number;stations:HistoryStation[];frames:HistoryFrame[]
}
