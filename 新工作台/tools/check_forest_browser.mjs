import assert from 'node:assert/strict'
import {writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function checkForest(browser,origin,output,setOriginOffline){
  const snapshot=Boolean(setOriginOffline)
  const name=snapshot?'public':'local'
  const context=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:'reduce',acceptDownloads:true})
  const problems=[]
  context.on('page',p=>p.on('pageerror',e=>problems.push(e.message)))
  if(origin.startsWith('http:'))await context.route('https://**/*',r=>r.abort())
  const visit=async()=>{
    const p=await context.newPage()
    p.setDefaultTimeout(20000)
    await p.goto(new URL('?board=study&mode=recovery&pane=meeting&online=0&model=0',origin).href,{waitUntil:'domcontentloaded'})
    await p.locator('#mt-stage-evidence').click()
    await p.locator('select[aria-label="当前林格"]').waitFor()
    await p.locator('.assistant-launch:visible,.agent-companion:visible').first().click()
    await p.locator('.forest-verdict,.agent-preview .agent-response,.agent-message').first().waitFor()
    assert.ok(await p.locator('.forest-verdict').count(),await p.locator('.agent-thread').textContent())
    return p
  }
  let page
  const shot=id=>page.screenshot({path:join(output,name+'-forest-'+id+'.png')})
  const last=()=>page.locator('.agent-turn').last()
  const button=text=>page.getByRole('button',{name:text,exact:true})
  const send=async(prompt,expected)=>{
    await page.locator('.agent-composer textarea').fill(prompt)
    await button('发送').click()
    await page.waitForFunction(q=>document.querySelector('.agent-turn:last-child .eco-question')?.textContent===q,prompt)
    await last().locator('.agent-response').filter({hasText:expected}).waitFor()
    assert.equal(await last().locator('.eco-question').textContent(),prompt)
  }
  const download=async(label,file)=>{
    const done=page.waitForEvent('download')
    await last().getByRole('button',{name:label,exact:true}).click()
    const path=join(output,name+'-forest-'+file)
    await (await done).saveAs(path)
    return readFile(path,'utf8')
  }
  async function sweep(){
    const results=await page.evaluate(async()=>{
      const ids=Array.from(document.querySelector('select[aria-label="当前林格"]').options,o=>o.value)
      const runId=new URL(location.href).searchParams.get('runId')
      const output=[]
      for(const cell of ids){
        const recovery={page:'meeting',runId,where:'status=drop',selection:runId+'?status=drop',cell}
        for(let step=1;step<=8;step++){
          const r=await fetch('/api/ecology/agent',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({year:2025,scope:'basin',phase:'plan',study:{recovery},prompt:cell+' 第 '+step+' 期为什么是这个结果？'})})
          const {forest,answer}=await r.json()
          if(!forest?.traces[0]?.raw)throw Error(cell+' '+step+' '+answer)
          output.push({cell,step,point:forest.traces[0].points[forest.frame],answer})
        }
      }
      return output
    })
    assert.equal(results.length,72)
    for(const item of results)assert.equal(item.point.step,item.step)
    return results
  }
  try{
    page=await visit()
    const text=await last().textContent()
    assert.match(text,/R16C11.*第 2 期首次达线.*-0\.00075.*-0\.00415.*第 3 期/s)
    for(const [width,height] of [[1366,768],[1920,1080],[1024,768],[768,1024],[390,844],[320,640],[844,390],[1440,900]]){
      await page.setViewportSize({width,height})
      await page.waitForFunction(w=>innerWidth===w,width)
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
      const bounds=await page.locator('.agent-thread').evaluate(el=>({
        overflow:el.scrollWidth-el.clientWidth,
        next:el.querySelector('.forest-next').getBoundingClientRect().bottom-el.getBoundingClientRect().bottom
      }))
      assert.ok(bounds.overflow<2,width+' overflow '+bounds.overflow)
      if(width>=1366)assert.ok(bounds.next<=0,width+' next not visible')
      await shot(width)
    }
    const periods=page.locator('.agent-preview .plot-buttons button')
    await periods.nth(1).focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.locator('.mt-owner').filter({hasText:'第 4 期'}).waitFor()
    await page.locator('.agent-preview:not([data-switching]) .reading-header').filter({hasText:'第 4 期'}).waitFor()
    assert.equal(await periods.nth(3).evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.locator('.mt-owner').filter({hasText:'第 2 期'}).waitFor()
    const online=await sweep()
    await writeFile(join(output,name+'-72.json'),JSON.stringify(online,null,2))
    await send('哪两期决定了结论？',/-0\.00415/)
    const fourth=last().locator('.plot-buttons button').nth(3)
    await fourth.focus()
    await fourth.press('Enter')
    await page.locator('.mt-owner').filter({hasText:'第 4 期'}).waitFor()
    await last().locator('.reading-source summary').first().click()
    await last().getByText(/高气溶胶/).first().waitFor()
    await shot('quality')
    const link=last().locator('.reading-source a').first()
    const tab=context.waitForEvent('page')
    await link.click()
    const proof=await tab
    await proof.locator('.rg-foot').waitFor()
    const params=new URL(proof.url()).searchParams
    assert.equal(params.get('cell'),'R16C11')
    assert.equal(params.get('grid_status'),'drop')
    assert.equal(params.get('frame'),new URL(page.url()).searchParams.get('frame'))
    await proof.close()
    await send('第 8 期比较 R16C11 和 R16C10',/0\.12785/)
    await button('放大助手窗口').click()
    await shot('pair')
    await button('还原助手窗口').click()
    await send('这批林格回升线改为 −0.01',/2 \/ 9.*5 \/ 9.*6 \/ 9/s)
    await shot('trial')
    await send('哪些格最值得先补？',/R18C12.*R16C10/s)
    await send('石鼓 2025 年 7 月下了多少雨？',/235/)
    await send('气温呢',/23\.59/)
    await page.setViewportSize({width:390,height:844})
    await page.waitForFunction(()=>{
      const box=document.querySelector('.agent-thread').getBoundingClientRect()
      const r=document.querySelector('.agent-turn:last-child .agent-response').getBoundingClientRect()
      return r.top>=box.top-1&&r.top<box.bottom
    })
    await shot('month')
    await page.setViewportSize({width:1366,height:768})
    if(snapshot){
      await page.locator('.agent-origin[data-cache-ready="true"]').waitFor({timeout:120000})
      // Playwright 1.52 leaves service worker requests online. Cut both routes.
      setOriginOffline(true)
      await context.setOffline(true)
      await page.close()
      page=await visit()
      assert.deepEqual(await sweep(),online)
      await shot('cold')
    }
    await send('R16C11 第 8 期 <img src=x onerror=alert(1)>',/可靠性/)
    const html=await download('下载简要说明','single.html')
    assert.match(html,/待人工复核/)
    assert.doesNotMatch(html,/<img|235.*气温/)
    const json=JSON.parse(await download('保存研究记录','single.json'))
    assert.equal(json.reply.forest.traces[0].id,'R16C11')
    assert.ok(!JSON.stringify(json).includes('气温呢'))
    await send('这批林格回升线改为 −0.03',/6 \/ 9/)
    await download('下载简要说明','trial.html')
    await send('给我一段整批汇报摘要',/173.*165/s)
    await download('下载简要说明','meeting.html')
    // Complete old requests after the new answer, even when their signal was aborted.
    await page.evaluate(()=>{
      const request=window.fetch
      window.fetch=async(url,init)=>{
        if(String(url).endsWith('/api/ecology/agent')&&JSON.parse(init.body).prompt.startsWith('延迟')){
          const result=await request(url,{...init,signal:undefined})
          await new Promise(done=>{window.releaseOld=done})
          return result
        }
        return request(url,init)
      }
    })
    const choose=async id=>{
      await page.locator('select[aria-label="当前林格"]').selectOption(id)
      await page.locator('.agent-conditions summary').filter({hasText:id}).waitFor()
    }
    for(let i=1;i<=20;i++){
      await choose('R16C11')
      await page.locator('.agent-composer textarea').fill('延迟 '+i+' 当前林格怎么判的？')
      await button('发送').click()
      await page.waitForFunction(()=>!!window.releaseOld)
      await choose('R19C14')
      await send('当前林格怎么判的？ 第'+i+'次',/R19C14/)
      await page.evaluate(async()=>{
        window.releaseOld();delete window.releaseOld
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
      })
      assert.match(await last().locator('.forest-verdict h3').textContent(),/R19C14/)
      assert.equal(await page.locator('.eco-question').filter({hasText:'延迟'}).count(),0)
    }
    await shot('race')
    const lock=page.getByRole('checkbox',{name:'锁定提问条件'})
    await lock.check()
    await page.locator('select[aria-label="当前林格"]').selectOption('R16C11')
    await send('锁定时当前林格怎么判的？',/R19C14/)
    await lock.uncheck()
    await last().getByText(/历史条件/).waitFor()
    assert.equal(await last().locator('.agent-exports').count(),0)
    await page.locator('select[aria-label="筛选持续下降的林格"]').selectOption('unknown')
    await page.locator('.mt-evidence').waitFor()
    await send('这批的回升率',/0 \/ 4/)
    await download('下载简要说明','subset.html')
    if(snapshot&&origin.startsWith('http:')){
      const removed=await page.evaluate(async()=>{
        const cache=await caches.open((await caches.keys()).find(k=>k.startsWith('jinsha-ui:')))
        const file=(await cache.keys()).find(r=>r.url.endsWith('/shigu/R16C11.json'))
        if(!file||!await cache.delete(file))throw Error('missing raw fixture')
        return file.url
      })
      await page.close()
      page=await visit()
      await send('R16C11 第 8 期缺测原因',/缺测/)
      await last().locator('.agent-notice').filter({hasText:'原始子格'}).waitFor()
      assert.doesNotMatch(await last().textContent(),/可靠性不合格|高气溶胶/)
      assert.equal(await page.evaluate(async url=>!!await caches.match(url),removed),false)
      await shot('partial')
      setOriginOffline(false)
      await context.setOffline(false)
      await page.evaluate(()=>window.dispatchEvent(new Event('online')))
      await page.locator('.agent-origin[data-cache-ready="true"]').waitFor({timeout:60000})
      await send('重新核对 R16C11 第 8 期缺测原因',/可靠性/)
    }
    assert.deepEqual(problems,[])
    console.log(name,'forest: 72 readings, layout, QA, links, pair, trial, gaps, follow-up and exports passed',snapshot?'with offline cold start':'')
  }catch(e){
    if(page&&!page.isClosed())await shot('failure').catch(()=>{})
    throw e
  }finally{
    setOriginOffline?.(false)
    await context.close()
  }
}
