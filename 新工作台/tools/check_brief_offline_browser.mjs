import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {unzipSync} from 'fflate'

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
    await page.getByRole('combobox',{name:'当前林格',exact:true}).waitFor()
    assert.equal(await page.title(),await page.locator('h1').innerText().then(s=>s.replace(/\s+/g,'')))
    const ai=page.getByText('旱后森林恢复了吗？核对你的简报有没有说过头',{exact:true})
    await ai.waitFor();assert.ok((await ai.boundingBox()).y<720)
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;r.active.postMessage('jinsha-warm')})
    await page.waitForFunction(()=>window.__briefCacheReady===true,{},{timeout:90000})
    await page.close()
    setOriginOffline(true)
    await context.setOffline(true)
    page=await context.newPage();page.setDefaultTimeout(25000)
    await page.goto(home,{waitUntil:'domcontentloaded'})
    await page.getByRole('button',{name:'核对一句简报',exact:true}).click()
    await page.getByRole('textbox',{name:/待审原文/}).fill('5格首次达线不代表完全恢复。缺测不能判为退化。')
    await page.getByRole('button',{name:'逐句核查',exact:true}).click()
    assert.equal(await page.locator('.claim-parts button').count(),2)
    for(const text of await page.locator('.claim-parts button').allTextContents())assert.match(text,/规则 支持/)
    await page.getByRole('button',{name:'巡林预查',exact:true}).click()
    const years=page.getByRole('group',{name:'切换同季影像',exact:true})
    for(const year of ['2019','2021','2022','2025']){
      await years.getByRole('button',{name:year,exact:true}).click()
      const url=await page.locator('.pt-study svg image').first().getAttribute('href')
      assert.ok(await page.evaluate(async url=>{const r=await fetch(url);return r.ok&&(await r.arrayBuffer()).byteLength>1000},url))
    }
    await page.getByRole('button',{name:'收起样区',exact:true}).click()
    await page.getByRole('button',{name:'签发交接',exact:true}).click()
    const downloading=page.waitForEvent('download')
    await page.getByRole('button',{name:'下载待审稿交接包',exact:true}).click()
    const download=await downloading,path=join(output,'offline-brief.zip')
    await download.saveAs(path)
    const files=unzipSync(new Uint8Array(await readFile(path)))
    assert.equal(Object.keys(files).length,10)
    assert.ok(files['一页会审简报.pdf'].length>1000)
    await page.screenshot({path:join(output,'offline-brief-1280.png'),animations:'disabled'})
    assert.deepEqual(errors,[])
    console.log('Offline brief: closed-origin cold start, rules, four imagery dates, 10-file ZIP/PDF, first-screen AI and title/H1 passed.')
  }finally{setOriginOffline(false);await context.close()}
}
