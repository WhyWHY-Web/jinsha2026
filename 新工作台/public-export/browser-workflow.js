import {inStudyYear,climateYears} from './study-window.js'
import { amendmentFrom,amendmentPreview,revisionFrom,workflowOverrides,workflowStationSeries,WorkflowError } from './workflow-core.js'
import { readState,updateState } from './browser-state.js'

const key='climate-amendments'
const initial={revision:0,entries:[]}
const history=state=>({revision:state.revision,entries:state.entries.filter(entry=>inStudyYear(entry.year)).slice(-100).reverse()})
function matchingRevision(state,expected) {
  if(state.revision!==expected)throw new WorkflowError('记录已更新，请重新预览后提交',409)
}

export function createBrowserWorkflow(readJson) {
  let initializedSources
  function sources() {
    if(!initializedSources)initializedSources=Promise.all([readJson('source/stations.json'),readJson('source/climate_annual.json')])
      .then(([registry,climate])=>({stations:registry.stations,climate:climateYears(climate)}))
      .catch(error=>{initializedSources=undefined;throw error})
    return initializedSources
  }
  async function list() {return history(await readState(key,initial))}
  async function snapshot() {
    const state=await readState(key,initial)
    return {
      revision:state.revision,
      overrides:year=>workflowOverrides(state.entries,year),
      stationSeries:(id,field)=>workflowStationSeries(state.entries,id,field),
    }
  }
  async function preview(input) {
    const {stations,climate}=await sources(),change=amendmentFrom(input,stations,climate)
    const state=await readState(key,initial)
    return amendmentPreview(change,stations,climate,workflowOverrides(state.entries,change.year),state.revision)
  }
  async function commit(input) {
    const {stations,climate}=await sources(),change=amendmentFrom(input,stations,climate),expected=revisionFrom(input)
    const state=await updateState(key,initial,state=>{
      matchingRevision(state,expected)
      const entry={...change,id:(state.entries.at(-1)?.id ?? 0)+1,createdAt:new Date().toISOString(),reverted:false,revertedAt:null}
      return {revision:state.revision+1,entries:[...state.entries,entry]}
    })
    return history(state)
  }
  async function revert(id,input) {
    const expected=revisionFrom(input)
    const state=await updateState(key,initial,state=>{
      matchingRevision(state,expected)
      const target=state.entries.find(entry=>entry.id===id && inStudyYear(entry.year) && !entry.reverted)
      if(!target)throw new WorkflowError('修正记录不存在或已经撤销',404)
      return {revision:state.revision+1,entries:state.entries.map(entry=>entry.id===id?{...entry,reverted:true,revertedAt:new Date().toISOString()}:entry)}
    })
    return history(state)
  }
  return {list,preview,commit,revert,snapshot,sources}
}
