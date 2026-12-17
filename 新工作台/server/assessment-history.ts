import {optionsFor,assessmentInputs,evaluateSnapshot,EcologyInputError} from './ecology.ts'
import {studyYears,studyWindow,inStudyYear} from './study-window.ts'
import type {EcologyHistory,HistoryFrame} from './year-types.ts'
type Amendments=NonNullable<Parameters<typeof evaluateSnapshot>[2]>
export async function ecologyHistory(dataDir:string,params:URLSearchParams,
  revision:number,readOverrides:(year:number)=>Amendments):Promise<EcologyHistory>{
  const base=params.has('baseYear')?Number(params.get('baseYear')):null
  if(base!==null&&!inStudyYear(base))throw new EcologyInputError('对照年份超出研究窗口')
  // Take one snapshot before the first await. Do not put amendment notes in map responses.
  const amendments=new Map(studyYears.map(year=>[year,readOverrides(year)]))
  const data=await assessmentInputs(dataDir)
  const options=optionsFor(data)
  const stations=data.stations.map(({id,name,lat,lon,elev:elevation,zone})=>({
    id,name,lat,lon,elevation,zone,
    basins:options.regions.filter(r=>r.kind==='subbasin'&&r.stationIds.includes(id)).map(r=>r.id.split(':').at(-1)!)
  }))
  const rainSha256=data.rain?.sha256??null
  const frames:HistoryFrame[]=[]
  for(const year of studyYears){
    const before=base??(year>studyWindow.from?year-1:null)
    const query=new URLSearchParams({scope:'basin',year:String(year),scenario:'baseline'})
    if(before!==null)query.set('compareYear',String(before))
    const report=await evaluateSnapshot(data,query,amendments.get(year),before!==null?amendments.get(before):undefined,true)
    const audit=report.quality.review
    const points=stations.map(({id})=>{
      const m=report.stations.find(s=>s.id===id)?.metrics
      const review=audit.records.find(r=>r.id===id)!
      const {ndvi,precip,temp,eei,risk}=review.current
      return {id,values:{ndvi,precip,temp,eei,risk,water:m?.water??null,carbon:m?.carbon??null},review}
    })
    frames.push({year,before,sha256:report?.run.sha256??null,points})
  }
  return {method:options.method,revision,rainSha256,basinCount:options.regions.filter(r=>r.kind==='subbasin').length,stations,frames}
}
