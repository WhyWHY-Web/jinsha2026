import {csvField} from './assessment-export.ts'
import type {RseiPair} from './ecology-types'

export const rseiChangeBounds=[-.08,-.04,-.01,.01,.04,.08]
export const rseiDifference=(v:number|null)=>v===null?'缺测':(v>0?'+':'')+v.toFixed(6)
export function rseiAreaCsv(pair:RseiPair,ids:string[]){
  const header=['范围','起始年','结束年','边界面积 km²','两期共同面积 km²','两期共同像元','起始 RSEI','结束 RSEI','两期共同差值',
    '复核影像年份','多期共同面积 km²','多期共同像元','复核起始 RSEI','复核结束 RSEI','多期共同差值','方向相反',
    '方法','边界 SHA-256','各期影像 SHA-256']
  const sources=(pair.commonSources?.length?pair.commonSources:pair.rasterSources).map(r=>r.year+' '+r.sha256).join('|')
  const rows=ids.map(id=>{
    const a=pair.areas[id],c=a?.commonCheck
    return [id,pair.startYear,pair.endYear,a?.areaKm2,a?.start.coverageKm2,a?.start.validPixels,a?.start.value,a?.end.value,a?.pairedDelta,
      c?.years.join('|'),c?.coverageKm2,c?.validPixels,c?.startValue,c?.endValue,c?.delta,c?(c.opposite?'是':'否'):'无法比较',
      pair.method,pair.boundarySha256,sources]
  })
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}
