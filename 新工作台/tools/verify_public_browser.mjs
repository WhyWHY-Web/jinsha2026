import {checkForest} from './check_forest_browser.mjs'
import {checkBriefOffline} from './check_brief_offline_browser.mjs'
import {checkWorkbench} from './check_workbench_browser.mjs'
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
  await page.locator('.mt-landing').waitFor()
  const initial=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name))
  assert.deepEqual(initial.filter(url=>/snapshot\/source\/|\/DashboardChart-|\/vendor-maplibre/.test(url)),[])
  await open(page,'board=study&mode=recovery&pane=years')
  await page.locator('.yr-spark').first().waitFor()
  await page.locator('.yr-support').filter({hasText:/7\s*\/\s*27/}).waitFor()
  // The station chart can render before the map finishes its two requests.
  await page.locator('.yr-map-block .yr-retry').waitFor({state:'detached'})
  const yearsRes=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name))
  for(const path of ['derived/ecology/years/2015','api/dashboard','map/display/basin','map/display/river-network']){
    assert.equal(yearsRes.filter(url=>url.endsWith('/snapshot/'+path+'.json')).length,1,'one request for '+path)
  }
  await open(page,'board=study&mode=recovery&pane=meeting')
  await page.locator('#mt-stage-evidence').click()
  await page.locator('.mt-readings b').first().waitFor()
  const firstPeriod=page.locator('.mt-periods [aria-pressed=true]')
  await firstPeriod.waitFor({state:'visible'})
  assert.equal(await firstPeriod.getAttribute('aria-label'),'第2期')
  assert.equal(await firstPeriod.textContent(),'第2期')
  assert.match(await page.locator('.mt-readings').innerText(),/-0\.00415/)
  assert.equal(await page.locator('.mt-cell').count(),9)
  assert.equal(await page.locator('.claim-review:visible').count(),0)
  await page.getByLabel('添加对比林格').selectOption('R16C10')
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('gridCompare')==='R16C10')
  await page.goto(new URL('?board=study&mode=recovery&pane=years&online=0&model=0',report.origin).href,{waitUntil:'domcontentloaded'})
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
  report.checks.push('Default landing opens annual map cleanly without raw climate archive or heavy chart bundles; Service Worker cache serves offline.')
  await context.setOffline(true)
  try {
    await open(page,'board=study&mode=recovery&pane=meeting&gridCompare=R16C10')
    await page.locator('#mt-stage-evidence').click()
    await page.locator('.mt-map [data-contours=true]').waitFor({state:'attached'})
    await page.locator('.mt-readings b').nth(1).waitFor()
    assert.deepEqual(await page.locator('.mt-readings b').allTextContents(),['R16C11','R16C10'])
    await page.getByLabel('当前林格',{exact:true}).selectOption('R16C10')
    await page.waitForFunction(()=>new URLSearchParams(location.search).get('gridCompare')==='R16C11')
    const stage=name=>page.locator('.mt-stages').getByRole('button',{name,exact:true}).click()
    await stage('简报核查')
    await page.locator('.mt-landing, .claim-review').first().waitFor()
    await stage('林格证据')
    await page.getByRole('button',{name:'搜索林格',exact:true}).click()
    await page.getByLabel('查找复核林格').fill('R99')
    await page.locator('.rg-empty').getByRole('button',{name:'显示本次全部 9 格'}).waitFor()
    await page.locator('.rg-empty').getByRole('button',{name:'显示本次全部 9 格'}).click()
    await page.locator('.mt-readings b').first().waitFor()
    report.checks.push('Meeting opens at brief review, switches to forest cell evidence offline, swaps comparison cells and restores full cell filter.')
    await open(page,'scene=methods&dataTab=sources')
    await page.locator('.source-matrix').waitFor()
    await page.getByRole('button',{name:'复核提示',exact:true}).click()
    await page.getByLabel('检索核查站点').waitFor()
    await page.getByRole('button',{name:'数据与可信度',exact:true}).click()
  } finally {await context.setOffline(false)}
  await checkFirstLink(browser,cacheName,'board=study&mode=recovery&pane=years&trendMode=pair&trendBase=2019&trendYear=2020&trendStation=pingshan',
    '.yr-map',['derived/ecology/years/2019'])
  const {areas}=JSON.parse(await readFile(join(web,'snapshot/recovery/catalog.json'),'utf8'))
  const {area,defaultRun}=areas.find(row=>row.area==='muli')
  const run='recovery/runs/'+defaultRun
  const {cells}=JSON.parse(await readFile(join(web,'snapshot',run,'cells.json'),'utf8'))
  await checkFirstLink(browser,cacheName,'board=study&mode=recovery&runId='+defaultRun+'&cell='+cells[0].id,
    '.meeting',[run+'/info',run+'/cells'])
  report.checks.push('Opening a non-default year or a Muli cell in a fresh browser preserves the actual selection in the versioned public cache.')

  const baseline=await read(page,endpoint)
  assert.equal(await verifyAssessment(baseline),true)
  const july=await api(page,'/api/ecology/agent',{prompt:'石鼓2025年7月降水和气温各是多少？',year:2025,scope:'station:shigu'})
  assert.equal(july.status,200)
  assert.match(july.data.answer,/235 mm.*23\.59 °C/s)
  const dry=await api(page,'/api/ecology/agent',{prompt:'石鼓2021年11月至2022年1月偏干事件确认回升多少格？',year:2025,scope:'station:shigu'})
  assert.match(dry.data.answer,/2021-11 至 2022-01.*确认回升 5 格/s)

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
  await shot('saved-evidence')

  const isolated=await browser.newContext({viewport:{width:1424,height:900}})
  await isolated.route('https://**/*',route=>route.abort())
  const clean=attach(await isolated.newPage())
  await open(clean,'scene=dashboard&board=charts&scope=zone:下游库区&year=2025')
  assert.equal((await api(clean,'/api/monitoring/annual?year=2030&metric=ndvi')).status,422)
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

  await open(clean,'demo=1&scene=methods&dataTab=compliance')
  assert.equal(await clean.locator('[aria-label="三分钟连续实录导引"]').count(),0,'Public build must ignore demo=1 guide')
  assert.equal(await clean.locator('[aria-label="赛项合规与权威指标核对"]').count(),0,'Public build must block compliance tab')
  assert.doesNotMatch(await clean.evaluate(()=>document.body.innerText),/评分|答辩|实录/,'Public build must contain zero internal competition terms')
  await open(clean,'')
  await clean.locator('.mt-landing').waitFor()
  assert.doesNotMatch(await clean.evaluate(()=>document.body.innerText),/评分|答辩|实录/,'Public landing page must contain zero internal competition terms')
  await checkWorkbench(clean,report.origin)
  await isolated.close()
  report.recovery=await checkRecovery(browser,report.origin,output,{snapshot:true,isolated:true})
  assert.deepEqual(report.staticApiRequests,[],'No browser API call may depend on the stopped Node service or a static-host API fallback')
  assert.deepEqual(report.errors,[],'No uncaught browser runtime exception')
  report.checks.push('Public static build default landing, offline SW cache, charts, ecology save, clean workbench and recovery checks passed.')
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
