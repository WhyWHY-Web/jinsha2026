export type ProcessParameters={rain:number;area:number;restoration:number;cnForest:number;cnOther:number;r:number;k:number;ls:number;cForest:number;cOther:number;p:number;carbonForest:number;carbonOther:number}
export const defaultProcessParameters:ProcessParameters={rain:50,area:100,restoration:5,cnForest:60,cnOther:80,r:1500,k:.025,ls:3,cForest:.01,cOther:.2,p:1,carbonForest:80,carbonOther:10}
export function scsRunoff(rain:number,cn:number) {
  if(!Number.isFinite(rain) || rain<0 || !Number.isFinite(cn) || cn<=0 || cn>100)throw new Error('降雨必须≥0，CN 必须在 (0,100]。')
  const storage=25400/cn-254,initial=.2*storage
  return rain<=initial?0:(rain-initial)**2/(rain+.8*storage)
}
export function runProcessCoupling(forest:number,parameters:ProcessParameters) {
  if(!Number.isFinite(forest) || forest<0 || forest>1)throw new Error('站点缺少有效林地比例，不能运行覆盖耦合。')
  if(Object.values(parameters).some(value=>!Number.isFinite(value)))throw new Error('请完整填写有限数值参数。')
  if(parameters.area<=0 || parameters.area>1000000 || parameters.rain<0 || parameters.rain>2000 || parameters.restoration<0 || parameters.restoration>100)throw new Error('情景面积须在 (0,1000000] ha，单次降雨须在 0–2000 mm，恢复须在 0–100 个百分点。')
  if([parameters.cnForest,parameters.cnOther].some(value=>value<=0 || value>100))throw new Error('CN 必须在 (0,100]。')
  if([parameters.r,parameters.k,parameters.ls,parameters.carbonForest,parameters.carbonOther].some(value=>value<0))throw new Error('R、K、LS 和碳密度不能为负。')
  if([parameters.cForest,parameters.cOther,parameters.p].some(value=>value<0 || value>1))throw new Error('C 与 P 因子须在 0–1。')
  const calculate=(f:number)=>{
    const cn=f*parameters.cnForest+(1-f)*parameters.cnOther,c=f*parameters.cForest+(1-f)*parameters.cOther
    const runoff=scsRunoff(parameters.rain,cn),erosion=parameters.r*parameters.k*parameters.ls*c*parameters.p,carbon=f*parameters.carbonForest+(1-f)*parameters.carbonOther
    const output={forest:f,cn,c,runoff,runoffVolume:runoff*parameters.area*10,erosion,soilLoss:erosion*parameters.area,carbon,carbonStock:carbon*parameters.area}
    if(Object.values(output).some(value=>!Number.isFinite(value)))throw new Error('参数导致数值溢出，请检查单位与数量级后重新计算。')
    return output
  }
  const baseline=calculate(forest),scenario=calculate(Math.min(1,forest+parameters.restoration/100))
  return {version:'jinsha-cover-process-experiment-v1',parameters:{...parameters},baseline,scenario,delta:{runoff:scenario.runoff-baseline.runoff,erosion:scenario.erosion-baseline.erosion,carbon:scenario.carbon-baseline.carbon}}
}
