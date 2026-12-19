import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {readViewQuery} from '../src/view-query.ts'
import {scoped,startMeeting,canReplace,handoff,verifyHandoff,ready} from '../src/meeting-state.ts'
import {reviseTask} from '../src/review-ledger.ts'
import {checkClaims} from '../src/claim-review.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)),false)
const view=readViewQuery('').dashboard.recovery
assert.equal(view.page,'meeting')
const {info,cells:rows}=store.run('14bd85748b407ac0b91c13b462f01f43')
const batch=scoped({info,rows,view,catalog:store.catalog},view.filter)
assert.equal(scoped(batch,{}).visible.length,173)
assert.equal(batch.visible.length,9)
assert.equal(scoped(batch,{status:'unknown'}).visible.length,4)
assert.equal(scoped(batch,{status:'drop',search:'R99'}).visible.length,0)
const state=startMeeting(batch),source='test-observations'
const file=JSON.stringify(await handoff(batch,state,source))
assert.deepEqual(await verifyHandoff(batch,file,source),state)
await assert.rejects(verifyHandoff(batch,file,'changed'),/质量/)
await assert.rejects(verifyHandoff(batch,file.replace('R16C10','R99C99'),source),/校验/)
for(const patch of [s=>s.info.totals.judged--,s=>s.info.event.start='2021-01',s=>s.visible[0].lastValid=999,
  s=>s.visible[0].status='confirmed',s=>s.visible[0].delta.fill(0)]){
  const changed=structuredClone(batch)
  patch(changed)
  await assert.rejects(verifyHandoff(changed,file,source),/不符/)
}
state.recipient='测试接收人'
state.signer='测试负责人'
for(const task of state.ledger.tasks){
  const checks=task.checks.map(item=>({...item,result:'查无可用资料',reason:'测试排除记录'}))
  const submitted=reviseTask(state.ledger,{...task,owner:'测试甲',source:'测试档案',due:'2026-12-20',note:'回归测试',checks},'提交')
  state.ledger=reviseTask(submitted,submitted.tasks.find(t=>t.key===task.key),'通过','测试乙','测试复核意见')
}
assert.equal(ready(batch,state),false)
const now=new Date().toISOString()
state.claims.checkedAt=now
state.claims.rows=checkClaims(batch,state.claims.draft).map(row=>({...row,decision:'接受建议',reason:'测试',reviewer:'测试乙',decidedAt:now}))
assert.equal(ready(batch,state),true)
state.issued=now
assert.equal(canReplace(state,{...state,issued:''}),false)
assert.equal(canReplace(state,{...state,revision:2}),true)
assert.deepEqual(await verifyHandoff(batch,JSON.stringify(await handoff(batch,state,source)),source),state)
state.claims.rows[0].decision='要求补证'
await assert.rejects(handoff(batch,state,source),/签发/)
console.log('Meeting checked: 0/4/9/173, source and evidence drift, sign-off, conflicting versions and reopening.')
