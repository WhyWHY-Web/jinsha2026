import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {checkYears} from './check_year_browser.mjs'

const selectedQuery='board=study&mode=recovery'
const sizes=[[320,700],[390,844],[768,1024],[1366,768],[1440,900],[1920,1080]]
const selector='.rg-evidence footer strong'
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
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
async function download(page,name){
  const [file]=await Promise.all([page.waitForEvent('download'),button(page,name).first().click()])
  return readFile(await file.path())
}
async function metrics(session){
  await session.send('HeapProfiler.collectGarbage')
  return Object.fromEntries((await session.send('Performance.getMetrics')).metrics
    .filter(p=>['JSHeapUsedSize','Nodes','Documents','JSEventListeners'].includes(p.name)).map(p=>[p.name,p.value]))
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
  const root=page.locator('.rg-shell'),content=root.locator('.rg-content')
  const use=q=>page.goto(new URL('?online=0&model=0&'+q,origin).href,{waitUntil:'domcontentloaded'})
  const study=()=>root.locator('.rg-vi svg').first().waitFor()
  const q=key=>new URL(page.url()).searchParams.get(key)
  const ready=async key=>page.waitForFunction(key=>new URL(location.href).searchParams.has(key),key)
  const screenshot=label=>page.screenshot({path:join(output,'recovery-'+label+'.png')})
  const tab=async(name,id)=>{
    const mapped=id==='map'?'站点地图':name
    if(['groups','events','validation','reviews'].includes(id)){
      const u=new URL(page.url());u.searchParams.set('board','study');u.searchParams.set('mode','recovery');u.searchParams.set('pane',id)
      await page.goto(u.href,{waitUntil:'domcontentloaded'})
      return
    }
    const select=root.locator('.rg-tab-select')
    if(await select.isVisible())await select.selectOption(id)
    else if(await root.locator('.mt-head .rg-nav').isVisible()){
      const nav=root.locator('.mt-head .rg-nav')
      await nav.locator('summary').click()
      await button(nav,mapped).click()
    }else await button(root.locator('.rg-tabs'),id==='map'?'空间证据':name).click()
  }
  const step=async(name,fn)=>{
    report.last=name
    await fn()
    console.log('Recovery browser passed · '+name)
  }
  try{
    let id,initial,info
    const session=await context.newCDPSession(page)
    await session.send('Performance.enable')
    await step('首屏与逐期证据',async()=>{
      await use(selectedQuery)
      await root.locator('.rg-map canvas').waitFor()
      report.canvasMs=Math.round(await page.evaluate(()=>performance.now()))
      await study()
      await ready('runId')
      id=q('runId');initial=q('cell')
      report.runId=id
      assert.match(id,/^[a-f0-9]{32}$/)
      assert.equal(q('frame'),'10')
      assert.equal(initial,'R09C07')
      report.start=await page.evaluate(()=>{
        const entries=performance.getEntriesByType('resource').filter(e=>/\/(api\/)?recovery\//.test(e.name))
        return {chartMs:Math.round(performance.now()),requests:entries.length,bytes:entries.reduce((s,r)=>s+r.decodedBodySize,0),
          paths:[...new Set(entries.map(e=>new URL(e.name).pathname))]}
      })
      assert.ok(!report.start.paths.some(s=>/\/(export|validation|reviews)(\.json)?$/.test(s)))
      assert.ok(report.start.paths.filter(s=>/\/R\d\dC\d\d/.test(s)).length<=1)
      assert.deepEqual(await root.locator('.rg-kpis b').allTextContents(),['173','156','9','0'])
      assert.match(await root.locator(selector).textContent(),/2021-05-09/)
      assert.match(await root.locator('.rg-foot').innerText(),snapshot?/只读快照/:/本机研究服务|只读研究服务/)
      info=await read(page,'/api/recovery/runs/'+id)
      const rail=page.getByRole('slider',{name:'合成期'})
      await rail.press('ArrowRight')
      await page.waitForFunction(()=>new URL(location.href).searchParams.get('frame')==='11')
      assert.ok((await root.locator(selector).textContent()).includes(info.frames[11].start))
      await button(root,'上一期').click()
      const start=Date.now()
      await button(root,'播放').click()
      await page.waitForFunction(()=>new URL(location.href).searchParams.get('frame')==='11')
      report.playMs=Date.now()-start
      assert.ok(report.playMs>1000)
      await button(root,'暂停').click()
      await button(root,'上一期').click()
      const details=button(root,'逐期证据')
      await details.focus()
      await details.press('Enter')
      await page.locator('dialog.rg-modal[open]').waitFor()
      await button(page,'证据下一期').click()
      await page.keyboard.press('Escape')
      await page.locator('dialog.rg-modal').waitFor({state:'detached'})
      assert.ok(await details.evaluate(e=>e===document.activeElement),'Esc restores evidence trigger')
      await rail.press('ArrowLeft')
      const divider=root.getByRole('separator',{name:'调整地图宽度'})
      await divider.press('ArrowRight')
      assert.equal(await divider.getAttribute('aria-valuenow'),'60')
      await divider.press('ArrowLeft')
    })
    await step('六档尺寸与表格',async()=>{
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height})
        await page.waitForFunction(()=>document.querySelector('.rg-grid canvas')?.clientWidth>140)
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        const layout=await root.evaluate(el=>{
          const content=el.querySelector('.rg-content'),table=el.querySelector('.rg-table .rg-scroll')
          const col=table.querySelector('tbody tr th')
          const left=col.getBoundingClientRect().left
          table.scrollLeft=table.scrollWidth
          const shift=col.getBoundingClientRect().left-left
          table.scrollLeft=0
          content.scrollTop=0
          return {width:innerWidth,pageOverflow:document.documentElement.scrollWidth-innerWidth,
            shellOverflow:el.scrollWidth-el.clientWidth,overflow:content.scrollWidth-content.clientWidth,shift,
            tableWidth:table.clientWidth,tableContent:table.scrollWidth,
            small:[...el.querySelectorAll('button,select')].filter(b=>b.offsetWidth&&Math.min(b.offsetHeight,b.offsetWidth)<24)
              .slice(0,6).map(b=>[b.textContent,b.offsetWidth,b.offsetHeight])}
        })
        report.layouts.push(layout)
        assert.ok(layout.pageOverflow<=1&&layout.overflow<=1&&layout.shellOverflow<=1,JSON.stringify(layout))
        assert.ok(Math.abs(layout.shift)<=1,'First field stays visible')
        await screenshot(width)
        if(width===390){
          await tab('分组对照','groups')
          await root.locator('.rg-matrix').waitFor()
          await root.locator('.rg-scroll').first().evaluate(e=>e.scrollLeft=e.scrollWidth)
          await screenshot('mobile-matrix')
          await tab('空间证据','map')
          await study()
        }
      }
      await page.setViewportSize({width:1440,height:900})
    })
    const base='/api/recovery/runs/'+id
    await step('地图图层、选格与连续打开',async()=>{
      report.layers={}
      for(const [key,name] of [['quality','质量'],['altitude','海拔'],['soil','黏粒'],['pair','同季对照'],['progress','回升进度'],['delta','绿度偏差']]){
        const start=Date.now()
        const group=button(root.locator('.rg-map-head'),name)
        if(await group.isVisible())await group.click()
        else await root.locator('.rg-layer-select').selectOption(key)
        await page.waitForFunction(k=>(new URL(location.href).searchParams.get('layer')??'delta')===k,key)
        assert.equal(await root.locator('.rg-map canvas').count(),key==='pair'?2:1)
        if(key==='pair')await screenshot('paired')
        report.layers[key]=Date.now()-start
      }
      await page.getByRole('slider',{name:'合成期'}).fill('10')
      const canvas=root.locator('.rg-grid canvas').first()
      await button(root,'框选林格').click()
      const box=await canvas.boundingBox()
      await page.mouse.move(box.x+box.width*.32,box.y+box.height*.33)
      await page.mouse.down()
      await page.mouse.move(box.x+box.width*.68,box.y+box.height*.72,{steps:7})
      await page.mouse.up()
      await root.locator('.rg-filter-tags').getByText('地图框选').waitFor()
      assert.ok(q('grid_bbox'))
      const count=Number(await root.locator('.rg-kpis b').first().textContent())
      assert.ok(count>0&&count<173)
      await button(root,'清除框选').click()
      await study()
      const list=root.locator('[aria-label=选中林格]')
      const [a,b]=await list.locator('option').evaluateAll(opts=>opts.filter(o=>!o.selected).slice(0,2).map(o=>o.value))
      if(inject)await page.route('**/cells/'+a,async r=>{await new Promise(resolve=>setTimeout(resolve,350));await r.continue().catch(()=>{})},{times:1})
      await list.selectOption(a)
      await list.selectOption(b)
      await study()
      await page.waitForTimeout(420)
      assert.equal(q('cell'),b)
      await button(root,'逐期证据').click()
      await page.locator('dialog[open]').filter({hasText:b}).waitFor()
      await page.keyboard.press('Escape')
      await root.locator('.rg-table tbody').getByRole('button',{name:initial,exact:true}).click()
      await study()
      assert.equal(await list.inputValue(),initial)
      await page.reload({waitUntil:'domcontentloaded'})
      await study()
      assert.equal(await list.inputValue(),initial)
      const toggle=async()=>{
        await button(root,'逐期证据').click()
        await page.locator('dialog.rg-modal[open]').waitFor()
        await page.keyboard.press('Escape')
        await page.locator('dialog.rg-modal').waitFor({state:'detached'})
      }
      await toggle()
      report.before=await metrics(session)
      for(let i=0;i<6;i++)await toggle()
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      report.after=await metrics(session)
      assert.ok(report.after.JSEventListeners-report.before.JSEventListeners<=12,'No accumulating document listeners')
    })
    await step('助手五问与锁定',async()=>{
      report.questions=await assistant(page,id)
      await button(root,'核对证据').click()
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
      await use(selectedQuery)
      await study()
    })
    await step('空组合、筛选返回及复算指纹',async()=>{
      await tab('分组对照','groups')
      const matrix=root.locator('.rg-matrix')
      const missing=matrix.locator('[data-return="matrix-low-偏南"]')
      await missing.waitFor()
      assert.match(await missing.textContent(),/0 格.*无样本/)
      await missing.focus()
      await missing.press('Enter')
      await root.getByText('这个组合有 0 个候选林格').waitFor()
      assert.ok(await button(root,'林格 CSV').isDisabled())
      assert.equal(await root.locator('.rg-vi').count(),0)
      await page.goBack()
      await missing.waitFor()
      await page.waitForFunction(()=>document.activeElement?.getAttribute('data-return')==='matrix-low-偏南')
      await button(root,'事件中位偏差').click()
      await button(matrix,'< 2500 m · 偏北 固定为 A').click()
      await button(matrix,'≥ 2500 m · 偏北 固定为 B').click()
      await screenshot('groups')
      await page.reload({waitUntil:'domcontentloaded'})
      await button(root,'解除固定 A').waitFor()
      assert.equal(q('matrix'),'impact')
      assert.equal(await button(root,'事件中位偏差').getAttribute('aria-pressed'),'true')
      const north=matrix.locator('[data-return="matrix-high-偏北"]')
      await north.click()
      await study()
      assert.equal(q('grid_face'),'偏北')
      assert.equal(q('grid_altitude'),'high')
      assert.equal(await root.locator('.rg-kpis b').first().textContent(),'37')
      const where=new URLSearchParams({altitude:'high',face:'偏北'}).toString()
      const group=await read(page,base+'/groups?'+where)
      const list=await read(page,base+'/cells?limit=3&'+where)
      const next=await read(page,base+'/cells?limit=3&cursor='+list.next+'&'+where)
      assert.equal(group.selection,id+'?'+where)
      assert.equal(group.totals.included,37)
      assert.deepEqual(list.totals,group.totals)
      assert.equal(new Set([...list.cells,...next.cells].map(c=>c.id)).size,6)
      const reply=await read(page,'/api/ecology/agent',{prompt:'干旱后哪些林地恢复更慢',scope:'basin',year:2025,
        study:{recovery:{runId:id,where,selection:group.selection,frame:10,cell:q('cell')}}})
      assert.equal(reply.study.selection,group.selection)
      assert.deepEqual(reply.study.totals,group.totals)
      assert.equal(reply.study.unit,'林格')
      await tab('方法与导出','report')
      await root.locator('.rg-meta').waitFor()
      const csv=(await download(page,'林格 CSV')).toString('utf8')
      assert.equal(csv.split('\r\n').length,38)
      assert.ok(csv.includes(group.selection))
      const file=await download(page,'复算包 JSON')
      const {digest,...bundle}=JSON.parse(file)
      assert.equal(sha(bundle),digest)
      assert.equal(bundle.selection,group.selection)
      assert.deepEqual(bundle.totals,group.totals)
      assert.equal(bundle.cells.length,37)
      assert.deepEqual(bundle.groups,group.groups)
      if(isolated){
        await button(root,'保存到成果中心').click()
        await root.getByText(/已保存只读副本/).waitFor()
        await use('scene=results')
        await page.locator('#saved-library .library-filters summary').click()
        await page.getByRole('combobox',{name:'筛选成果任务'}).selectOption('recovery')
        await page.getByText('完整性校验通过',{exact:true}).waitFor()
        await page.getByText('数据与算法均匹配。',{exact:true}).waitFor()
        const exported=JSON.parse(await download(page,'原始复算包 JSON'))
        assert.equal(exported.selection,bundle.selection)
        assert.equal(exported.digest,digest)
        await button(page,'打开原试验').click()
        await root.locator('.rg-meta').waitFor()
        assert.equal(q('runId'),id)
        assert.equal(q('grid_face'),'偏北')
      }
      const input=root.locator('input[type=file]')
      await input.setInputFiles({name:'trial.json',mimeType:'application/json',buffer:file})
      await root.getByText(/已核对 · /).waitFor()
      await input.setInputFiles({name:'tampered.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...bundle,digest,selection:'bad'}))})
      await root.getByText(/无法核对复算包/).waitFor()
      const pdf=await download(page,'研究简报 PDF')
      assert.equal(pdf.subarray(0,5).toString(),'%PDF-')
      assert.ok(pdf.subarray(-35).toString().includes('%%EOF'))
      await writeFile(join(output,'recovery-report.pdf'),pdf)
      report.filtered={selection:bundle.selection,totals:bundle.totals,pdf:pdf.length,digest}
      await button(root,'重置筛选').click()
      await tab('空间证据','map')
      await study()
      await root.locator('[aria-label=选中林格]').selectOption(initial)
      await study()
    })

    await step('事件、敏感性与复核边界',async()=>{
      await tab('事件库','events')
      await root.locator('.rg-studies table').first().waitFor()
      await screenshot('events')
      await button(root,'跨区回升对照').click()
      const index=root.locator('.rg-event-index')
      const periods=index.locator('tbody tr')
      await periods.first().waitFor()
      assert.equal(await periods.count(),31)
      assert.match(await index.getByRole('status').textContent(),/1573.*962.*187.*11.*136/)
      await button(index,'有首次达线 · 5').click()
      assert.equal(await periods.count(),5)
      assert.match(await index.getByRole('status').textContent(),/472.*360.*90.*11.*45/)
      const file=(await download(page,'导出时段 CSV')).toString('utf8').split('\r\n')
      assert.equal(file.length,6)
      const match=periods.first().getByRole('button',{name:/石鼓南侧.*首次达线 5 格/})
      const target=(await match.getAttribute('data-return')).split('-')[0]
      assert.ok(file[1].includes(target))
      const answer=await read(page,'/api/ecology/agent',{prompt:'当前组合中有多少格次确认回升？',study:{recovery:{eventSet:'confirmed'}}})
      assert.equal(answer.study.included,472)
      assert.equal(answer.study.confirmed,11)
      assert.ok(answer.evidence.some(e=>e.url.includes(target)&&e.url.includes('grid_status=confirmed')))
      await screenshot('cross-area')
      await match.click()
      await study()
      assert.deepEqual(['eventSet','runId','layer','grid_status'].map(q),['confirmed',target,'progress','confirmed'])
      assert.equal(await root.locator('.rg-table tbody tr').count(),5)
      await page.goBack()
      await match.waitFor()
      await page.waitForFunction(()=>document.activeElement?.getAttribute('data-return')?.endsWith('-confirmed'))
      assert.equal(await periods.count(),5)
      await button(index,'本区降水').click()
      await root.locator('.rg-calendar').waitFor()
      await tab('历史验证','validation')
      await root.getByRole('table',{name:'跨区整场事件留出支持'}).waitFor()
      await root.getByText('逐一移除降水网格',{exact:true}).waitFor()
      const first=root.getByRole('button',{name:/^降水网格 #\d+$/}).first()
      await first.click()
      await ready('block')
      const block=q('block')
      await root.locator('[data-return^="block-"]').first().click()
      await study()
      await page.goBack()
      await root.locator('[data-return^="block-"]').first().waitFor()
      assert.equal(q('block'),block)
      await screenshot('verification')
      await tab('林格影像复核','reviews')
      await root.locator('input[name=visitId]').waitFor()
      if(snapshot){
        assert.equal((await api(page,'/api/recovery/runs',info.spec)).status,403)
        assert.equal((await api(page,'/api/recovery/reviews',{})).status,403)
      }
      if(isolated){
        const form=root.locator('form').filter({has:page.locator('input[name=visitId]')})
        await form.locator('[name=date]').fill('2021-05-12')
        await form.locator('[name=source]').fill('browser-check-private')
        await form.locator('[name=disturbance]').fill('未核，隔离环境接口测试')
        await form.locator('[name=reason]').fill('仅用于验证回填与修订，不作为研究数据')
        await form.locator('[name=moisture]').fill('30')
        const save=form.locator('footer button.rg-primary')
        await save.click()
        await form.getByText(/土壤水分与采样深度必须同时填写/).waitFor()
        await form.locator('[name=moisture]').fill('')
        await save.click()
        await root.getByText(/已保留第 1 版/).waitFor()
        await form.locator('[name=reason]').fill('隔离测试的第 2 次修订')
        await save.click()
        await root.getByText(/已保留第 2 版/).waitFor()
        await page.reload({waitUntil:'domcontentloaded'})
        await root.getByText(/修订历史 · 2 条/).waitFor()
        assert.ok((await download(page,'个人记录 CSV')).toString('utf8').includes('browser-check-private'))
        await root.locator('.rg-batch summary').click()
        const csv=(await download(page,'复核回填模板')).toString('utf8').split('\r\n')
        assert.equal(csv.length,174)
        const fixture=csv[1].split(',').slice(0,6).join(',')+',scene,2021-05-12,browser-check-private,,,,,,未核,,回归测试'
        const input=root.getByLabel('读取林格复核 CSV')
        const pick=value=>input.setInputFiles({name:'test.csv',mimeType:'text/csv',buffer:Buffer.from(csv[0]+'\r\n'+value)})
        await pick(fixture.replace('2021-05-12','2026-01-01'))
        await root.locator('.rg-batch').getByText(/未写入/).waitFor()
        await pick(fixture)
        await button(root,'确认保存 1 条复核').click()
        await root.locator('.rg-batch').getByText(/已保存 1 条/).waitFor()
        assert.ok(!JSON.stringify(await read(page,base+'/export')).includes('browser-check-private'))
      }
      await use('scene=methods&dataTab=sources')
      await page.getByRole('button',{name:'数据来源',exact:true}).click()
      await page.getByRole('table',{name:'森林恢复样区校验'}).waitFor()
      await page.reload({waitUntil:'domcontentloaded'})
      await page.getByRole('table',{name:'森林恢复样区校验'}).waitFor()
      await page.getByText(/岗拖南侧 · 事前林地 0/).waitFor()
      await use(selectedQuery+'&runId='+'0'.repeat(32))
      await root.getByText('版本不一致',{exact:true}).waitFor()
      await button(root,'恢复主试验').click()
      await study()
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
        assert.equal(await root.locator('.rg-kpis').count(),0)
        await button(root,'重新载入').click()
        await study()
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
