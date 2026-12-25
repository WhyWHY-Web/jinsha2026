import assert from 'node:assert/strict'
import {join} from 'node:path'

export async function checkBriefOffline(browser,origin,output,setOriginOffline){
  const context=await browser.newContext({viewport:{width:1280,height:720},acceptDownloads:true,reducedMotion:'reduce'})
  const errors=[]
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
  await context.route('https://**/*',r=>r.abort())
  await context.addInitScript(()=>navigator.serviceWorker?.addEventListener('message',e=>{
    if(e.data?.type==='jinsha-status')window.__briefCacheReady=e.data.ready
  }))
  let page=await context.newPage();page.setDefaultTimeout(25000)
  try{
    const home=new URL('?board=study&mode=recovery&pane=meeting&online=0&model=0',origin).href
    await page.goto(home,{waitUntil:'domcontentloaded'})
    await page.locator('.mt-landing').waitFor()
    assert.equal(await page.title(),await page.locator('h1').innerText().then(s=>s.replace(/\s+/g,'')))
    const ai=page.locator('.mt-landing-prop').filter({hasText:'贴一段生态简报'})
    await ai.waitFor();assert.ok((await ai.boundingBox()).y<720)
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;r.active.postMessage('jinsha-warm')})
    await page.waitForFunction(()=>window.__briefCacheReady===true,{},{timeout:90000})
    await page.close()
    setOriginOffline(true)
    await context.setOffline(true)
    page=await context.newPage();page.setDefaultTimeout(25000)
    await page.goto(home,{waitUntil:'domcontentloaded'})
    await page.getByRole('textbox',{name:/待审原文/}).fill('5格首次达线不代表完全恢复。缺测不能判为退化。')
    await page.getByRole('button',{name:'逐句核查',exact:true}).click()
    await page.locator('.claim-parts button').first().waitFor()
    assert.equal(await page.locator('.claim-parts button').count(),2)
    for(const text of await page.locator('.claim-parts button').allTextContents())assert.match(text,/规则 支持/)
    await page.locator('#mt-stage-evidence').click()
    await page.getByRole('combobox',{name:'当前林格',exact:true}).waitFor()
    await page.locator('.mt-readings strong').first().waitFor()
    await page.screenshot({path:join(output,'offline-brief-1280.png'),animations:'disabled'})
    assert.deepEqual(errors,[])
    console.log('Offline brief: closed-origin cold start, rules, offline cell evidence, first-screen AI and title/H1 passed.')
  }finally{setOriginOffline(false);await context.close()}
}
