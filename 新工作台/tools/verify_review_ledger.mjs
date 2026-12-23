import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {strFromU8,unzipSync} from 'fflate'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {ledgerXlsx} from '../src/ledger-workbook.ts'
import {
  initialLedger,validLedger,ledgerReady,taskLabel,checkIssue,reviseTask,followUp,evidenceLabel,
} from '../src/review-ledger.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)),false)
const event=store.catalog.primary.find(e=>e.area==='shigu'&&e.start==='2021-11'&&e.end==='2022-01')
const {info,cells:rows}=store.run(event.runId)
const cx={info,rows,selection:event.runId+'?status=drop',visible:rows.filter(c=>c.status==='unknown')}
const s=initialLedger(cx)
assert.equal(validLedger(cx,s),true)
assert.equal(s.tasks.length,9)
assert.equal(new Set(s.tasks.map(t=>t.key)).size,9)
assert.equal(s.tasks.filter(t=>t.job==='遥感判读员').length,5)
assert.equal(s.tasks.flatMap(t=>t.checks).length,16)
for(const t of s.tasks.filter(t=>t.checks.length))assert.deepEqual(t.checks.map(c=>c.step),[4,6,7,8])
const first=s.tasks[0],second=s.tasks[1]
assert.equal(first.cellId,'R16C10')
assert.equal(second.cellId,'R16C11')
assert.deepEqual(followUp(cx,rows.find(c=>c.id===second.cellId)).slice(0,3).map(f=>f.delta),[-.00075,-.00415,-.05085])
assert.equal(taskLabel(s,first.cellId),'资料核查员 · 待领取')
assert.equal(ledgerReady(s),false)
assert.throws(()=>reviseTask(s,first,'提交'),/领取人/)
const fields={owner:'Test1',due:'2026-12-20',source:'=测试 <目录> & 检索范围'}
assert.throws(()=>reviseTask(s,{...first,...fields},'提交'),/第 4 期/)
assert.throws(()=>reviseTask(s,{...second,...fields},'提交'),/后续/)
const search={...first.checks[0],result:'有可用资料',reason:'模拟查证',scene:'测试场景',quality:'云影掩膜',coverage:'80.5'}
assert.match(checkIssue({...search,date:'2022-03-21'}),/超出/)
assert.match(checkIssue({...search,coverage:'101'}),/有效覆盖/)
assert.equal(checkIssue({...search,date:search.start}),'')
const assigned=reviseTask(s,{...first,...fields},'保存')
assert.throws(()=>reviseTask(assigned,first,'提交'),/草稿 v0，当前 v1/)
assert.equal(validLedger(cx,assigned),true)
const submitted=reviseTask(assigned,{...assigned.tasks[0],checks:first.checks.map(c=>({...c,result:'查无可用资料',reason:'测试用排除记录'}))},'提交')
assert.equal(evidenceLabel(submitted.tasks[0]),'证据不足')
assert.throws(()=>reviseTask(submitted,submitted.tasks[0],'通过','Ｔｅｓｔ 1','测试'),/不能复核/)
assert.throws(()=>reviseTask(submitted,submitted.tasks[0],'通过','Test2'),/意见/)
const returned=reviseTask(submitted,submitted.tasks[0],'退回','Test2','重查')
assert.equal(validLedger(cx,returned),true)
let all=returned
for(const task of returned.tasks){
  const checks=task.checks.map(c=>({...c,result:'查无可用资料',reason:'测试用排除记录'}))
  const pending=reviseTask(all,{...task,...fields,checks,note:'仅供测试'},'提交')
  all=reviseTask(pending,pending.tasks.find(t=>t.key===task.key),'通过','Test2','测试意见')
}
assert.equal(ledgerReady(all),true)
assert.equal(validLedger(cx,JSON.parse(JSON.stringify(all))),true)
assert.equal(all.tasks[0].decisions.length,2)
assert.equal(evidenceLabel(all.tasks[0]),'证据不足')
assert.equal(ledgerReady(reviseTask(all,all.tasks[0],'重新编辑')),false)
const restart={...all,tasks:all.tasks.map(t=>({...t,stage:'草稿',revision:0,decisions:[],updatedAt:'',history:undefined}))}
assert.equal(validLedger(cx,restart),true)
assert.equal(ledgerReady(restart),false)
assert.equal(validLedger(cx,{...restart,tasks:restart.tasks.map(t=>({...t,stage:'通过'}))}),false)
assert.equal(validLedger(cx,{...restart,tasks:restart.tasks.map(t=>({...t,updatedAt:null}))}),false)
for(const tamper of [
  s=>s.batch='wrong',s=>s.tasks.pop(),s=>s.tasks[0]=s.tasks[1],s=>s.tasks[0].checks.pop(),
  s=>s.tasks[0].checks[0].start='2022-03-20',s=>s.tasks[0].checks[0].result='待查',
  s=>s.tasks[0].decisions.at(-1).reviewer='test1',s=>s.tasks[0].decisions.pop(),s=>s.tasks[0].due='2026-02-29',
  s=>s.tasks[0].key='wrong',s=>s.tasks[0].checks[0].result='有可用资料',
]){
  const copy=structuredClone(all)
  tamper(copy)
  assert.equal(validLedger(cx,copy),false)
}
const files=unzipSync(ledgerXlsx(cx,all))
const sheet=i=>strFromU8(files['xl/worksheets/sheet'+i+'.xml'])
assert.deepEqual([1,2,3,4].map(i=>sheet(i).match(/<row /g).length),[10,17,73,32])
const editable=reviseTask(all,all.tasks[0],'重新编辑')
const revised=reviseTask(editable,{...editable.tasks[0],owner:'Test3',note:'新经办人的理由',
  checks:editable.tasks[0].checks.map(c=>({...c,reason:'新检索理由'}))},'保存')
assert.ok(validLedger(cx,JSON.parse(JSON.stringify(revised))))
assert.ok(revised.tasks[0].history.some(h=>h.owner==='Test1'&&h.checks.some(c=>c.reason==='测试用排除记录')))
assert.equal(revised.tasks[0].owner,'Test3')
assert.equal(revised.tasks[0].checks[0].reason,'新检索理由')
assert.ok(sheet(1).includes('=测试 &lt;目录&gt; &amp; 检索范围')&&!sheet(1).includes('<f>'))
assert.ok(sheet(2).indexOf('R20C14')<sheet(2).lastIndexOf('R16C10'))
for(const {runId} of store.catalog.primary){
  const run=store.run(runId)
  const context={info:run.info,rows:run.cells,selection:runId+'?status=drop'}
  const ledger=initialLedger(context)
  assert.equal(ledger.tasks.length,run.info.totals.declined)
  assert.equal(validLedger(context,ledger),true)
  if(!ledger.tasks.length)assert.equal(ledgerReady(ledger),false)
}
console.log('会审台账通过 · 9 格 / 16 项补查 / 72 条随访，复核分离、过期版本、文件校验、全事件任务范围')
