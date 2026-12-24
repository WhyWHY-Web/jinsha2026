import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {validExtractedClaims,claimModel} from '../server/claim-analysis.ts'
import {checkClaims,describeUnderstanding,initialClaims,rulesOnly,validClaims} from '../src/claim-review.ts'

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,rows:cells,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}

// 1. PDF Page 2-3 verbatim 20 sentences + example
const pdfCorrect=[
  '有5个林格的绿度首次回到了回升线以上',
  '九个持续降绿的林格里，五个后来达到过回升线',
  '还有4个林格因为影像缺失没法下结论',
  '可以判断的林格一共165个',
  '本次事件纳入173个林格，其中165个可判',
  'R16C11在第2期首次达到回升线，但第3期又掉下去了',
  '共有九格出现持续下降',
  '达线不代表森林已经恢复',
  '缺测的格子目前无法确定是否回升',
  '第二期新增四格首次达线',
  '石鼓南侧可以判断的林格一共165个，九格持续下降的林子里有五格绿度后来回到了回升线以上。'
]

const pdfErrors=[
  '五个林格的植被已经长回来了',
  '旱情过后大部分林子都缓过来了',
  '剩下4格情况仍在恶化',
  '这次干旱让森林受到了不可逆的破坏',
  '九个林格全部回到了旱前状态',
  'R16C11此后一直保持稳定',
  '有7个林格首次达线',
  '绿度下降主要是气候偏干的结果',
  '4个缺测林格可以认为没有恢复',
  '恢复率达到百分之百'
]

// 2. Additional independent held-out natural paraphrases (20 correct + 20 errors)
const extraCorrect=[
  '石鼓南侧本次纳入173个林格',
  '全事件173个林格中有165个可判',
  '持续下降的9格里共有5格达到过回升线',
  '有4格因影像缺失目前无法判断',
  'R19C14在第3期首次回到回升线以上',
  '第2期新增4格达到回升线，第3期新增1格首次达线',
  '截至第3期累计5格首次回升到线',
  'R17C12首次达线后，在后续期次又再次低于回升线',
  '首次回升到线不能证明生态完全恢复',
  '随访缺测不能判为持续退化',
  'R16C10第4期和第6期均缺测',
  '这次复核的9格中有5格首次回升到线',
  'R16C11在第3期回落',
  '共有5个林格曾到达回升线',
  '其中4个林格目前无法确定是否回升',
  '第3期累计有5格首次达线',
  '石鼓南侧有9格出现持续降绿',
  '本次事件165格可判，9格持续下降',
  'R18C12目前属于影像缺失未定',
  '九个持续下降的林格中，五个首次回到回升线以上'
]

const extraErrors=[
  '6个林格的植被已经长回来了',
  '全流域森林都已经恢复正常',
  '9个持续下降的林格全部彻底恢复了',
  '缺测的4个格子其实都在持续退化',
  '这批林格的恢复率达到了100%',
  '干旱直接造成了9格受灾林地损毁',
  '石鼓南侧有6格首次达线',
  'R16C10已经完全恢复如初',
  'R19C14在第2期就已经首次达线',
  'R16C11从第2期以后一直保持稳定没有回落',
  '这次减绿主要是连续干旱所致',
  '大多林子都已经缓过来了',
  '5个林格并未首次达线',
  '4个林格并非缺测未定',
  '奔子栏样区有5格首次回到回升线以上',
  '有3格因随访缺测没法下结论',
  '共有10格出现持续下降',
  '全事件可以判断的林格一共170个',
  '剩下的4个林格可以认定没有恢复',
  '这次旱情让该区域植被受到了永久性林损'
]

function isSentenceSupported(text){
  const rows=checkClaims(cx,text)
  return rows.length>0&&rows.every(r=>r.verdict==='支持')
}

function hasSpecificError(text){
  const rows=checkClaims(cx,text)
  if(!rows.length)return false
  if(rows.every(r=>r.verdict==='支持'))return false
  return rows.some(r=>r.verdict!=='支持'&&r.gaps.length>0&&!r.gaps.every(g=>g.includes('未识别出可核对的断言')))
}

let pdfPass=0
for(const s of pdfCorrect){
  const ok=isSentenceSupported(s)
  if(ok)pdfPass++
  else console.error('PDF correct missed:',s,checkClaims(cx,s).map(r=>({t:r.text,v:r.verdict,g:r.gaps,u:r.understanding})))
}
let pdfErrLeak=0,pdfErrSpecific=0
for(const s of pdfErrors){
  if(isSentenceSupported(s)){
    pdfErrLeak++
    console.error('PDF error leaked:',s)
  }
  if(hasSpecificError(s))pdfErrSpecific++
  else console.error('PDF error nonspecific:',s,checkClaims(cx,s).map(r=>({t:r.text,v:r.verdict,g:r.gaps})))
}

assert.equal(pdfErrLeak,0,'PDF 错误句放行必须为 0')
assert.ok(pdfPass/pdfCorrect.length>=0.8,`PDF 正确句识别率过低: ${pdfPass}/${pdfCorrect.length}`)
assert.ok(pdfErrSpecific/pdfErrors.length>=0.8,`PDF 错误句具体指出问题比例过低: ${pdfErrSpecific}/${pdfErrors.length}`)

const allCorrect=[...pdfCorrect,...extraCorrect]
const allErrors=[...pdfErrors,...extraErrors]
const totalPass=allCorrect.filter(isSentenceSupported).length
const totalLeak=allErrors.filter(isSentenceSupported).length
const totalSpecific=allErrors.filter(hasSpecificError).length

assert.equal(totalLeak,0,'全测试集错误句放行必须为 0')
assert.ok(totalPass/allCorrect.length>=0.8,`正确句识别率过低: ${totalPass}/${allCorrect.length}`)
assert.ok(totalSpecific/allErrors.length>=0.8,`错误句指出问题比例过低: ${totalSpecific}/${allErrors.length}`)

// 3. Verify model extraction validation and fallback, plus human understanding override
const sample='九个持续降绿的林格里，五个后来达到过回升线'
const goodExtract=[
  {quote:'九个持续降绿的林格里',scope:'context_prefix',cells:[],count:9,claim:'decline',negated:false,period:null},
  {quote:'五个后来达到过回升线',scope:'declined_batch',cells:[],count:5,claim:'first_reach',negated:false,period:null}
]
assert.ok(validExtractedClaims(goodExtract,sample))
assert.equal(validExtractedClaims([{...goodExtract[0],quote:'编造的子串'}],sample),null)
assert.equal(validExtractedClaims([{...goodExtract[0],claim:'bad_claim'}],sample),null)

const metaWithModel={...rulesOnly,model:claimModel,calls:1,extracted:validExtractedClaims(goodExtract,sample)}
const rowsModel=checkClaims(cx,sample,metaWithModel)
assert.ok(rowsModel.every(r=>r.verdict==='支持'))
assert.match(describeUnderstanding(rowsModel[1].understanding),/持续下降批.*5 格.*首次达线/)

// Human override re-evaluates through deterministic rules and passes validClaims
const now=new Date().toISOString()
const overriddenMeta={...rulesOnly,overrides:{1:{claim:'first_reach',count:7}}}
const overriddenRows=checkClaims(cx,sample,overriddenMeta)
assert.equal(overriddenRows[1].verdict,'矛盾')
assert.ok(validClaims(cx,{...initialClaims(cx),draft:sample,checkedAt:now,meta:overriddenMeta,rows:overriddenRows}))

console.log(`Natural claims verified: PDF=${pdfPass}/${pdfCorrect.length} pass, ${pdfErrLeak} leak, ${pdfErrSpecific}/${pdfErrors.length} specific; Full=${totalPass}/${allCorrect.length} pass, ${totalLeak} leak, ${totalSpecific}/${allErrors.length} specific.`)
