import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runEcologyAgent } from '../server/agent.ts'
import { assessmentInputs, studyArchive } from '../server/ecology.ts'
import { recoveryService } from '../server/recovery.ts'
import { researchClimate } from '../server/workflow-core.ts'

process.env.JINSHA_AGENT_MODEL='off'
const sourceData=fileURLToPath(new URL('../../系统/data/',import.meta.url))
const newData=fileURLToPath(new URL('../data/',import.meta.url))
const {stations,annual,monthly}=await assessmentInputs(sourceData)
const climate=researchClimate({stations,climate:annual},()=>new Map(),0)
const service=recoveryService(newData,()=>assert.fail('read-only check'),false)
const context={
  sourceData,newData,stations,overrides:()=>({}),recovery:async()=>service,
  readAnnual:async query=>({...await studyArchive(sourceData,query),climate}),
  submitRemote:async()=>assert.fail('read questions must not submit jobs')
}
const ask=(prompt,extra={})=>runEcologyAgent({stationId:'leibo',year:2025,scope:'basin',prompt,...extra},context)
const study={plan:'low',base:2022,year:2023,budget:2,drop:.02}

// Original five acceptance questions, now using the full event archive.
for(const [question,expected] of [
  ['干旱后哪些林地恢复更慢',/173 个事前候选.*可判 156 格.*随访缺测未定 9 格/],
  ['比较石鼓和金江街 2023 年 NDVI、降水',/金江街−石鼓.*\+0\.3312.*-41\.6000 mm/],
  ['当前五年新低选站规则的外业名单',/乌东德.*0\.0605.*雷波.*0\.0211/],
  ['石鼓的坡向是多少',/没有坡向字段.*35 m.*林格/],
  ['为什么生态恢复力没有随降水变化',/固定覆盖比例.*clip.*降水未进入.*持续下降/]
]){
  const reply=await ask(question,{study})
  assert.match(reply.answer,expected,question)
  assert.ok(reply.evidence.length)
}

const month=monthly.find(r=>r.station==='石鼓'&&r.year===2025&&r.month===7)
assert.deepEqual([month.precip_mm,month.temp_c],[235,23.59])
for(const question of ['石鼓 2025 年七月降水和气温各是多少？','石鼓2025年7月份的降水、气温','石鼓2025-07气温和降水']){
  const reply=await ask(question,{phase:'plan'})
  assert.match(reply.answer,/石鼓.*2025 年 7 月.*235 mm.*23\.59 °C/s)
  assert.doesNotMatch(reply.answer,/1168\.5|17\.08/)
  assert.ok(reply.evidence.some(row=>row.detail.includes('climate_monthly.json')))
}
assert.match((await ask('石鼓2025年13月气温')).answer,/1.*12/)
assert.match((await ask('石鼓2025年7月NDVI')).answer,/月.*NDVI/)
assert.match((await ask('石鼓2025年7月15日降水')).answer,/逐日|日值/)
assert.match((await ask('石鼓 2014 年 7 月降水')).answer,/研究窗口/)
assert.match((await ask('石鼓 2026 年 NDVI')).answer,/研究窗口/)
assert.match((await ask('全流域2025年有多少站降水超过1950毫米？')).answer,/20 个有效对象中，0 个年降水量/)
assert.match((await ask('2025年全流域哪些站气温高于20毫米？')).answer,/单位/)
assert.match((await ask('2025 年升温两度 EEI 怎么变',{compareYear:2020})).answer,/同年基准.*EEI.*变化 0 分/s)
assert.match((await ask('石鼓2025年如果降水减少10%，EEI 会变多少？')).answer,/20%.*未按其他/)
const julyHistory=[{prompt:'石鼓2025年7月气温',stationIds:['shigu']}]
assert.match((await ask('那降水呢？',{history:julyHistory})).answer,/石鼓 2025 年 7 月.*235 mm/)
assert.match((await ask('那全年降水呢？',{history:julyHistory})).answer,/年降水量.*1168\.5/)
const none='全流域2025年降水超过1950的有多少站？'
const empty=await ask(none)
assert.deepEqual(empty.stationIds,[])
assert.match((await ask('那这些站的NDVI呢？',{history:[{prompt:none,action:empty.action,stationIds:[]}]})).answer,/没有可用的站点/)

const prompt='2020 到 2025 年 NDVI 降幅前三站'
const ranked=await ask(prompt)
assert.deepEqual(ranked.stationIds,['leibo','yanyuan','huili'])
const history=[{prompt,action:ranked.action,stationIds:ranked.stationIds,metrics:['ndvi']}]
const follow=await ask('那三站的降水呢？',{history})
assert.deepEqual(follow.results.map(row=>row.stationId),ranked.stationIds)
for(const row of follow.results){
  const value=year=>annual.find(m=>m.station===row.station&&m.year===year).precip_mm
  assert.deepEqual([row.current,row.earlier],[value(2025),value(2020)])
}
const chosen=await ask('所选站点哪些需要复核？',{scope:'stations',stationIds:'shigu,leibo'})
assert.match(chosen.answer,/2 站中/)
assert.match((await ask('本站2025年NDVI',{scope:'stations',stationIds:'shigu,leibo'})).answer,/雷波/)
assert.match((await ask('2025年NDVI',{monitorBlock:'noaa'})).answer,/NOAA/)

const event=await ask('石鼓 2021 年 11 月至 2022 年 1 月偏干事件确认回升多少格？')
assert.match(event.answer,/2021-11 至 2022-01.*持续下降 9 格.*确认回升 5 格.*随访缺测未定 4 格/)
assert.ok(event.evidence.every(row=>row.url.includes(event.study.runId)))
assert.match((await ask('木里2023年4月偏干事件回升多少格？')).answer,/多个|多个时段|2 个时段/)
assert.match((await ask('木里2023年4月至6月偏干事件回升多少格？')).answer,/2023-04 至 2023-06.*确认回升 1 格/)
assert.match((await ask('岗拖干旱后恢复更慢吗？')).answer,/岗拖.*0|岗拖.*没有/)
assert.match((await ask('雷波偏干事件确认回升多少格？')).answer,/雷波.*样区/)
for(const [question,expected] of [
  ['NOAA 观测可以代替研究站年降水吗？',/NOAA.*不能/],
  ['月表怎么核对年降水？',/12.*月.*年/],
  ['换用台账会影响 EEI 吗？',/台账.*降水.*EEI/],
  ['为什么绿度变好，EEI 反而下降？',/NDVI.*EEI.*降水/],
  ['证据包里有哪些文件？',/manifest\.json.*review\.csv/s],
  ['怎样让同事按原条件复算？',/evidence\.json.*原条件/s],
  ['运行哈希不同怎么办？',/哈希.*修订/],
  ['本项目为谁而做？',/流域生态科研团队/],
  ['本项目一共有多少站？',/20 个项目站/],
  ['可以帮我提交 Sentinel-2 任务吗？',/没有提交/]
])assert.match((await ask(question)).answer,expected,question)
console.log('Agent verified against monthly and annual archives, recovery runs, handoff workflow, and all five original acceptance questions.')
