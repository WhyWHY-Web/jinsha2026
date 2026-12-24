import {checkForest} from './check_forest_browser.mjs'
import {checkBriefOffline} from './check_brief_offline_browser.mjs'
import {checkWorkbench} from './check_workbench_browser.mjs'
import {mint} from '../src/study-charts.ts'
import {checkRecovery} from './check_recovery_browser.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdir,mkdtemp,readFile,stat,writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname,join,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyAssessment } from '../server/assessment-integrity.ts'
import { climateReviewSignature } from '../server/climate-review-types.ts'
import { verifySaved } from '../server/evidence.ts'

const require=createRequire(import.meta.url)
const {chromium}=require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')
const root=fileURLToPath(new URL('../',import.meta.url))
const scratch=await mkdtemp(join(tmpdir(),'jinsha-public-browser-'))
const output=resolve(process.env.JINSHA_BROWSER_OUTPUT || join(scratch,'evidence'))
const web=join(scratch,'web'),mount='/jinsha2026/'
await mkdir(output,{recursive:true})
let service,browser,staticServer,page,serviceLog=''
let originOffline=false
const report={mode:'GitHub Pages subpath with no API server',mount,externalHttps:'blocked',checks:[],screenshots:[],errors:[],staticApiRequests:[]}
const shot=async name=>{const file='public-'+name+'.png';await page.screenshot({path:join(output,file),animations:'disabled'});report.screenshots.push(file)}
const endpoint='/api/ecology/assess?scope=station:shigu&year=2025&scenario=baseline'
const pairedEndpoint=endpoint+'&compareYear=2020'
const draft={stationIds:['shigu'],year:2025,field:'precipitation',value:913,source:'公开浏览器回归临时资料',reason:'仅在隔离浏览器验证持久化与撤销，非真实观测。'}

async function api(target,path,body) {
  return target.evaluate(async ({path,body})=>{
    const response=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    return {status:response.status,data:await response.json()}
  },{path,body})
}
async function read(target,path) {const result=await api(target,path);assert.equal(result.status,200,result.data.error);return result.data}
async function open(target,query) {
  await target.goto(new URL('?online=0&model=0&'+query,report.origin).href,{waitUntil:'domcontentloaded'})
  await target.waitForFunction(()=>document.documentElement.dataset.jinshaMode==='public' && document.querySelector('.workbench'))
  assert.equal((await read(target,'/api/health')).engine,'browser')
}
async function reload(target) {
  await target.reload({waitUntil:'domcontentloaded'})
  await target.locator('.workbench').waitFor()
}
async function checkTopics(page) {
  await open(page,'scene=engineering')
  const table=page.locator('.operations-table-wrap')
  await table.waitFor()
  assert.deepEqual(await table.locator('tbody td:last-child').allTextContents(),['2020','2021','—','—'])
  const download=page.waitForEvent('download')
  await table.getByRole('button',{name:'导出 CSV'}).click()
  const csv=await readFile(await (await download).path(),'utf8')
  assert.deepEqual(csv.trim().split(/\r?\n/).slice(1).map(line=>line.split(',').at(-1)),['"2020"','"2021"','""','""'])

  await page.setViewportSize({width:390,height:844})
  const trigger=page.locator('.map-title [aria-controls=topic-left]')
  await trigger.click()
  await page.locator('.left-stack.drawer-open .operations-row').filter({hasText:'溪洛渡'}).click()
  const panel=page.locator('.right-stack.drawer-open')
  await panel.locator('.operations-event').filter({hasText:'2018 年'}).click()
  await panel.locator('.operations-detail h3').filter({hasText:'联合生态试验'}).waitFor()
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('dispatchEvent')==='2018-two-reservoirs')
  assert.equal(await page.locator('.left-stack .operations-event').count(),11)
  await reload(page)
  await page.locator('.map-title [aria-controls=topic-right]').click()
  await panel.getByRole('button',{name:'2018 年本站变化'}).click()
  await page.locator('.yr-support').waitFor()
  const q=new URL(page.url()).searchParams
  assert.equal(q.get('trendStation'),'xiluodu')
  assert.equal(q.get('trendYear'),'2018')
  assert.equal(q.get('trendMetric'),'ndvi')
  await page.setViewportSize({width:1424,height:900})
  report.checks.push('Engineering rows and CSV exclude out-of-period dates. Mobile station, dispatch record, share link and annual view preserve the selection.')
}

async function checkFirstLink(browser,cacheName,query,selector,paths){
  const session=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:'reduce'})
  const target=await session.newPage()
  target.on('pageerror',error=>report.errors.push(error.message))
  try {
    await session.route('https://**/*',route=>route.abort())
    await open(target,query)
    await target.locator(selector).first().waitFor()
    await target.waitForFunction(()=>!!navigator.serviceWorker.controller)
    const missing=await target.evaluate(async ({cacheName,paths,origin})=>{
      const cache=await caches.open(cacheName),end=performance.now()+25000
      const wanted=new Set(paths.map(path=>new URL('snapshot/'+path+'.json',origin).href))
      do{
        for(const req of await cache.keys())wanted.delete(req.url)
        if(!wanted.size)break
        await new Promise(done=>setTimeout(done,120))
      }while(performance.now()<end)
      return [...wanted]
    },{cacheName,paths,origin:report.origin})
    assert.deepEqual(missing,[],'first link must retain '+paths.join(', '))
  } finally {await session.close()}
}
async function stopService() {
  if(service && service.exitCode===null && service.signalCode===null){const closed=once(service,'exit');service.kill();await closed}
  service=undefined
}
async function startExport() {
  const probe=createServer().listen(0,'127.0.0.1');await once(probe,'listening')
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve))
  const origin='http://127.0.0.1:'+port
  service=spawn(process.execPath,['server/index.ts'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    JINSHA_WORKBENCH_PORT:String(port),JINSHA_WORKBENCH_STATE:join(scratch,'workflow.sqlite'),JINSHA_WORKBENCH_RUNTIME:join(scratch,'runtime'),
    JINSHA_LIVE_UPDATES:'off',JINSHA_AGENT_MODEL:'off',JINSHA_WEB_ORIGIN:'',JINSHA_WEB_PROXY_SECRET:''}})
  service.stdout.on('data',value=>{serviceLog+=value});service.stderr.on('data',value=>{serviceLog+=value})
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Export source did not start: '+serviceLog)),20000)
    const ready=()=>{if(serviceLog.includes(origin)){clearTimeout(timeout);resolve()}}
    service.stdout.on('data',ready);service.once('exit',code=>{clearTimeout(timeout);reject(new Error('Export source exited '+code+': '+serviceLog))});ready()
  })
  console.log('Exporting the current product for public-browser regression.')
  const exporter=spawn(process.execPath,['scripts/export_web.mjs','--origin',origin,'--output',web],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let log='';exporter.stdout.on('data',value=>{log+=value});exporter.stderr.on('data',value=>{log+=value})
  const [code]=await once(exporter,'exit')
  await writeFile(join(output,'public-export.log'),log)
  assert.equal(code,0,'Static export failed: '+log+'\nLocal service log:\n'+serviceLog.slice(-3000))
  await stopService()
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json',
    '.geojson':'application/geo+json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.tif':'image/tiff','.gz':'application/gzip','.woff2':'font/woff2'}
  staticServer=createServer(async(request,response)=>{
    if(originOffline){response.destroy();return}
    try {
      const path=new URL(request.url,'http://localhost').pathname
      if(path.startsWith('/api/'))report.staticApiRequests.push({method:request.method,path})
      if(!['GET','HEAD'].includes(request.method)){response.writeHead(405).end();return}
      if(!path.startsWith(mount)){response.writeHead(404).end();return}
      const relative=decodeURIComponent(path.slice(mount.length)) || 'index.html'
      const file=resolve(web,relative)
      if(!file.startsWith(resolve(web)+sep) || relative.includes('\\') || relative.includes('\0')){response.writeHead(404).end();return}
      const metadata=await stat(file)
      if(!metadata.isFile()){response.writeHead(404).end();return}
      response.writeHead(200,{'Content-Type':mime[extname(file)] || 'application/octet-stream','Content-Length':metadata.size,'Cache-Control':'no-store'})
      if(request.method==='HEAD')response.end();else createReadStream(file).on('error',()=>response.destroy()).pipe(response)
    } catch {response.writeHead(404).end()}
  }).listen(0,'127.0.0.1')
  await once(staticServer,'listening')
  report.origin='http://127.0.0.1:'+staticServer.address().port+mount
  report.release=JSON.parse(await readFile(join(web,'RELEASE.json'),'utf8'))
}

try {
  await startExport()
  browser=await chromium.launch({headless:true,...(process.env.JINSHA_CHROME?{executablePath:process.env.JINSHA_CHROME}:{}),
    args:['--no-proxy-server','--use-angle=swiftshader','--disable-accelerated-2d-canvas','--enable-webgl','--ignore-gpu-blocklist']})
  await checkForest(browser,report.origin,output,offline=>{originOffline=offline})
  await checkBriefOffline(browser,report.origin,output,offline=>{originOffline=offline})
  const context=await browser.newContext({viewport:{width:1424,height:900},acceptDownloads:true})
  await context.route('https://**/*',route=>route.abort())
  const attach=target=>{target.setDefaultTimeout(25000);target.on('pageerror',error=>report.errors.push(error.stack ?? error.message));return target}
  page=attach(await context.newPage())
  await open(page,'')
  await page.locator('.yr-spark').first().waitFor()
  await page.locator('.yr-support').filter({hasText:/7\s*\/\s*27/}).waitFor()
  await page.locator('.rg-foot').getByText('公开只读快照',{exact:true}).waitFor()
  // The station chart can render before the map finishes its two requests.
  await page.locator('.yr-map-block .yr-retry').waitFor({state:'detached'})
  const initial=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name))
  for(const path of ['derived/ecology/years/2015','api/dashboard','map/display/basin','map/display/river-network']){
    assert.equal(initial.filter(url=>url.endsWith('/snapshot/'+path+'.json')).length,1,'one request for '+path)
  }
  await open(page,'board=study&mode=recovery&pane=meeting')
  await page.locator('.mt-readings b').first().waitFor()
  const firstPeriod=page.locator('.mt-periods [aria-pressed=true]')
  await firstPeriod.waitFor({state:'visible'})
  assert.equal(await firstPeriod.getAttribute('aria-label'),'第2期')
  assert.equal(await firstPeriod.textContent(),'第2期')
  assert.match(await page.locator('.mt-readings').innerText(),/-0\.00415/)
  assert.equal(await page.locator('.mt-list tbody tr').count(),9)
  assert.equal(await page.locator('.claim-review').count(),0)
  await page.getByLabel('添加对比林格').selectOption('R16C10')
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('gridCompare')==='R16C10')
  await page.goto(new URL('?online=0&model=0',report.origin).href,{waitUntil:'domcontentloaded'})
  await page.locator('.yr-spark').first().waitFor()
  assert.ok(await page.evaluate(()=>{
    const hint=document.querySelector('link[as="fetch"][href*="api/dashboard.json"]')
    const css=document.querySelector('link[rel="stylesheet"][href*="/index-"]')
    return !!(hint && css && (hint.compareDocumentPosition(css)&Node.DOCUMENT_POSITION_FOLLOWING))
  }),'start the current page before waiting on the main stylesheet')
  assert.deepEqual(initial.filter(url=>/snapshot\/source\/|\/DashboardChart-|\/vendor-maplibre/.test(url)),[])
  const {version,warm}=report.release.siteCache
  const cacheName='jinsha-ui:'+report.origin+':'+version
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  const cached=await page.evaluate(async ([name,count])=>{
    const cache=await caches.open(name),end=performance.now()+25000
    let keys=await cache.keys()
    while(keys.length<count&&performance.now()<end){
      await new Promise(done=>setTimeout(done,100))
      keys=await cache.keys()
    }
    return keys.map(req=>req.url)
  },[cacheName,warm])
  assert.ok(cached.length>=warm,'preloaded '+cached.length+' / '+warm)
  for(const path of ['index.html','snapshot/derived/ecology/years/2015.json','snapshot/recovery/holdouts.json'])
    assert.ok(cached.includes(report.origin+path),path)
  assert.ok(cached.every(url=>url.startsWith(report.origin)&&!/[?]|\/api\/live\/|\/archives\/|\/reviews\/|RELEASE\.json/.test(url)))
  assert.equal((await page.reload({waitUntil:'domcontentloaded'})).fromServiceWorker(),true)
  await page.locator('.yr-spark').first().waitFor()
  assert.equal(await page.locator('.yr-rows tbody tr').count(),20)
  const annualEndpoint='/api/ecology/history?baseYear=2015'
  const stationRain=history=>history.frames.at(-1).points.find(p=>p.id==='shigu').values.precip
  const unedited=await read(page,annualEndpoint)
  assert.equal(unedited.revision,0)
  assert.notEqual(stationRain(unedited),draft.value)
  report.checks.push('Direct annual entry skips the raw climate archive and full chart library. A versioned worker reopens the annual page from cache without archiving live or personal data.')
  // When opened from cache, lack of live data must not be shown as zero
  // records, a local collector or a pending request that has already failed.
  await context.setOffline(true)
  try {
    await open(page,'board=study&mode=recovery&pane=meeting&gridCompare=R16C10')
    await page.locator('.mt-map [data-contours=true]').waitFor({state:'attached'})
    await page.locator('.mt-readings b').nth(1).waitFor()
    assert.deepEqual(await page.locator('.mt-readings b').allTextContents(),['R16C11','R16C10'])
    await page.getByLabel('当前林格',{exact:true}).selectOption('R16C10')
    await page.waitForFunction(()=>new URLSearchParams(location.search).get('gridCompare')==='R16C11')
    const stage=name=>page.locator('.mt-stages').getByRole('button',{name,exact:true}).click()
    await stage('会审台账')
    const delivery=page.locator('#mt-delivery')
    const owner=page.locator('.review-ledger').getByLabel('领取人',{exact:true})
    await owner.fill('临时测试')
    await stage('签发交接')
    await delivery.locator('.mt-alert').waitFor()
    assert.equal(await delivery.getByText('下载待审稿交接包').isDisabled(),true)
    await stage('复核清单')
    await page.getByLabel('筛选格号').fill('R99')
    await stage('林格证据')
    await page.locator('.rg-empty').getByRole('button',{name:'显示本次全部 9 格'}).waitFor()
    await stage('签发交接')
    await delivery.getByRole('button',{name:'返回处理'}).click()
    await owner.waitFor()
    assert.equal(await owner.inputValue(),'临时测试')
    await stage('林格证据')
    await page.locator('.mt-readings b').first().waitFor()
    await stage('会审台账')
    await page.getByRole('button',{name:'放弃本格更改'}).click()
    await delivery.locator('.mt-alert').waitFor({state:'detached'})
    await stage('简报核查')
    await page.getByRole('button',{name:'逐句核查',exact:true}).click()
    await page.locator('.claim-review form input').fill('隔离测试')
    await stage('签发交接')
    await delivery.locator('.mt-alert').waitFor()
    assert.equal(await delivery.getByText('一页简报 PDF').isDisabled(),true)
    assert.equal(await delivery.locator('input[type=file]').isDisabled(),true)
    await stage('简报核查')
    await page.getByRole('button',{name:'放弃本句更改'}).click()
    await stage('签发交接')
    await delivery.locator('.mt-alert').waitFor({state:'detached'})
    assert.equal(await delivery.getByText('下载待审稿交接包').isEnabled(),true)
    report.checks.push('Meeting opens at first confirmation, swaps comparison cells and protects pending tasks and rulings offline.')
    await open(page,'scene=methods&dataTab=sources')
    await page.getByRole('button',{name:'重新核对状态'}).waitFor()
    assert.equal(await page.locator('.summary-mode').innerText(),'发布快照')
    assert.doesNotMatch(await page.locator('.data-management').innerText(),/读取中|采集由本机|正在读取资料运行方式|最后已取得/)
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/live/observations.json'))),false)
    await page.getByLabel('其他数据管理工作').selectOption('history')
    await page.getByText('暂时无法核对采集记录。').waitFor()
    assert.doesNotMatch(await page.locator('.data-management').innerText(),/采集时间轴 · 0 次|暂无采集事件/)
    await page.getByRole('button',{name:'气象观测',exact:true}).click()
    await page.getByRole('button',{name:'重试读取'}).waitFor()
    assert.doesNotMatch(await page.locator('.data-management').innerText(),/暂无近期观测|后台首次获取/)
    await open(page,'scene=overview&monitorYear=2025&monitorProjectMetric=precipitation&monitorStation=shigu')
    await page.getByText('NOAA 观测未能读取',{exact:false}).first().waitFor()
    await page.locator('.monitor-reading-value').filter({hasText:/[0-9]/}).waitFor()
    assert.match(await page.locator('.monitor-mode-note').innerText(),/静态发布快照/)
    assert.doesNotMatch(await page.locator('.monitor-footer').textContent(),/本机服务采集/)
  } finally {await context.setOffline(false)}
  await page.locator('.monitor-source-details summary').filter({hasText:'发布快照'}).waitFor()
  await page.locator('.monitor-error').waitFor({state:'detached'})
  await page.waitForFunction(()=>!document.querySelector('.monitor-filters option[value="noaa"]').textContent.includes('读取中'))
  assert.doesNotMatch(await page.locator('.monitor-filters option[value="noaa"]').textContent(),/暂不可用/)
  report.checks.push('Cached historical views identify the public snapshot offline. Reconnecting retries source status and observations without reloading the page.')
  await checkFirstLink(browser,cacheName,'board=study&mode=recovery&pane=years&trendMode=pair&trendBase=2019&trendYear=2020&trendStation=pingshan',
    '.yr-map',['derived/ecology/years/2019'])
  const {areas}=JSON.parse(await readFile(join(web,'snapshot/recovery/catalog.json'),'utf8'))
  const {area,defaultRun}=areas.find(row=>row.area==='muli')
  const run='recovery/runs/'+defaultRun
  const {cells}=JSON.parse(await readFile(join(web,'snapshot',run,'cells.json'),'utf8'))
  await checkFirstLink(browser,cacheName,'board=study&mode=recovery&runId='+defaultRun+'&cell='+cells[0].id,
    '.rg-vi svg',[run+'/info',run+'/cells','recovery/'+area+'/'+cells[0].id])
  report.checks.push('Opening a non-default year or a Muli cell in a fresh browser preserves the actual selection in the versioned public cache.')
  await checkTopics(page)
  await open(page,'scene=methods&dataTab=sources&scope=station:shigu&station=shigu&year=2025')
  const baseline=await read(page,endpoint),baselinePair=await read(page,pairedEndpoint)
  assert.equal(await verifyAssessment(baseline),true)
  assert.deepEqual(await read(page,'/api/ecology/amendments'),{revision:0,entries:[]})
  await page.getByRole('button',{name:'区域修正与复核',exact:true}).click()
  const editor=page.locator('.global-agent:visible'),form=editor.locator('.eco-form:visible')
  await form.getByRole('button',{name:'预览修正',exact:true}).waitFor()
  for(const checkbox of await form.getByRole('checkbox').all())await checkbox.uncheck()
  await form.getByRole('checkbox',{name:'石鼓',exact:true}).check()
  await form.getByRole('combobox',{name:'修正指标',exact:true}).selectOption('precipitation')
  await form.getByRole('combobox').nth(1).selectOption('2025')
  await form.getByLabel('修正值（mm）',{exact:true}).fill(String(draft.value))
  await form.getByLabel('来源',{exact:true}).fill(draft.source)
  await form.getByLabel('修正理由',{exact:true}).fill(draft.reason)
  await form.getByRole('button',{name:'预览修正',exact:true}).click()
  await editor.locator('.eco-preview').waitFor()
  assert.match(await editor.locator('.eco-preview').textContent(),/913/)
  await editor.getByRole('button',{name:'确认写入',exact:true}).click()
  await editor.getByRole('status').filter({hasText:'已记录修正'}).waitFor()
  let changed=await read(page,endpoint)
  const editedHistory=await read(page,annualEndpoint)
  assert.equal(editedHistory.revision,1)
  assert.equal(stationRain(editedHistory),draft.value,'browser amendments supersede precomputed annual frames')
  assert.equal(changed.stations[0].inputs.precip,913)
  assert.equal(changed.stations[0].inputs.climate.precip.correction.source,draft.source)
  assert.notEqual(changed.run.sha256,baseline.run.sha256)
  assert.equal(await verifyAssessment(changed),true)
  await shot('correction-confirmed')
  for(const [year,value] of [[2025,12.75],[2020,10.25]]) {
    const history=await read(page,'/api/ecology/amendments')
    assert.equal((await api(page,'/api/ecology/amendments',{...draft,field:'temperature',year,value,revision:history.revision})).status,201)
  }
  changed=await read(page,endpoint)
  const pair=await read(page,pairedEndpoint)
  assert.equal(changed.stations[0].inputs.temp,12.75)
  assert.equal(pair.stations[0].inputs.temp,12.75)
  assert.equal(pair.comparison.stations[0].inputs.temp,10.25)
  const climateSnapshot=await read(page,'/api/monitoring/climate-series')
  assert.equal(climateSnapshot.revision,3)
  assert.deepEqual(climateSnapshot.values.shigu[2025],{rain:913,temp:12.75,rainChanged:true,tempChanged:true})
  assert.notEqual(pair.run.sha256,baselinePair.run.sha256)
  assert.equal(await verifyAssessment(pair),true)
  for(const [metric,value] of [['temperature',12.75],['precipitation',913]]) {
    assert.equal((await read(page,'/api/series?station=shigu&metric='+metric+'&from=2025&to=2025')).values[0].value,value)
    assert.equal((await read(page,'/api/monitoring/annual?metric='+metric+'&year=2025')).values.shigu,value)
  }
  assert.equal((await read(page,'/api/monitoring/annual?metric=eei&year=2025')).values.shigu,changed.stations[0].metrics.eei)
  const july=await api(page,'/api/ecology/agent',{prompt:'石鼓2025年7月降水和气温各是多少？',year:2025,scope:'station:shigu'})
  assert.equal(july.status,200)
  assert.match(july.data.answer,/235 mm.*23\.59 °C/s,'Annual corrections must not replace monthly observations')
  const dry=await api(page,'/api/ecology/agent',{prompt:'石鼓2021年11月至2022年1月偏干事件确认回升多少格？',year:2025,scope:'station:shigu'})
  assert.match(dry.data.answer,/2021-11 至 2022-01.*确认回升 5 格/s)
  const agent=await api(page,'/api/ecology/agent',{prompt:'石鼓2025年的气温和降水各是多少？',scope:'station:shigu',year:2025,scenario:'baseline'})
  assert.equal(agent.status,200)
  assert.equal(agent.data.results.find(row=>row.metric==='temp').current,12.75)
  assert.equal(agent.data.results.find(row=>row.metric==='precip').current,913)
  assert.equal(agent.data.results[0].sha256,changed.run.sha256)
  await reload(page)
  assert.equal((await read(page,endpoint)).run.sha256,changed.run.sha256)
  report.checks.push('Real correction form previews and commits; IndexedDB survives reload; current and comparison assessments, yearly monitoring layers, temperature/precipitation series and agent facts share verified correction hashes.')
  console.log('Public correction, comparison, monitoring, series and agent checks passed.')

  const observer=attach(await context.newPage()),contender=attach(await context.newPage())
  await open(observer,'scene=ecology&scope=station:shigu&station=shigu&year=2025')
  await open(contender,'scene=methods&dataTab=sources&scope=station:shigu&station=shigu&year=2025')
  const summary=observer.locator('.analysis-summary')
  await summary.getByText(/EEI 等权均值/).waitFor()
  await observer.evaluate(()=>{window.__workspaceChanges=0;window.addEventListener('jinsha-workspace-change',()=>window.__workspaceChanges++)})
  const revision=(await read(page,'/api/ecology/amendments')).revision
  const race=await Promise.all([api(page,'/api/ecology/amendments',{...draft,field:'temperature',value:20,revision}),
    api(contender,'/api/ecology/amendments',{...draft,field:'temperature',value:21,revision})])
  assert.deepEqual(race.map(value=>value.status).sort(),[201,409])
  const winner=race.find(value=>value.status===201).data.entries[0]
  await observer.waitForFunction(()=>window.__workspaceChanges>0)
  const concurrentReport=await read(page,endpoint)
  const expectedEei=concurrentReport.summary.means.eei.toLocaleString('zh-CN',{maximumFractionDigits:2})
  await summary.getByText('EEI 等权均值 '+expectedEei+' 分').waitFor()
  assert.equal(concurrentReport.stations[0].inputs.temp,winner.value)
  const original=page
  await observer.bringToFront()
  page=observer;await shot('cross-tab-assessment');page=original
  await contender.close();await observer.close()
  report.checks.push('Two real tabs racing at the same revision produce one commit and one 409. BroadcastChannel refreshes a third tab’s rendered assessment without reload.')

  await open(page,'scene=ecology&scope=station:shigu&station=shigu&year=2025')
  await page.getByRole('button',{name:'保存成果',exact:true}).waitFor({state:'visible'})
  await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(button=>button.textContent==='保存成果')?.disabled)
  await page.getByRole('button',{name:'保存成果',exact:true}).click()
  await page.getByRole('status').filter({hasText:'成果已保存'}).waitFor()
  await open(page,'scene=results')
  await page.locator('.archive-options summary').click()
  const evidenceDownload=page.waitForEvent('download')
  await page.getByRole('button',{name:'完整证据 JSON',exact:true}).click()
  const evidence=JSON.parse(await readFile(await(await evidenceDownload).path(),'utf8'))
  assert.equal(await verifySaved(evidence),true)
  assert.equal(evidence.report.stations[0].inputs.precip,913)
  assert.equal(evidence.report.stations[0].inputs.temp,winner.value)
  await writeFile(join(output,'public-correction-evidence.json'),JSON.stringify(evidence,null,2)+'\n')
  await shot('saved-evidence')
  await open(page,'scene=methods&dataTab=sources&scope=station:shigu&station=shigu&year=2025')
  await page.getByRole('button',{name:'区域修正与复核',exact:true}).click()
  const correctionHistory=editor.locator('details.eco-details').filter({hasText:'修正历史'})
  await correctionHistory.locator('summary').click()
  const initialEntry=correctionHistory.locator('li').filter({hasText:draft.reason}).filter({hasText:'913'})
  await initialEntry.getByRole('button',{name:'撤销此记录',exact:true}).click()
  await editor.getByRole('status').filter({hasText:'已撤销修正'}).waitFor()
  let history=await read(page,'/api/ecology/amendments')
  assert.equal(history.entries.find(row=>row.id===1).reverted,true)
  for(const entry of history.entries.filter(row=>!row.reverted)) {
    const reverted=await api(page,'/api/ecology/amendments/'+entry.id+'/revert',{revision:history.revision})
    assert.equal(reverted.status,200);history=reverted.data
  }
  assert.equal((await read(page,endpoint)).run.sha256,baseline.run.sha256)
  assert.equal((await read(page,pairedEndpoint)).run.sha256,baselinePair.run.sha256)
  assert.equal((await read(page,'/api/monitoring/climate-series')).values.shigu[2025].rainChanged,false)
  assert.equal(evidence.report.stations[0].inputs.precip,913,'Downloaded evidence remains the original adopted snapshot after undo')
  report.checks.push('Saved evidence downloads without an external connection, verifies its hash, and retains adopted inputs. Real undo UI plus remaining undo calls restore both original assessment hashes.')
  console.log('Public cross-tab persistence, saved evidence and undo checks passed.')

  await open(page,'scene=methods&dataTab=field')
  const field=page.getByRole('region',{name:'现场设备与无人机真实资料导入'})
  await field.getByRole('button',{name:'手动添加一条记录',exact:true}).click()
  for(const [label,value] of [['记录号','public-manual-zero'],['对象名称','隔离测试零值'],['观测时间（带时区 ISO）','2025-01-01T08:00:00+08:00'],
    ['经度 °E','100'],['纬度 °N','28'],['数值（1，缺测留空）','0'],['真实资料来源','PUBLIC-BROWSER-TEST ONLY']])await field.getByLabel(label,{exact:true}).fill(value)
  await field.getByRole('button',{name:'校验并预览这条记录',exact:true}).click()
  await field.locator('.field-preview').waitFor()
  assert.match(await field.locator('.field-preview tbody').textContent(),/ndvi.*0.*1/s)
  await field.getByLabel('来源与导入说明',{exact:true}).fill('隔离自动化临时测试，不属真实现场记录。')
  await field.getByRole('button',{name:'确认导入并留痕',exact:true}).click()
  await page.waitForFunction(async()=>{const state=await(await fetch('/api/field-data')).json();return state.imports.length===1})
  assert.equal((await read(page,'/api/field-data')).imports[0].records[0].value,0)
  await reload(page)
  await field.getByRole('button',{name:'手动添加一条记录',exact:true}).waitFor()
  assert.equal((await read(page,'/api/field-data')).imports[0].records[0].recordId,'public-manual-zero')
  const columns='kind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source'
  const valid='sensor,public-csv-zero,隔离CSV零值,2025-02-28T08:00:00+08:00,100,28,,,,,ndvi,0,1,PUBLIC-BROWSER-TEST ONLY'
  const invalid='sensor,public-csv-invalid,隔离CSV非法日期,2025-02-30T08:00:00+08:00,100,28,,,,,ndvi,0.5,1,PUBLIC-BROWSER-TEST ONLY'
  const mixed=[columns,valid,invalid].join('\r\n')
  await field.getByLabel('读取现场资料 CSV',{exact:true}).setInputFiles({name:'mixed-errors.csv',mimeType:'text/csv',buffer:Buffer.from(mixed)})
  await field.getByRole('button',{name:'预览导入',exact:true}).click()
  await field.getByRole('alert').filter({hasText:'2025-02-30'}).waitFor()
  assert.equal(await field.getByRole('button',{name:'确认导入并留痕',exact:true}).isDisabled(),true)
  const failedPreview=await api(page,'/api/field-data/preview',{csv:mixed})
  assert.equal((await api(page,'/api/field-data/imports',{csv:mixed,previewHash:failedPreview.data.previewHash,reason:'隔离测试错误批次不得导入'})).status,400)
  assert.equal((await read(page,'/api/field-data')).imports.length,1)
  await shot('field-invalid-csv')
  const missing='sensor,public-csv-missing,隔离CSV缺测,2025-02-28T08:00:00+08:00,100,28,,,,,ndvi,,1,PUBLIC-BROWSER-TEST ONLY'
  const csv=[columns,valid,missing].join('\r\n')
  await field.getByLabel('读取现场资料 CSV',{exact:true}).setInputFiles({name:'validated.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
  await field.getByRole('button',{name:'预览导入',exact:true}).click()
  await field.getByText('可新增 2 条',{exact:false}).waitFor()
  await field.getByLabel('来源与导入说明',{exact:true}).fill('隔离CSV测试：零值与缺测分别保存。')
  await field.getByRole('button',{name:'确认导入并留痕',exact:true}).click()
  await page.waitForFunction(async()=>{const state=await(await fetch('/api/field-data')).json();return state.imports.length===2})
  await reload(page)
  const imported=await read(page,'/api/field-data')
  assert.deepEqual(imported.imports[1].records.map(row=>row.value),[0,null])
  await field.locator('details summary').click()
  await field.getByText('隔离CSV缺测',{exact:false}).waitFor()
  await shot('field-persisted')
  report.checks.push('Real manual and CSV forms preserve zero and missing values separately; invalid calendar rows disable UI submission and reject the whole mixed batch; valid imports survive reload in IndexedDB.')
  console.log('Public manual and CSV import checks passed.')

  await open(page,'scene=methods&dataTab=methods')
  await page.getByRole('button',{name:'打开气候核查台账',exact:true}).click()
  const audit=page.getByRole('region',{name:'气候档案逐项对账'})
  await audit.getByLabel('筛选气候对账站名或年份',{exact:true}).fill('金江街 2023')
  await audit.locator('tbody details summary').first().click()
  await audit.getByRole('button',{name:'核查此对记录',exact:true}).click()
  const review=audit.getByRole('region',{name:'当前气候记录核查'})
  for(const [statusValue,reason] of [['explained','隔离浏览器流程测试，测试材料不代表真实订正确认。'],['rejected','隔离浏览器二次核查测试，检查追加历史与来源保留。']]) {
    await review.getByRole('combobox').selectOption(statusValue)
    await review.getByLabel('核查署名',{exact:true}).fill('浏览器回归')
    await review.getByLabel('真实来源（文件、链接或记录号）',{exact:true}).fill('PUBLIC-BROWSER-TEST ONLY')
    await review.getByLabel('核查说明',{exact:true}).fill(reason)
    await review.getByRole('button',{name:'保存核查标注并留痕',exact:true}).click()
    await review.getByText(statusValue==='explained'?'#1 · 已解释':'#2 · 退回核查',{exact:false}).waitFor()
  }
  const journal=await read(page,'/api/ecology/climate-reviews')
  assert.equal(journal.revision,2);assert.equal(journal.entries[1].previousId,1)
  assert.deepEqual(journal.entries.map(row=>row.status),['explained','rejected'])
  const reconciliation=await read(page,'/api/ecology/climate-reconciliation')
  const sourcePair=reconciliation.records.find(row=>row.station==='金江街' && row.year===2023)
  assert.equal(journal.entries[0].recordSignature,climateReviewSignature(sourcePair))
  const stale=await api(page,'/api/ecology/climate-reviews',{...journal.entries[1],revision:journal.revision,recordSignature:'expired-signature'})
  assert.equal(stale.status,409);assert.equal((await read(page,'/api/ecology/climate-reviews')).revision,2)
  assert.equal((await read(page,endpoint)).run.sha256,baseline.run.sha256)
  const reviewDownload=page.waitForEvent('download')
  await audit.getByRole('button',{name:'导出核查记录 JSON',exact:true}).click()
  const exportedReviews=JSON.parse(await readFile(await(await reviewDownload).path(),'utf8'))
  assert.deepEqual(exportedReviews.journal,journal)
  await review.scrollIntoViewIfNeeded();await shot('climate-review-history')
  await reload(page)
  assert.deepEqual(await read(page,'/api/ecology/climate-reviews'),journal)
  report.checks.push('Real climate review form appends both statuses with reviewer, source and prior-entry linkage; outdated record signatures return 409; history survives reload, downloads intact and does not change assessment hashes.')

  await open(page,'scene=methods&dataTab=remote')
  await page.getByRole('link',{name:'NDVI GeoTIFF',exact:true}).waitFor()
  const rasterUrl=await page.getByRole('link',{name:'NDVI GeoTIFF',exact:true}).getAttribute('href')
  assert.ok(rasterUrl.startsWith(report.origin+'remote-sensing/'))
  const rasterDownload=page.waitForEvent('download')
  await page.getByRole('link',{name:'NDVI GeoTIFF',exact:true}).click()
  const raster=await readFile(await(await rasterDownload).path())
  assert.ok(raster.length>1000);assert.ok(raster.subarray(0,4).equals(Buffer.from([73,73,42,0])) || raster.subarray(0,4).equals(Buffer.from([77,77,0,42])))
  await page.waitForFunction(()=>document.querySelector('.remote-map img')?.naturalWidth>0)
  await shot('remote-same-origin')
  const isolated=await browser.newContext({viewport:{width:1424,height:900}})
  await isolated.route('https://**/*',route=>route.abort())
  const clean=attach(await isolated.newPage())
  await open(clean,'scene=methods&dataTab=field')
  assert.deepEqual(await read(clean,'/api/ecology/amendments'),{revision:0,entries:[]})
  assert.deepEqual(await read(clean,'/api/field-data'),{revision:0,imports:[]})
  assert.deepEqual(await read(clean,'/api/ecology/climate-reviews'),{revision:0,entries:[]})
  assert.equal((await read(clean,endpoint)).run.sha256,baseline.run.sha256)
  assert.equal(await clean.evaluate(()=>localStorage.getItem('jinsha-evidence-v1')),null)
  await open(clean,'scene=dashboard&board=study&year=2025&compareYear=2024&drop=0.02&budget=3')
  const study=clean.locator('.js-study')
  await study.locator('.js-plot canvas').waitFor()
  assert.equal(await study.locator('.js-queue tbody tr').count(),20)
  const studyDock=clean.locator('.study-status')
  const studyScope=study.getByRole('combobox',{name:'研究范围'})
  assert.match(await studyDock.locator('.study-status-area').textContent(),/全流域\s*20 站/)
  assert.match(await studyDock.locator('.study-status-detail').textContent(),/仅按降幅.*候选 5 站.*拟核查 3 站/)
  await studyScope.selectOption('zone:下游库区')
  assert.match(await studyDock.locator('.study-status-area').textContent(),/下游库区\s*6 站/)
  await study.getByRole('button',{name:'图表大屏'}).click()
  await clean.locator('.timeline-stations').getByText('6 站',{exact:true}).waitFor()
  const profile=clean.locator('.board-profile')
  const radarSvg=profile.locator('.dashboard-echart svg')
  await radarSvg.locator('text').filter({hasText:'低干扰'}).waitFor()
  const initialRadar=await radarSvg.boundingBox()
  assert.ok(initialRadar.height>=240,'The radar needs space for all six dimensions and its legend')
  await profile.getByRole('button',{name:/^放大/}).click()
  await clean.waitForFunction(height=>document.querySelector('.board-figure:modal .dashboard-echart svg')?.getBoundingClientRect().height>height+100,initialRadar.height)
  await profile.getByRole('button',{name:'查看数据表'}).click()
  assert.equal(await profile.locator('tbody tr').count(),6)
  await clean.keyboard.press('Escape')
  await profile.locator('.board-figure:modal').waitFor({state:'detached'})
  await profile.getByRole('button',{name:'显示图表'}).click()
  await radarSvg.waitFor()
  const climatePanel=clean.locator('.board-climate')
  await climatePanel.getByRole('button',{name:'查看数据表'}).click()
  await climatePanel.getByRole('button',{name:'2024',exact:true}).click()
  assert.equal(await clean.getByRole('combobox',{name:'大屏对照年份'}).inputValue(),'')
  await clean.locator('.board-kpis').getByText('NDVI 较2023年变化').waitFor()
  await clean.locator('.board-actions select').selectOption('2025')
  await clean.getByRole('combobox',{name:'大屏分析范围'}).selectOption('subbasin:4060869640')
  await clean.locator('.timeline-stations').getByText('0 站',{exact:true}).waitFor()
  await clean.getByRole('button',{name:'研究专题',exact:true}).click()
  await studyDock.locator('.study-status-notice').filter({hasText:'范围内无站点'}).waitFor()
  assert.equal(await studyDock.locator('.study-status-area b').textContent(),'0 站')
  await studyScope.selectOption('basin')
  const initialSize=clean.viewportSize()
  for(const size of [{width:1366,height:768},{width:1920,height:1080},{width:2880,height:1341}]){
    await clean.setViewportSize(size)
    await study.locator('.js-map-tools').waitFor()
    await clean.waitForFunction(()=>document.querySelector('.js-basin')?.width>innerWidth*.35)
    const layout=await study.evaluate(el=>{
      const box=selector=>el.querySelector(selector).getBoundingClientRect()
      const left=box('.js-settings'),center=box('.js-plot'),right=box('.js-inspector')
      return left.left<2 && right.right>=innerWidth-2 && center.width>=innerWidth*.43 &&
        center.height>innerHeight*.78 && box('.js-dispatch').bottom<=left.bottom+1 &&
        box('.js-focus').bottom<=right.bottom+1 && box('.js-scroll').height>innerHeight*.33 &&
        el.scrollWidth===el.clientWidth
    })
    assert.ok(layout,'The study must use the full viewport while keeping both action areas visible at '+size.width)
  }
  await study.getByRole('button',{name:'放大视图',exact:true}).click()
  await study.locator('.js-plot.is-expanded').waitFor()
  await study.locator('.js-years button').filter({hasText:'2020'}).click()
  assert.equal(await study.locator('.js-plot:modal').isVisible(),true,'Changing year must preserve the fullscreen plot')
  await study.locator('.js-history header').filter({hasText:'2019 → 2020'}).waitFor()
  await study.locator('.js-years button').filter({hasText:'2025'}).click()
  await clean.keyboard.press('Escape')
  await study.locator('.js-plot.is-expanded').waitFor({state:'detached'})
  await study.getByRole('button',{name:'降水与绿度',exact:true}).click()
  const scatter=study.locator('.js-plot .dashboard-echart svg')
  await scatter.locator('text').first().waitFor()
  assert.ok((await scatter.boundingBox()).width>initialSize.width*.35,'Plot must retain full width, independent of icon CSS')
  // A newly mounted ECharts symbol starts at scale zero. Wait for the real hit area.
  const dot=scatter.locator('path[fill="'+mint+'"]').first()
  await dot.waitFor({state:'visible'})
  await dot.hover()
  await scatter.locator('text').filter({hasText:/年降水变化\s+[+-]?[0-9.]+ mm/}).first().waitFor()
  assert.ok(!(await scatter.textContent()).includes('{@'))
  await study.getByRole('button',{name:'空间分布',exact:true}).click()
  await study.getByRole('button',{name:'放大地图',exact:true}).click()
  await study.getByRole('button',{name:'定位可比站点',exact:true}).click()
  await clean.setViewportSize({width:390,height:844})
  assert.equal(await studyDock.evaluate(el=>{
    const box=el.getBoundingClientRect()
    const above=document.querySelector('.js-study').getBoundingClientRect()
    return el.scrollWidth<=el.clientWidth && box.bottom<=innerHeight && above.bottom<=box.top &&
      [...el.querySelectorAll('.study-status-context span,.study-status-context b,.study-status-notice,button.study-status-info')].every(node=>{
        const item=node.getBoundingClientRect()
        return !item.width || (item.top>=box.top && item.bottom<=box.bottom)
      })
  }),true,'Study status must fit its own row without clipping or covering the study')
  const filters=study.getByRole('button',{name:'筛选',exact:true})
  await filters.click()
  await studyScope.waitFor({state:'visible'})
  await study.getByRole('button',{name:'收起',exact:true}).click()
  await studyScope.waitFor({state:'hidden'})
  report.checks.push('Desktop and zoomed layouts fill the available area with visible actions. Mobile filters, map controls, scatter switch and Escape restore work.')
  const dataInfo=studyDock.getByRole('button',{name:'数据说明'})
  await dataInfo.focus()
  await clean.keyboard.press('Enter')
  await studyDock.getByText(/拟核查 金江街、绥江、溪洛渡/).waitFor()
  await clean.keyboard.press('Escape')
  await studyDock.locator('[popover]').waitFor({state:'hidden'})
  await clean.setViewportSize(initialSize)
  await study.locator('.js-modes').getByRole('button',{name:/五年新低/}).click()
  assert.equal(await study.locator('.js-years button[title*="数据不足"] i').count(),0,'Missing data must not be drawn as positive bars')
  await study.getByRole('button',{name:'候选 3'}).click()
  assert.match(await study.locator('.js-queue tbody').innerText(),/盐源/)
  await study.locator('.js-modes').getByRole('button',{name:/仅按降幅/}).click()
  await study.getByRole('button',{name:'绥江',exact:true}).click()
  assert.match(await study.locator('.js-focus').innerText(),/绥江/)
  await study.getByRole('button',{name:'查看站点证据'}).click()
  await study.getByText(/SoilGrids.*有效覆盖/).waitFor()
  await study.getByRole('button',{name:'历史检验'}).click()
  await study.locator('.js-outcome').waitFor()
  const studyDownload=clean.waitForEvent('download')
  await study.getByRole('button',{name:'研究数据 JSON'}).click()
  const studyEvidence=JSON.parse(await readFile(await(await studyDownload).path(),'utf8'))
  assert.equal(studyEvidence.selectedStationId,'suijiang')
  assert.equal(studyEvidence.climateRevision,0)
  assert.deepEqual(studyEvidence.fieldSelection,['jinjiangjie','suijiang','xiluodu'])
  assert.equal(studyEvidence.replay.used,6)
  assert.equal(studyEvidence.replay.folds.filter(f=>f.included && f.jointHits<f.simpleHits).length,1)
  assert.equal(studyEvidence.replay.count,11)
  assert.equal(studyEvidence.replay.joint,7)
  assert.equal(studyEvidence.replay.simple,7)
  assert.equal(studyEvidence.inputs.length,20)
  await study.locator('nav').getByRole('button',{name:'外业核查'}).click()
  await study.getByRole('button',{name:'下载观测回填模板'}).waitFor()
  assert.equal(await study.locator('tbody tr').count(),3)
  const imageReview=study.locator('.js-review').first()
  await clean.setViewportSize({width:320,height:690})
  await imageReview.locator('summary').click()
  assert.ok(await imageReview.evaluate(el=>{
    const plan=el.closest('.js-field-plan')
    const station=el.closest('tr').firstElementChild.getBoundingClientRect()
    return plan.scrollWidth<=plan.clientWidth+1 && station.bottom<=el.getBoundingClientRect().top &&
      Array.from(el.querySelectorAll('label')).every(label=>label.scrollWidth<=label.clientWidth+1)
  }),'The pinned station name must not obscure review labels on a phone')
  await imageReview.locator('select').selectOption('暂缓外业')
  await imageReview.getByRole('button',{name:'保存判读'}).click()
  await imageReview.getByText('请填写判读依据').waitFor()
  await imageReview.locator('input').fill('回归测试，待补两期同季影像')
  await imageReview.getByRole('button',{name:'保存判读'}).click()
  await study.getByText(/回填模板含 2 站/).waitFor()
  await clean.reload()
  await imageReview.locator('summary').filter({hasText:'暂缓外业'}).waitFor()
  await imageReview.locator('summary').click()
  assert.equal(await imageReview.locator('input').inputValue(),'回归测试，待补两期同季影像')
  await clean.setViewportSize(initialSize)
  report.checks.push('Study selections, station soil context, retrospective results, JSON, field plans, climate overrides and undo work at the Pages subpath.')
  await open(clean,'board=study&year=2030&compareYear=2024')
  await clean.getByText(/链接年份超出 2015—2025 年/).waitFor()
  assert.equal(await study.getByRole('combobox',{name:'研究年'}).inputValue(),'2025')
  assert.equal(new URL(clean.url()).searchParams.get('compareYear'),'2024')
  assert.equal((await api(clean,'/api/monitoring/annual?year=2030&metric=ndvi')).status,422)
  // The loading header also contains the export button, disabled until both archives are ready.
  await study.locator('.js-workspace').waitFor()
  const resetDownload=clean.waitForEvent('download')
  await study.getByRole('button',{name:'研究数据 JSON'}).click()
  const resetEvidence=JSON.parse(await readFile(await(await resetDownload).path(),'utf8'))
  assert.equal(resetEvidence.inputs.length,20)
  assert.equal(resetEvidence.replay.count,11)
  await open(clean,'demo=1&scene=methods&dataTab=compliance')
  assert.equal(await clean.locator('[aria-label="三分钟连续实录导引"]').count(),0,'Public build must ignore demo=1 guide')
  assert.equal(await clean.locator('[aria-label="赛项合规与权威指标核对"]').count(),0,'Public build must block compliance tab')
  assert.doesNotMatch(await clean.evaluate(()=>document.body.innerText),/评分|答辩|实录/,'Public build must contain zero internal competition terms')
  await open(clean,'')
  assert.doesNotMatch(await clean.evaluate(()=>document.body.innerText),/评分|答辩|实录/,'Public landing page must contain zero internal competition terms')
  await checkWorkbench(clean,report.origin)
  await isolated.close()
  report.recovery=await checkRecovery(browser,report.origin,output,{snapshot:true,isolated:true})
  assert.deepEqual(report.staticApiRequests,[],'No browser API call may depend on the stopped Node service or a static-host API fallback')
  assert.deepEqual(report.errors,[],'No uncaught browser runtime exception')
  report.checks.push('Packaged preview and actual GeoTIFF download work at the Pages subpath with external HTTPS blocked. A fresh browser context has no imported records, review history, corrections or saved evidence.')
  report.passed=true
  await context.close()
  console.log('Public browser regression passed. Evidence: '+output)
} catch(error) {
  report.passed=false;report.failure=error.stack ?? error.message
  if(page && !page.isClosed())await shot('failure').catch(()=>{})
  throw error
} finally {
  await writeFile(join(output,'public-browser-report.json'),JSON.stringify(report,null,2)+'\n')
  await writeFile(join(output,'public-source-service.log'),serviceLog)
  await browser?.close()
  await stopService()
  if(staticServer){staticServer.closeAllConnections();await new Promise(resolve=>staticServer.close(resolve))}
  // Retain isolated exports and evidence so failures remain inspectable after the process exits.
  console.log('Public browser scratch: '+scratch)
}
