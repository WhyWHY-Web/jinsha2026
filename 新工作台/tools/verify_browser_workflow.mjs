import assert from 'node:assert/strict'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname,join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createWorkflow } from '../server/workflow.ts'

const scratch=await mkdtemp(join(tmpdir(),'jinsha-browser-workflow-'))
const stations=[{id:'shigu',name:'石鼓',lon:99.95,lat:26.9},{id:'suijiang',name:'绥江',lon:104,lat:28.5}]
const climate=[{station:'石鼓',year:2025,temp_c:12,precip_mm:700},{station:'绥江',year:2025,temp_c:null,precip_mm:null}]
const draft={stationIds:['shigu'],year:2025,field:'precipitation',value:900,source:'回归资料',reason:'临时回归检验，不属于真实修正'}
const rejects=(operation,status)=>assert.rejects(async()=>operation(),error=>error.status===status)

try {
  await Promise.all([
    writeFile(join(scratch,'package.json'),'{"type":"module"}'),
    writeFile(join(scratch,'stations.json'),JSON.stringify({stations})),
    writeFile(join(scratch,'climate_annual.json'),JSON.stringify(climate)),
    ...['study-window','workflow-core'].map(async name=>writeFile(join(scratch,name+'.js'),stripTypeScriptTypes(await readFile(new URL('../server/'+name+'.ts',import.meta.url),'utf8')).replaceAll('./study-window.ts','./study-window.js'))),
    (async()=>writeFile(join(scratch,'browser-workflow.js'),await readFile(new URL('../public-export/browser-workflow.js',import.meta.url),'utf8')))(),
    writeFile(join(scratch,'browser-state.js'),`
      const states=new Map();let tail=Promise.resolve();
      export async function readState(key,initial){await tail;return structuredClone(states.get(key) ?? initial)}
      export async function updateState(key,initial,transform){
        const operation=tail.then(()=>{const state=transform(structuredClone(states.get(key) ?? initial));states.set(key,structuredClone(state));return structuredClone(state)});
        tail=operation.then(()=>{},()=>{});return operation;
      }
    `),
  ])
  const {createBrowserWorkflow}=await import(pathToFileURL(join(scratch,'browser-workflow.js')).href)
  const readJson=async path=>path==='source/stations.json'?{stations}:climate
  const browser=createBrowserWorkflow(readJson)
  const server=createWorkflow(scratch,':memory:')
  const browserSummary=await checkWorkflow(browser)
  const serverSummary=await checkWorkflow(server)
  assert.deepEqual(browserSummary,serverSummary,'Browser and SQLite workflows must produce the same correction results')
  assert.deepEqual(await createBrowserWorkflow(readJson).list(),await browser.list(),'A new browser instance must read the persisted history')
  console.log('Verified shared correction validation, preview, concurrent revision conflicts, undo, full history and stable browser snapshots against SQLite.')
} finally {
  assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
  await rm(scratch,{recursive:true,force:true})
}

async function checkWorkflow(workflow) {
  assert.deepEqual(await workflow.list(),{revision:0,entries:[]})
  assert.deepEqual(await workflow.preview(draft),{revision:0,count:1,previous:[{stationId:'shigu',name:'石鼓',original:700,value:700}]})
  for(const invalid of [
    {stationIds:[]},{stationIds:['absent']},{year:2023},
    {field:'ndvi'},{value:-1},{value:Infinity},{source:''},{source:'x'.repeat(301)},{reason:'x'.repeat(601)},
  ])await rejects(()=>workflow.preview({...draft,...invalid}),400)
  for(const year of [1800,2014,2026,new Date().getUTCFullYear()+1])await rejects(()=>workflow.preview({...draft,year}),422)
  await rejects(()=>workflow.commit({...draft,revision:-1}),400)
  await rejects(()=>workflow.commit({...draft,revision:1}),409)
  const first=await workflow.commit({...draft,stationIds:['shigu','shigu'],revision:0})
  assert.equal(first.revision,1);assert.equal(first.entries.length,1)
  assert.deepEqual(first.entries[0].stationIds,['shigu'])
  assert.equal((await workflow.preview(draft)).previous[0].value,900)
  const frozen=workflow.snapshot?await workflow.snapshot():null
  const concurrent=await Promise.allSettled([800,850].map(value=>workflow.commit({...draft,value,revision:1})))
  assert.equal(concurrent.filter(result=>result.status==='fulfilled').length,1)
  assert.equal(concurrent.find(result=>result.status==='rejected').reason.status,409)
  const accepted=concurrent.find(result=>result.status==='fulfilled').value
  assert.equal(accepted.revision,2)
  assert.equal(accepted.entries[0].id,2)
  const current=workflow.snapshot?await workflow.snapshot():workflow
  assert.equal(current.overrides(2025).shigu.precip,accepted.entries[0].value)
  assert.equal(current.stationSeries('shigu','precipitation').get(2025),accepted.entries[0].value)
  if(frozen)assert.equal(frozen.overrides(2025).shigu.precip,900,'An evaluation snapshot cannot change after another tab writes')
  const undone=await workflow.revert(2,{revision:2})
  assert.equal(undone.revision,3)
  assert.equal(undone.entries[0].reverted,true)
  await rejects(()=>workflow.revert(2,{revision:3}),404)
  await rejects(()=>workflow.revert(1,{revision:2}),409)
  const restored=workflow.snapshot?await workflow.snapshot():workflow
  assert.equal(restored.overrides(2025).shigu.precip,900)
  assert.equal(restored.stationSeries('shigu','precipitation').get(2025),900)
  const temperature=await workflow.commit({...draft,stationIds:['suijiang'],field:'temperature',value:-65,revision:3})
  assert.equal(temperature.revision,4)
  assert.equal((await workflow.preview({...draft,stationIds:['suijiang'],field:'temperature',value:0})).previous[0].original,null)
  for(let index=0;index<101;index++)await workflow.commit({...draft,value:index,revision:index+4})
  const history=await workflow.list()
  assert.equal(history.revision,105);assert.equal(history.entries.length,100)
  assert.equal(history.entries[0].id,104)
  assert.equal(history.entries.at(-1).id,5)
  const final=workflow.snapshot?await workflow.snapshot():workflow
  assert.equal(final.overrides(2025).suijiang.temp,-65,'Corrections older than the visible 100-entry history still apply')
  assert.equal(final.overrides(2025).shigu.precip,100)
  assert.equal(final.stationSeries('shigu','precipitation').get(2025),100)
  assert.deepEqual(Object.keys(final.overrides(2024)),[])
  await workflow.revert(1,{revision:105})
  return {revision:(await workflow.list()).revision,precip:final.overrides(2025).shigu.precip,temp:final.overrides(2025).suijiang.temp}
}
