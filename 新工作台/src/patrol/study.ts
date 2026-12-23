import observations from './observations.json' with {type:'json'}
import type {ResultCell,RunInfo} from '../../server/recovery-types.ts'
import {patrolRun} from '../recovery-view.ts'

export const data=observations
export const ticket='YL-SG-01'
export const sectors=['R16C10 北部','R16C10 南部','R16C11 整格']
export const roles=[
  ['A01','遥感判读员','第 1 天','复读四景，核对 16 个缺口和同季偏差，交影像索引与底图。'],
  ['B02','属地联络员','第 2 天','叠加有效小班和责任区，核实管理方、进场许可与安全路线。条件齐备后与 C03 同行。'],
  ['C03','外业记录员','第 3 天','逐处记地表、树冠、排水与冲刷，交定位记录和照片索引。未到达写明原因。'],
  ['D04','独立复核员','第 4 天','逐处对照照片和原表，核对时间先后与脱敏，退回缺项或提出复拍、转查建议。'],
]
export const sites=[
  {id:'P1',grid:'R16C10',label:'北侧亮带',check:'从安全观察位看林缘。分辨裸地、硬化面、林冠空隙或反光，记录坡脚细沟和排水出口。'},
  {id:'P2',grid:'R16C10',label:'南侧林冠',check:'沿同一林格的南部复拍。记录林冠连续性、枯黄或缺株、地表覆盖和有无沟蚀。'},
  {id:'P3',grid:'R16C11',label:'东邻参照',check:'选择可比的视角，记录坡向、优势树种、冠色和林缘利用。与前两处对读，不能假定该格健康。'},
] as const
export const sources={
  national:'https://www.forestry.gov.cn/c/www/lzztt/202120.jhtml',
  yunnan:'https://lcj.yn.gov.cn/ztbd/ynsqmtxlzz/zczd/202403/t20240313_4131293.html',
  local:'https://www.forestry.gov.cn/c/www/ywgz/16497.jhtml',
  rainfall:'https://www.chc.ucsb.edu/data/chirps',
  green:'https://www.usgs.gov/special-topics/remote-sensing-phenology/science/ndvi-foundation-remote-sensing-phenology',
  sentinel:'https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S2L2A.html',
  scale:'https://sentiwiki.copernicus.eu/web/s2-products',
  land:'https://www.earthdata.nasa.gov/s3fs-public/2025-04/MCD12_User_Guide_V6.pdf',
}
export const sceneUrl=(id:string)=>'https://earth-search.aws.element84.com/v1/collections/'+
  data.archive.find(r=>r.id===id)!.collection+'/items/'+id
export const windows=Object.entries(data.windows).map(([s,range])=>({
  step:+s,start:range[0],end:range[1],scenes:data.coverage.filter(r=>r.step===+s)
}))

// A cell-period receives one best observation. Duplicate acquisitions never
// add coverage. Ties retain the first day and ID in the frozen catalog.
type Gap=keyof typeof data.areaPixels
export const gaps=data.gaps.map(key=>{
  const id=key as Gap
  return {id,periods:windows.map(w=>{
    const best=w.scenes.reduce((a,b)=>a.counts[id]>=b.counts[id]?a:b)
    const valid=best.counts[id],total=data.areaPixels[id]
    const tier=valid*5>=total*4?'可补看':valid?'局部':'无有效覆盖'
    return {...w,valid,total,tier,scene:valid?best:null,percent:(100*valid/total).toFixed(1)+'%'}
  })}
})
export function qualityReason(id:string,step:number){
  const flag=step===4?'含高气溶胶和边缘质量标记':step===8?'可靠性与植被指数质量不合格':'均标记为边缘质量'
  const short=(step===4&&id!=='R20C14')||(step===6&&id==='R16C10')
  return 'MODIS 四个子格均未过质控，'+flag+'。'+(short?'同季参照也仅 3 年有效，未满 4 年。':'')
}
export function verifyScope(info:RunInfo,cells:ResultCell[]){
  return info.runId===patrolRun&&info.spec.version===data.version&&cells.length===data.grid.length&&
    data.grid.every(id=>cells.some(c=>c.id===id&&c.rainId===20&&c.decline!==null&&
      (data.gaps.includes(id)?c.status==='unknown':c.status==='confirmed')))
}
export function priorEvidence(info:RunInfo){
  if(info.runId!==patrolRun||info.spec.version!==data.version)return []
  return [{id:'prior/R16C10',text:'R16C10 北部在本次偏干前已有亮带迹象。'+
    '2019-03-29 与 2021-03-28 两景共同有效 '+data.pre.valid+' 个像元，NDVI ≤ 0.30 的低值像元从 '+data.pre.low[0]+' 个增至 '+data.pre.low[1]+' 个。'+
    '四景固定位置为 '+data.sectors[0].valid+'/'+data.sectors[0].total+'，2019、2021、2022、2025 年低值像元分别为 '+data.sectors[0].low.join('、')+' 个。'+
    '两景与四景掩膜不同，不能把 44 与 25 当作同口径变化。现有影像不足以认定原因或损失。'}]
}
export type SceneCandidate={runId:string;sourceVersion:string;cellId:string;step:number;start:string;end:string;
  scene:string;date:string;valid:number;total:number;coverage:string;mask:string;resolution:string;url:string;importedAt:string}
export function candidateFor(info:RunInfo,id:string,step:number,importedAt:string):SceneCandidate{
  if(info.runId!==patrolRun||info.spec.version!==data.version)throw Error('候选资料不属于当前运行或资料版本。')
  const p=gaps.find(g=>g.id===id)?.periods.find(p=>p.step===step)
  const frame=info.frames.find(f=>f.phase==='after'&&f.step===step)
  if(!p||frame?.start!==p.start||frame.end!==p.end)throw Error('候选资料的林格或时间窗不符。')
  const scene=p.scenes.reduce((a,b)=>a.counts[id as Gap]>=b.counts[id as Gap]?a:b)
  return {runId:info.runId,sourceVersion:info.spec.version,cellId:id,step,start:p.start,end:p.end,
    scene:scene.id,date:scene.date,valid:p.valid,total:p.total,coverage:p.percent.slice(0,-1),
    mask:'SCL 4 植被、5 非植被；单景最大有效陆地覆盖；未拼接',resolution:'20 m；B04/B08 10 m 按 2×2 平均',
    url:sceneUrl(scene.id),importedAt}
}
export function validCandidate(info:RunInfo,value:SceneCandidate,id:string,step:number){
  try{
    if(!value||!Number.isFinite(Date.parse(value.importedAt))||new Date(value.importedAt).toISOString()!==value.importedAt)return false
    const expected=candidateFor(info,id,step,value.importedAt)
    return Object.keys(value).length===Object.keys(expected).length&&
      (Object.keys(expected) as (keyof SceneCandidate)[]).every(k=>expected[k]===value[k])
  }catch{return false}
}
export function gridGeoJSON(cells:ResultCell[]){
  const rings:Record<string,number[][]>=data.rings
  return {type:'FeatureCollection',features:cells.map(c=>({
    type:'Feature',id:c.id,properties:{grid:c.id,ticket,run:patrolRun,role:sites.filter(p=>p.grid===c.id).map(p=>p.id).join(' '),
      status:c.status,usage:'研究格，仅供叠加核界，不是管护小班或实测点'},
    geometry:{type:'Polygon',coordinates:[[...rings[c.id]].reverse()]},
  }))}
}
