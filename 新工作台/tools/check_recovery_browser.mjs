import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {checkYears} from './check_year_browser.mjs'

const selectedQuery='board=study&mode=recovery&pane=meeting'
const button=(root,name)=>root.getByRole('button',{name,exact:true})
const api=(page,path,body)=>page.evaluate(async ({path,body})=>{
  const response=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  return {status:response.status,data:await response.json()}
},{path,body})
async function read(page,path,body){
  const {status,data}=await api(page,path,body)
  assert.equal(status,200,path+' '+String(data.error||''))
  return data
}
async function assistant(page,runId){
  const checks=[
    ['干旱后哪些林地恢复更慢',[/173/,/156/,/9/,/缺测|未定/,/排名|快慢|排序/],{}],
    ['比较石鼓和金江街 2023 年 NDVI、降水',[/0\.3312/,/41\.6/],{}],
    ['当前五年新低选站规则的外业名单',[/乌东德/,/雷波/,/0\.0605/,/0\.0211/],{study:{plan:'low',base:2022,year:2023,drop:.02,budget:2}}],
    ['石鼓的坡向是多少',[/站点/,/坡向/,/35 m/],{}],
    ['为什么生态恢复力没有随降水变化',[/0\.55f/,/0\.15b/,/覆盖/],{}],
  ]
  const ask=(prompt,extra)=>read(page,'/api/ecology/agent',{prompt,year:2023,scope:'basin',scenario:'baseline',stationId:'shigu',...extra})
  const queries=[]
  for(const [prompt,terms,extra] of checks){
    const {answer,evidence,results}=await ask(prompt,extra)
    for(const re of terms)assert.match(answer,re,prompt+' '+answer)
    assert.ok(evidence.some(e=>e.url)||results?.length,prompt)
    queries.push({prompt,answer,evidence})
  }
  const group=await ask('比较不同海拔、坡向和土壤背景下的恢复能力',{study:{recovery:{runId}}})
  for(const name of ['偏南','偏北','表土黏粒 < 25%','低于 2500 m']){
    const link=group.evidence.find(e=>e.label===name)
    assert.ok(link?.url.includes('grid_'),name)
  }
  const none=await ask('低海拔偏南坡林地的恢复情况',{study:{recovery:{runId}}})
  assert.equal(none.study.totals.included,0)
  assert.match(none.answer,/无候选|无样本/)
  const conflict=await ask('低海拔偏南坡林地的恢复情况',{study:{recovery:{runId,where:'altitude=high'}}})
  assert.match(conflict.answer,/当前筛选不一致/)
  const old=await ask(checks[0][0],{study:{recovery:{runId,selection:'invalid'}}})
  assert.match(old.answer,/指纹不一致/)
  return queries
}

export async function checkRecovery(browser,origin,output,{snapshot=false,isolated=false,inject=false}={}){
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1440,height:900},reducedMotion:'reduce',acceptDownloads:true})
  const report={origin,snapshot,layouts:[],errors:[],external:[],staticLeaks:[]}
  const page=await context.newPage()
  page.setDefaultTimeout(18000)
  await mkdir(output,{recursive:true})
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(!url.protocol.startsWith('http'))return route.continue()
    if(url.origin!==new URL(origin).origin){report.external.push(url.hostname);return route.abort()}
    if(snapshot&&url.pathname.startsWith('/api/'))report.staticLeaks.push(url.pathname)
    return route.continue()
  })
  page.on('pageerror',e=>report.errors.push(String(e)))
  const root=page.locator('.rg-shell')
  const use=q=>page.goto(new URL('?online=0&model=0&'+q,origin).href,{waitUntil:'domcontentloaded'})
  const ready=async key=>page.waitForFunction(key=>new URL(location.href).searchParams.has(key),key)
  const screenshot=label=>page.screenshot({path:join(output,'recovery-'+label+'.png')})
  const step=async(name,fn)=>{
    report.last=name
    await fn()
    console.log('Recovery browser passed · '+name)
  }
  try{
    let id,info
    await step('森林会审双页与证据交互',async()=>{
      await use(selectedQuery)
      await page.locator('.mt-landing, .claim-review').first().waitFor()
      if(await page.locator('.mt-landing').isVisible()){
        await page.locator('.mt-landing-actions button[type="submit"]').click()
        await page.locator('.claim-review').waitFor()
      }
      await ready('runId')
      id=new URL(page.url()).searchParams.get('runId')
      report.runId=id
      assert.match(id,/^[a-f0-9]{32}$/)
      info=await read(page,'/api/recovery/runs/'+id)
      await page.locator('#mt-stage-evidence').click()
      await page.locator('.mt-readings strong').first().waitFor()
      assert.match(await root.locator('.rg-foot').innerText(),snapshot?/公开只读快照/:/本机研究服务|只读研究服务/)
    })
    await step('助手五问与锁定',async()=>{
      report.questions=await assistant(page,id)
      await page.locator('.assistant-launch').click()
      const lock=page.getByRole('checkbox',{name:'锁定提问条件'})
      await lock.check()
      const form=page.locator('.global-agent:visible')
      await form.locator('textarea:visible').last().fill('干旱后哪些林地恢复更慢')
      await button(form,'发送').last().click()
      await form.locator('.agent-response').filter({hasText:/173/}).last().waitFor()
      await screenshot('assistant')
      await lock.uncheck()
      await form.getByText(/历史回答 · 条件已解锁/).waitFor()
      assert.equal(await form.locator('.agent-turn .eco-evidence').count(),0)
      await page.keyboard.press('Escape')
      await page.locator('.assistant-launch').click()
      await use('scene=methods&dataTab=sources')
      await page.getByRole('table',{name:'森林恢复样区校验'}).waitFor()
      await page.getByText(/岗拖南侧 · 事前林地 0/).waitFor()
    })
    await step('全期评估、年度双图、颜色与跨页联动',async()=>{report.years=await checkYears(page,origin,output,{snapshot,isolated})})
    if(inject)await step('故障、超时及重试',async()=>{
      for(const [status,txt] of [[503,'暂时无法读取'],[403,'访问权限受限'],[409,'版本不一致'],[408,'读取超时']]){
        if(status===408)await page.addInitScript(()=>{
          const original=window.fetch
          window.fetch=async(u,...args)=>{
            if(String(u)==='/api/recovery/catalog'){window.fetch=original;throw new DOMException('test','TimeoutError')}
            return original(u,...args)
          }
        })
        else if(status===409)await page.route('**/api/recovery/runs/'+id,r=>r.fulfill({json:{...info,algorithm:'invalid'}}),{times:1})
        else await page.route('**/api/recovery/catalog',r=>r.fulfill({status,json:{error:'故障演练'}}),{times:1})
        await use(selectedQuery)
        await root.locator('[role=alert]').filter({hasText:txt}).waitFor()
        await button(root,'重新载入').click()
        await root.locator('[role=alert]').waitFor({state:'detached'})
        await page.locator('.mt-observations').waitFor({state:'attached'})
      }
    })
    assert.deepEqual(report.errors,[])
    assert.deepEqual(report.staticLeaks,[])
    assert.deepEqual(report.external,[])
    report.complete=true
    return report
  }catch(error){
    await screenshot('failed').catch(()=>{})
    report.failure=error.stack
    report.location=page.url()
    throw error
  }finally{
    await writeFile(join(output,'recovery-browser.json'),JSON.stringify(report,null,2))
    await context.close()
  }
}
