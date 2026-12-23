import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {unzipSync,strFromU8} from 'fflate'
import {reviewVersion,services} from '../server/ai-evidence.ts'
const require=createRequire(import.meta.url)
const {chromium}=require(process.env.JINSHA_PLAYWRIGHT_MODULE||'playwright-core')
const origin=process.env.JINSHA_BRIEF_ORIGIN||'http://127.0.0.1:5173/'
const output=resolve(process.env.JINSHA_BROWSER_OUTPUT||'../调研/双方案落实-20261223/brief-browser')
await mkdir(output,{recursive:true})
const browser=await chromium.launch({headless:true,executablePath:process.env.JINSHA_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--no-proxy-server','--use-angle=swiftshader']})
const report={checks:[],errors:[],viewports:[],simulatedAI:true}
const context=await browser.newContext({viewport:{width:1280,height:720},acceptDownloads:true,reducedMotion:'reduce'})
const page=await context.newPage()
page.setDefaultTimeout(20000)
page.on('pageerror',e=>report.errors.push(e.message))
const button=name=>page.getByRole('button',{name,exact:true})
const waitText=text=>page.getByText(text,{exact:false}).first().waitFor()
async function visit(target=page){
  await target.goto(new URL('?online=0&model=0',origin).href,{waitUntil:'domcontentloaded'})
  await target.getByRole('combobox',{name:'当前林格',exact:true}).waitFor()
}
try{
  await visit()
  assert.equal(await page.title(),(await page.locator('h1').textContent()).trim())
  for(const [width,height] of [[360,844],[390,844],[768,1024],[1280,720],[1366,768],[1920,1080]]){
    await page.setViewportSize({width,height})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const readings=await page.locator('.mt-plot svg').evaluate(svg=>{
      const bounds=svg.getBoundingClientRect()
      return [...svg.querySelectorAll('text')].map(t=>{
        const box=t.getBoundingClientRect(),matrix=t.getScreenCTM()
        return {text:t.textContent,fontPx:parseFloat(getComputedStyle(t).fontSize)*Math.hypot(matrix.a,matrix.b),
          inside:box.left>=bounds.left-1&&box.right<=bounds.right+1&&box.top>=bounds.top-1&&box.bottom<=bounds.bottom+1}
      })
    })
    assert.ok(readings.length&&readings.every(t=>t.fontPx>=14&&t.inside),JSON.stringify({width,readings}))
    const marker=await page.locator('.app-aigc').boundingBox()
    assert.ok(marker&&marker.x>=0&&marker.x+marker.width<=width,'AI 标识被裁切 '+width)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    await page.screenshot({path:join(output,'evidence-'+width+'.png'),animations:'disabled'})
    report.viewports.push({width,height,screen:'evidence',axis:readings})
  }
  await page.setViewportSize({width:1280,height:720})
  await page.locator('.mt-periods button').first().focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('.mt-periods button').nth(1).getAttribute('aria-pressed'),'true')
  report.checks.push('标题与 H1、六档首屏、实际轴字号至少14px、标识与键盘期次')
  assert.match(await page.locator('.mt-period-summary').textContent(),/新增 4.*累计 4.*有效 9\/9/)
  await page.locator('.mt-periods button').nth(3).click()
  assert.match(await page.locator('.mt-period-summary').textContent(),/新增 0.*累计 5.*有效 0\/9/)
  report.checks.push('当前期新增、累计和有效分母')
  await button('核对一句简报').click()
  const draft=page.getByRole('textbox',{name:/待审原文/})
  await draft.fill('5格首次达线，4格缺测未定。R16C11 已完全恢复。缺数据的四格肯定越来越糟。')
  const consent=page.getByLabel('将脱敏句子和对应证据发送给智谱复核')
  assert.equal(await consent.isChecked(),false)
  let requests=[]
  let failed=true
  await page.route('**/__jinsha_ai',async route=>{
    const input=route.request().postDataJSON();requests.push(input)
    let result
    if(input.sentence.startsWith('5格'))result={issue:null}
    else if(input.sentence.startsWith('R16C11'))result={type:'越权结论',evidenceIds:['followup/R16C11'],
      rewrite:'R16C11 第 2 期首次达线。R16C11 第 3 期再次低于回升线。',confidence:.8}
    else{
      if(failed){failed=false;return route.fulfill({status:502,body:''})}
      result={type:'无依据',evidenceIds:['summary'],rewrite:'4 格随访缺测未定。',confidence:.8}
    }
    await route.fulfill({json:{model:input.model,promptVersion:reviewVersion,result,usage:{tokens:317}}})
  })
  await consent.check()
  await page.locator('.claim-send summary').click()
  await waitText('仅本次原句与证据')
  await button('逐句核查').click()
  await waitText('模型完成 2/3 句，1 句仅有规则结果')
  assert.equal(requests.length,3)
  await button('仅重试未完成且未裁决的句子').click()
  await waitText('模型完成 3/3 句，0 句仅有规则结果')
  assert.equal(requests.length,4)
  assert.ok(requests[3].sentence.startsWith('缺数据'))
  report.checks.push('主动启用、预览、部分回退、只重试失败句')
  const form=page.locator('.claim-review form')
  await form.getByLabel('复核人',{exact:true}).fill('浏览器测试代号')
  await form.getByLabel('裁决',{exact:true}).selectOption('保留原句')
  await form.getByLabel('裁决理由',{exact:true}).fill('构造测试：数量与整批证据一致，保留原句。')
  await button('保存意见并到下一条').click()
  await waitText('已记录「5格首次达线」')
  for(const [width,height] of [[360,844],[390,844],[768,1024],[1280,720],[1920,1080]]){
    await page.setViewportSize({width,height})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    assert.ok(overflow<2,'overflow '+width+': '+overflow)
    await page.screenshot({path:join(output,'claims-'+width+'.png'),animations:'disabled'})
    report.viewports.push({width,height,overflow})
  }
  await page.setViewportSize({width:1280,height:720})
  await button('巡林预查').click()
  await button('影像补查').click()
  await button('带入台账 · 候选待判').click()
  await waitText('R16C10 第 4 期已带入')
  await waitText('529/530 像元（99.8%）')
  assert.equal(await page.getByLabel('第 4 期检索结果').inputValue(),'待查')
  await page.screenshot({path:join(output,'candidate-ledger.png'),animations:'disabled'})
  report.checks.push('候选带入台账仍待判、冻结来源可见')
  await button('巡林预查').click();await button('影像补查').click();await button('带入台账 · 候选待判').click()
  await waitText('该候选已带入，未重复添加或覆盖记录')
  await page.getByRole('button',{name:'收起样区',exact:true}).click()
  await button('签发交接').click()
  assert.equal(await button('确认签发').isEnabled(),false)
  await page.getByText('独立试用与接手工具',{exact:true}).click()
  const trialDownload=page.waitForEvent('download')
  await button('下载真实试用空白工具').click()
  const trialPath=join(output,'真实试用空白工具.zip')
  await (await trialDownload).saveAs(trialPath)
  const trialFiles=unzipSync(new Uint8Array(await readFile(trialPath)))
  assert.equal(Object.keys(trialFiles).length,7)
  assert.equal(strFromU8(trialFiles['01 试用轮次.csv']).trim().split(/\r?\n/).length,19)
  assert.equal(strFromU8(trialFiles['02 逐句观察.csv']).trim().split(/\r?\n/).length,181)
  assert.equal(strFromU8(trialFiles['03 判定依据.csv']).trim().split(/\r?\n/).length,31)
  report.checks.push('独立试用空白手册、排班、逐句和判据表可下载')
  const download=page.waitForEvent('download')
  await button('下载待审稿交接包').click()
  const pack=await download,zipPath=join(output,'待审稿交接包.zip')
  await pack.saveAs(zipPath)
  const files=unzipSync(new Uint8Array(await readFile(zipPath)))
  assert.equal(Object.keys(files).length,10)
  const json=strFromU8(files['meeting.json']),data=JSON.parse(json)
  assert.equal(data.evidence.cells.length,9)
  assert.equal(data.state.claims.attempts.length,4)
  assert.equal(data.state.claims.attempts.filter(a=>a.status==='收到').reduce((sum,a)=>sum+a.tokens,0),951)
  assert.ok(data.state.claims.rows[0].decidedAt)
  assert.equal(data.state.ledger.tasks.flatMap(t=>t.checks).filter(c=>c.candidate).length,1)
  assert.equal(data.state.ledger.tasks.flatMap(t=>t.checks).length,16)
  await writeFile(join(output,'一页会审简报.pdf'),files['一页会审简报.pdf'])
  const other=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:'reduce'})
  const receiver=await other.newPage();receiver.setDefaultTimeout(20000)
  await visit(receiver);await receiver.getByRole('button',{name:'签发交接',exact:true}).click()
  await receiver.locator('input[type=file][accept=".json"]').setInputFiles({name:'meeting.json',mimeType:'application/json',buffer:Buffer.from(json)})
  await receiver.getByRole('button',{name:'归档本地版并导入',exact:true}).click()
  await receiver.getByText('已重建交接版本，原有浏览器存档保留。',{exact:false}).waitFor()
  assert.equal(await receiver.getByRole('button',{name:'确认签发',exact:true}).isEnabled(),false)
  await receiver.locator('input[type=file][accept=".json"]').setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from(json.replace('99.8','99.7'))})
  await receiver.getByText(/内容校验失败/).waitFor()
  const archived=await receiver.evaluate(async()=>{
    const storage=await import('/src/meeting-storage.ts')
    const selection='14bd85748b407ac0b91c13b462f01f43?status=drop'
    const saved=await storage.readBatch(selection)
    await storage.storeBatch(selection,saved.token,{...saved.state,revision:saved.state.revision+1})
    return (await storage.archives(selection)).length
  })
  assert.ok(archived>=1)
  await other.close()
  report.checks.push('10 文件、9 格整批、候选与模型记录回读、篡改拒绝、未完成禁止签发')
  const lateContext=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:'reduce'})
  const late=await lateContext.newPage();late.setDefaultTimeout(20000)
  await visit(late)
  let deliver
  const gate=new Promise(resolve=>{deliver=resolve})
  await late.route('**/__jinsha_ai',async route=>{
    await gate
    const input=route.request().postDataJSON()
    await route.fulfill({json:{model:input.model,promptVersion:reviewVersion,result:{type:'越权结论',evidenceIds:['followup/R16C11'],
      rewrite:'R16C11 第 2 期首次达线。R16C11 第 3 期再次低于回升线。',confidence:.8}}})
  })
  await late.getByRole('button',{name:'核对一句简报',exact:true}).click()
  await late.getByRole('textbox',{name:/待审原文/}).fill('R16C11已完全恢复。')
  await late.getByLabel('将脱敏句子和对应证据发送给智谱复核').check()
  await late.getByRole('button',{name:'逐句核查',exact:true}).click()
  const ruling=late.locator('.claim-review form')
  await ruling.getByLabel('复核人',{exact:true}).fill('先保存的人工代号')
  await ruling.getByLabel('裁决',{exact:true}).selectOption('要求补证')
  await ruling.getByLabel('裁决理由',{exact:true}).fill('模型仍在等待，人工先要求核对缺口。')
  await late.getByRole('button',{name:'保存意见并到下一条',exact:true}).click()
  deliver()
  await late.getByText('模型完成 0/1 句，1 句仅有规则结果',{exact:true}).waitFor()
  const retained=await late.evaluate(async()=>{
    const {readBatch}=await import('/src/meeting-storage.ts')
    return (await readBatch('14bd85748b407ac0b91c13b462f01f43?status=drop')).state.claims
  })
  assert.equal(retained.rows[0].decision,'要求补证')
  assert.equal(retained.rows[0].ai,undefined)
  assert.match(retained.rows[0].reason,/人工先要求/)
  assert.equal(retained.attempts[0].status,'收到')
  await lateContext.close()
  report.checks.push('迟到模型结果不覆盖已保存人工裁决；请求记录保留')
  assert.deepEqual(report.errors,[])
  report.complete=true
}catch(error){report.failure=error.stack;await page.screenshot({path:join(output,'failed.png')}).catch(()=>{});throw error}
finally{await writeFile(join(output,'brief-browser.json'),JSON.stringify(report,null,2));await browser.close()}
console.log(JSON.stringify(report))
