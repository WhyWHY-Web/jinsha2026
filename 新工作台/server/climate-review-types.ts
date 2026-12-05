export type ClimateReviewStatus='pending'|'explained'|'rejected'
export type ClimateReviewPair={
  stationId:string;year:number;ledger:{temp:number;precip:number}
  annual:{temp:number;precip:number;rawTemp:number|null;rawPrecip:number|null;version:string|null;source:string}
}
export type ClimateReviewEntry={
  id:number;at:string;stationId:string;year:number;status:ClimateReviewStatus
  reviewer:string;source:string;reason:string;recordSignature:string;previousId:number|null
}
export type ClimateReviewState={revision:number;entries:ClimateReviewEntry[];readOnly?:boolean}
export const climateReviewNames:Record<ClimateReviewStatus,string>={pending:'待核实',explained:'已解释',rejected:'退回核查'}
export const climateReviewKey=(row:Pick<ClimateReviewPair,'stationId'|'year'>)=>row.stationId+'|'+row.year
export const climateReviewSignature=(row:ClimateReviewPair)=>JSON.stringify([row.stationId,row.year,row.ledger.temp,row.ledger.precip,
  row.annual.temp,row.annual.precip,row.annual.rawTemp,row.annual.rawPrecip,row.annual.version,row.annual.source])
