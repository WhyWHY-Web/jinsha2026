import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyAssessment } from '../server/assessment-integrity.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourceData = fileURLToPath(new URL('../../系统/data/', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'jinsha-workflow-test-'))
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address()
await new Promise(resolve => probe.close(resolve))
const origin = 'http://127.0.0.1:' + port
const child = spawn(process.execPath, ['server/index.ts'], {
  cwd: root,
  windowsHide: true,
  env: { ...process.env, JINSHA_WORKBENCH_PORT: String(port),
    JINSHA_WORKBENCH_STATE: join(scratch, 'state.sqlite'), JINSHA_AGENT_MODEL: 'off', JINSHA_LIVE_UPDATES:'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let output = ''
child.stdout.on('data', data => { output += data })
child.stderr.on('data', data => { output += data })
const request = async (path, payload) => {
  const response = await fetch(origin + path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(payload),
  })
  return { status: response.status, data: await response.json() }
}
const climateHash = async () => createHash('sha256')
  .update(await readFile(join(sourceData, 'climate_annual.json'))).digest('hex')

try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Service startup timed out. ' + output)), 15000)
    const finish = () => {
      if (!output.includes(origin)) return
      clearTimeout(timer)
      resolve()
    }
    child.stdout.on('data', finish)
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Service exited ' + code + '. ' + output)) })
    finish()
  })
  const originalHash = await climateHash()
  const audit=await request('/api/ecology/climate-reconciliation')
  const {climateReviewSignature}=await import('../server/climate-review-types.ts')
  const pair=audit.data.records[0]
  const annotations=await request('/api/ecology/climate-reviews')
  assert.equal(annotations.status,200);assert.equal(annotations.data.revision,0)
  const baseReport=await request('/api/ecology/assess?scope=basin&year=2025')
  const annotation={revision:0,stationId:pair.stationId,year:pair.year,recordSignature:climateReviewSignature(pair),status:'explained',reviewer:'workflow-fixture',source:'fixture document',reason:'临时服务端点回归，不代表真实材料已核实'}
  assert.equal((await request('/api/ecology/climate-reviews',{...annotation,source:''})).status,400)
  const posted=await request('/api/ecology/climate-reviews',annotation)
  assert.equal(posted.status,201);assert.equal(posted.data.entries[0].status,'explained')
  assert.equal((await request('/api/ecology/climate-reviews',annotation)).status,409)
  assert.equal((await request('/api/ecology/assess?scope=basin&year=2025')).data.run.sha256,baseReport.data.run.sha256)
  const downstreamIds = ['baihetan','qiaojia','suijiang','wudongde','xiangjiaba','xiluodu']
  const downstreamReport = await request('/api/ecology/assess?'+new URLSearchParams({
    scope:'stations',region:'zone:下游库区',stationIds:downstreamIds.join(','),bbox:'99,24,105,31',year:'2025'
  }))
  assert.equal(downstreamReport.status,200)
  assert.deepEqual(downstreamReport.data.stations.map(row=>row.id).sort(),downstreamIds)
  assert.equal(downstreamReport.data.summary.means.eei.toFixed(2),'50.91')
  const rangeAgent=await request('/api/ecology/agent',{
    prompt:'评估当前范围',scope:'stations',stationIds:downstreamIds.join(','),region:'下游库区',
    bbox:'99,24,105,31',year:2025,stationId:'baihetan',
  })
  assert.equal(rangeAgent.data.action.scope,'stations')
  assert.match(rangeAgent.data.answer,/50\.91/)
  assert.match(rangeAgent.data.evidence[0].detail,/6 \/ 6/)
  const gangtuo = await request('/api/ecology/assess?scope=station:gangtuo&year=2025')
  const gangtuoTemp=gangtuo.data.stations[0].inputs.climate.temp
  assert.equal(gangtuoTemp.raw,2.46)
  assert.equal(gangtuoTemp.processed,7.06)
  assert.equal(gangtuoTemp.adopted,7.06)
  assert.equal(gangtuoTemp.originalRecord.file,'climate_annual.json')
  assert.ok(gangtuoTemp.inputVersion)
  const before = await request('/api/ecology/assess?scope=station:shigu&year=2025')
  assert.equal(before.status, 200)
  const original = before.data.stations[0].inputs.precip
  const first = { stationIds: ['shigu'], year: 2025, field: 'precipitation', value: 900,
    source: 'Isolated regression fixture', reason: 'Validate concurrent edits and undo' }
  const preview = await request('/api/ecology/amendments/preview', first)
  assert.equal(preview.data.previous[0].value, original)
  const writes = await Promise.all([first, { ...first, value: 850 }].map(draft =>
    request('/api/ecology/amendments', { ...draft, revision: preview.data.revision })))
  assert.deepEqual(writes.map(result => result.status).sort(), [201, 409])
  const accepted = writes.find(result => result.status === 201).data
  const entry = accepted.entries[0]
  const changed = await request('/api/ecology/assess?scope=station:shigu&year=2025')
  assert.equal(changed.data.stations[0].inputs.precip, entry.value)
  assert.deepEqual(changed.data.stations[0].inputs.amendedFields, ['precip'])
  const correction = changed.data.stations[0].inputs.climate.precip
  assert.equal(correction.processed, original)
  assert.equal(correction.correctionValue, entry.value)
  assert.equal(correction.correction.id, entry.id)
  assert.equal(correction.correction.source, first.source)
  assert.equal(correction.modeled, entry.value)
  const frozen = JSON.stringify(changed.data)
  const series = await request('/api/series?metric=precipitation&station=shigu&from=2025&to=2025')
  assert.equal(series.data.values[0].value, entry.value)
  const undo = await request('/api/ecology/amendments/' + entry.id + '/revert', { revision: accepted.revision })
  assert.equal(undo.status, 200)
  const restored = await request('/api/ecology/assess?scope=station:shigu&year=2025')
  assert.equal(restored.data.stations[0].inputs.precip, original)
  assert.equal(restored.data.stations[0].inputs.climate.precip.correction,null)
  const reopened=JSON.parse(frozen)
  assert.equal(await verifyAssessment(reopened),true)
  assert.equal(reopened.stations[0].inputs.climate.precip.adopted,entry.value)
  assert.equal(await climateHash(), originalHash)
  assert.equal((await request('/api/ecology/amendments', { ...first, value: -1, revision: undo.data.revision })).status, 400)
  const agent = await request('/api/ecology/agent', { prompt: '定位石鼓站' })
  assert.equal(agent.data.action.stationId, 'shigu')
  assert.equal(agent.data.mode, 'local')
  const boxed = await request('/api/ecology/agent', { prompt:'评估当前范围', scope:'bbox', bbox:'98,26,104,30', year:2025 })
  const specificNdvi=await request('/api/ecology/agent',{prompt:'石鼓2025年NDVI是多少？'})
  assert.match(specificNdvi.data.answer,/年度 NDVI/)
  assert.ok(specificNdvi.data.answer.includes(new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4}).format(before.data.stations[0].ndvi)))
  assert.doesNotMatch(specificNdvi.data.answer,/生态指数 EI 为/,'Specific indicator questions must not receive the generic EEI response')
  const periodAgent=await request('/api/ecology/agent',{prompt:'比较石鼓2020和2025年生态状况'})
  assert.equal(periodAgent.data.action.year,2025)
  assert.equal(periodAgent.data.action.compareYear,2020)
  assert.equal(boxed.data.action.scope, 'bbox')
  const eastern = await request('/api/ecology/agent', { prompt:'评估项目东部生态状况', stationId:'shigu', year:2025 })
  assert.equal(eastern.data.action.scope, 'seg_low')
  const downstream = await request('/api/ecology/agent', {prompt:'评估下游生态状况',stationId:'shigu',year:2025})
  assert.equal(downstream.data.action,undefined)
  assert.match(downstream.data.answer,/不等同/)
  const soil = await request('/api/ecology/agent', { prompt: '查看表层土壤有机碳含量' })
  assert.match(soil.data.answer, /g\/kg/)
  console.log('Verified conflicting edits, recalculation, chart overlay, undo, source integrity and local agent tools.')
} finally {
  if (child.exitCode === null) {
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }
  assert.equal(dirname(resolve(scratch)), resolve(tmpdir()))
  await rm(scratch, { recursive: true, force: true })
}
