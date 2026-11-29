export type RemoteResult = {
  artifactId:string;itemId:string;collection:string;observedAt:string;processedAt:string;
  bbox:number[];method:string;source:string;sourceUrl:string;resolutionM:number;crs:string;
  quality:'valid'|'insufficient_coverage';notes:string[];
  statistics:{mean:number|null;minimum:number|null;maximum:number|null;validPixels:number;aoiPixels:number;coverage:number;validAreaKm2:number;aoiAreaKm2:number;cloudShadowPixels:number;snowPixels:number};
  files:Record<string,{sha256:string;bytes:number}>
}
export type RemoteJob = {
  id:string;areaId:string;name:string;bbox:number[];status:'queued'|'running'|'succeeded'|'failed';
  stage:string;createdAt:string;updatedAt:string;error?:string;unchanged?:boolean;result?:RemoteResult;
  events?:{at:string;stage:string}[]
}
export type RemoteCheck = {at:string;status:'published'|'unchanged'|'insufficient_coverage'|'failed';detail:string;coverage?:number;observedAt?:string}
export type RemoteArea = {id:string;name:string;bbox:number[];automatic:boolean;nextCheckAt:string;lastCheckedAt?:string;lastCheck?:RemoteCheck;result?:RemoteResult}
export type RemoteState = {jobs:RemoteJob[];areas:RemoteArea[]}
export type RemoteStatus = RemoteState & {automaticUpdates:boolean;processor:{available:boolean;detail:string}}
