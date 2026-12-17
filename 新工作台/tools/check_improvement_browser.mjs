import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkImprovements(page,origin,output) {
  await page.setViewportSize({width:1366,height:768})
  const initialRequests=[]
  const recordInitial=request=>initialRequests.push(new URL(request.url()).pathname)
  page.on('request',recordInitial)
  const started=Date.now()
  await page.goto(new URL('?scene=dashboard&board=map&online=0&year=2025',origin).href,{waitUntil:'domcontentloaded'})
  await page.locator('.map-surface[data-map-status="ready"]').waitFor()
  const firstLayerMs=Date.now()-started
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  page.off('request',recordInitial)
  assert.ok(!initialRequests.includes('/api/layers/rsei'),'Risk dashboard does not load unused RSEI raster data')
  const dashboard=await (await fetch(new URL('/api/dashboard',origin))).json()
  const scopeSelect=page.getByRole('combobox',{name:'大屏分析范围'})
  const stationOptions=await scopeSelect.locator('optgroup[label^="项目研究站"] option').evaluateAll(nodes=>nodes.map(node=>({value:node.value,label:node.textContent})))
  assert.deepEqual(stationOptions.map(option=>option.value).sort(),dashboard.stations.map(station=>'station:'+station.id).sort(),'Every registered station can be selected by name')
  for(const id of ['shigu','gangtuo']) {
    const station=dashboard.stations.find(station=>station.id===id)
    assert.ok(station,'Demo station is registered: '+id)
    assert.ok(stationOptions.find(option=>option.value==='station:'+station.id).label.includes(station.name))
    await scopeSelect.selectOption('station:'+station.id)
    await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===1)
    assert.equal(await page.locator('.board-selection-label b').textContent(),station.name)
    await page.getByRole('button',{name:'进入'+station.name+'近景',exact:true}).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('scope'),'station:'+station.id)
  }
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===1)
  assert.equal(await scopeSelect.inputValue(),'station:gangtuo','Single-station scope survives a shared URL reload')
  let bboxRequests=0
  const recordBounds=request=>{if(new URL(request.url()).pathname==='/api/ecology/assess')bboxRequests++}
  page.on('request',recordBounds)
  await scopeSelect.selectOption('bbox')
  const bounds='99,26,101,28'
  await page.getByRole('textbox',{name:'大屏范围坐标'}).fill(bounds)
  assert.equal(bboxRequests,0,'Editing rectangle coordinates does not send incomplete assessment requests')
  const applied=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/ecology/assess' && new URL(response.url()).searchParams.get('bbox')===bounds)
  await page.getByRole('button',{name:'应用范围',exact:true}).click()
  assert.equal((await applied).status(),200)
  page.off('request',recordBounds)
  assert.equal(new URL(page.url()).searchParams.get('bbox'),bounds)
  await scopeSelect.selectOption('basin')
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  await page.screenshot({path:join(output,'improvement-station-scope-1366.png')})
  const catalog=await (await fetch(new URL('/api/remote-sensing',origin))).json()
  const samples=catalog.areas.filter(area=>area.result?.quality==='valid')
  assert.ok(samples.length>=3,'Three actual published AOIs are available')
  const timings=[]
  for(const sample of samples.slice(0,3)) {
    const began=Date.now()
    await page.getByRole('combobox',{name:'主地图遥感成果'}).selectOption(sample.result.artifactId)
    await page.locator('.map-surface[data-raster-status="ready"]').waitFor()
    console.log('AOI rendered',sample.name,Date.now()-began+' ms')
    timings.push({name:sample.name,artifactId:sample.result.artifactId,observedAt:sample.result.observedAt,displayMs:Date.now()-began})
    if(await page.locator('.board-remote-evidence').getAttribute('open')===null)await page.locator('.board-remote-evidence summary').click()
    assert.match(await page.locator('.board-remote-evidence').textContent(),new RegExp(sample.result.itemId))
    await page.screenshot({path:join(output,'improvement-before-download.png')})
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('.board-remote-evidence a').filter({hasText:'ndvi.tif'}).click()])
    assert.equal(await download.failure(),null)
    for(const name of ['二维地图','三维地图','流域三维模型']) {
      await page.getByRole('button',{name,exact:true}).click()
      await page.locator('.map-surface[data-raster-status="ready"]').waitFor()
      assert.equal(await page.locator('.map-surface').getAttribute('data-raster-url'),'/api/remote-sensing/artifacts/'+sample.result.artifactId+'/preview.png')
    }
  }
  console.log('Three AOIs, downloads and all map modes passed')
  await page.getByRole('slider',{name:'成果透明度'}).fill('0.4')
  assert.equal(new URL(page.url()).searchParams.get('opacity'),'0.4')
  await page.screenshot({path:join(output,'improvement-remote-1366.png')})
  await page.getByRole('button',{name:'恢复流域全貌',exact:true}).click()
  const options=await (await fetch(new URL('/api/ecology/options',origin))).json()
  const zone=options.regions.find(region=>region.kind==='zone' && region.count>1)
  await page.getByRole('combobox',{name:'大屏分析范围'}).selectOption(zone.id)
  await page.waitForFunction(count=>document.querySelectorAll('.board-risk tbody tr').length===count,zone.count)
  await page.getByRole('combobox',{name:'大屏对照年份'}).selectOption('2020')
  await page.getByRole('button',{name:'导出本次 JSON',exact:true}).waitFor()
  await page.screenshot({path:join(output,'improvement-before-export.png')})
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出本次 JSON',exact:true}).click()])
  const evidence=JSON.parse(await readFile(await download.path(),'utf8'))
  assert.equal(evidence.report.scope.id,zone.id)
  assert.equal(evidence.report.year,2025)
  assert.equal(evidence.report.comparison.year,2020)
  assert.equal(evidence.report.stations.length,zone.count)
  // A delayed response for the former scope must never replace the current scope.
  await page.route('**/api/ecology/assess?**',async route=>{
    if(new URL(route.request().url()).searchParams.get('scope')===zone.id)await new Promise(resolve=>setTimeout(resolve,250))
    await route.continue().catch(()=>{})
  })
  await page.getByRole('combobox',{name:'大屏分析范围'}).selectOption('basin')
  await page.getByRole('combobox',{name:'大屏分析范围'}).selectOption(zone.id)
  await page.getByRole('combobox',{name:'大屏分析范围'}).selectOption('basin')
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  await page.unroute('**/api/ecology/assess?**')
  await page.setViewportSize({width:390,height:844})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390),'Dashboard fits a narrow screen')
  await page.screenshot({path:join(output,'improvement-dashboard-mobile.png')})

  console.log('Scope, comparison export, rapid switches and narrow layout passed')
  await page.setViewportSize({width:1920,height:1080})
  await page.goto(new URL('?scene=methods&dataTab=algorithms&online=0',origin).href,{waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'真实 NDVI 回测',exact:true}).click()
  // Failed worker construction must restore the run button and allow a retry.
  // The terrain map can still be starting its own workers during this test.
  await page.evaluate(()=>{
    window.jinshaOriginalWorker=window.Worker
    window.Worker=class extends window.jinshaOriginalWorker {
      constructor(url,options){
        if(String(url).includes('learning.worker'))throw new Error('fixture worker unavailable')
        super(url,options)
      }
    }
  })
  try {
    await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'浏览器无法启动计算线程'}).waitFor()
    assert.ok(await page.getByRole('button',{name:'运行训练与回测',exact:true}).isEnabled())
  }finally{await page.evaluate(()=>{window.Worker=window.jinshaOriginalWorker;delete window.jinshaOriginalWorker})}
  await page.getByRole('combobox',{name:'回测算法'}).selectOption('lstm')
  // Keep a real worker pending until the click. On a fast CPU the whole
  // training run can otherwise finish while Playwright scrolls to Cancel.
  // Restore ordinary requests before testing all five models below.
  const workerScript='**/learning.worker-*.js'
  const gate=Promise.withResolvers()
  const hold=async route=>{
    await gate.promise
    await route.continue().catch(()=>{/* A terminated worker may already have closed its request. */})
  }
  await page.route(workerScript,hold)
  try{
    await Promise.all([
      page.waitForRequest(workerScript),
      page.getByRole('button',{name:'运行训练与回测',exact:true}).click(),
    ])
    await page.getByRole('button',{name:'取消本次计算',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'本次计算已取消'}).waitFor()
  }finally{
    gate.resolve()
    await page.unroute(workerScript,hold)
  }
  assert.equal(await page.getByRole('table',{name:'逐折模型验证'}).count(),0,'Cancelled run cannot display old results')
  const models=[]
  for(const model of ['forest','mlp','svr','boost','lstm']) {
    await page.getByRole('combobox',{name:'回测算法'}).selectOption(model)
    await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
    await page.getByRole('table',{name:'逐折模型验证'}).waitFor()
    const [exported]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出输入、参数和全部折 JSON',exact:true}).click()])
    const result=JSON.parse(await readFile(await exported.path(),'utf8'))
    assert.equal(result.model,model)
    assert.equal(result.predictions.length,result.testCount)
    assert.ok(result.run.id && result.inputs && result.parameters)
    assert.equal(result.trainCount,120);assert.equal(result.testCount,40)
    await page.getByRole('combobox',{name:'回测地图站点'}).waitFor()
    await page.waitForFunction(()=>new URL(location.href).searchParams.get('station')===document.querySelector('[aria-label="回测地图站点"]').value)
    models.push({model,mae:result.metrics.mae,baselineMae:result.baseline.mae,trainCount:result.trainCount,testCount:result.testCount})
  }
  const point=page.locator('.learning-plot circle[role=button]').first()
  await point.focus();await point.press('Enter')
  await page.locator('.research-model-context .map-surface[data-map-status="ready"]').waitFor()
  await page.getByRole('button',{name:'在左侧地图定位年度依据',exact:true}).waitFor()
  await page.screenshot({path:join(output,'improvement-backtest-1920.png')})
  await page.getByRole('combobox',{name:'回测地图站点'}).selectOption('shigu')
  const small=dashboard.stations.find(s=>dashboard.stations.filter(r=>r.zone===s.zone).length===2).zone
  await page.getByRole('combobox',{name:'算法研究范围'}).selectOption(small)
  // Eleven annual observations leave eight three-year input windows per station.
  await page.getByRole('status',{name:'回测运行前检查'}).filter({hasText:/8 个目标年份、16 条样本.*还差 0 年、24 条/}).waitFor()
  assert.ok(await page.getByRole('button',{name:'运行训练与回测',exact:true}).isDisabled(),'Do not silently expand a two-station scope')
  const otherZone=dashboard.stations.find(station=>station.zone!==dashboard.stations.find(row=>row.id==='shigu').zone && dashboard.stations.filter(row=>row.zone===station.zone).length>=6)?.zone
  assert.ok(otherZone,'A different multi-station zone is available for the selection regression')
  await page.getByRole('combobox',{name:'算法研究范围'}).selectOption(otherZone)
  assert.equal(await page.getByRole('table',{name:'逐折模型验证'}).count(),0,'Changing scope clears the previous result')
  await page.getByRole('combobox',{name:'回测算法'}).selectOption('forest')
  await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
  await page.getByRole('table',{name:'逐折模型验证'}).waitFor()
  await page.waitForFunction(()=>new URL(location.href).searchParams.get('station')===document.querySelector('[aria-label="回测地图站点"]').value)
  assert.notEqual(await page.getByRole('combobox',{name:'回测地图站点'}).inputValue(),'shigu','The map selection moves into the current test scope')
  await page.getByRole('combobox',{name:'回测地图年份'}).selectOption({index:0})
  await page.waitForFunction(()=>new URL(location.href).searchParams.get('station')===document.querySelector('[aria-label="回测地图站点"]').value)
  await page.getByRole('button',{name:'在左侧地图定位年度依据',exact:true}).click()
  assert.equal(new URL(page.url()).searchParams.get('scene'),'methods','Locating a prediction keeps the current workspace')
  assert.equal(Number(new URL(page.url()).searchParams.get('year')),Number(await page.getByRole('combobox',{name:'回测地图年份'}).inputValue()))

  await page.getByRole('button',{name:'生态过程耦合',exact:true}).click()
  await page.getByRole('combobox',{name:'耦合研究站点'}).selectOption('shigu')
  await page.getByRole('button',{name:'运行覆盖—产流—侵蚀—碳库耦合',exact:true}).click()
  await page.getByRole('table',{name:'覆盖耦合计算结果'}).waitFor()
  const [processDownload]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出输入、参数、公式版本与对照结果 JSON',exact:true}).click()])
  const coupled=JSON.parse(await readFile(await processDownload.path(),'utf8'))
  assert.equal(coupled.station.id,'shigu');assert.equal(coupled.parameters.rain,50)
  assert.equal(coupled.parameters.area,100);assert.equal(coupled.parameters.restoration,5)
  assert.ok(coupled.run.id && coupled.version && coupled.assumptions.includes('示例参数') && coupled.assumptions.includes('未经本流域校准'))
  assert.ok(coupled.delta.runoff<0 && coupled.delta.erosion<0 && coupled.delta.carbon>0)
  await page.screenshot({path:join(output,'improvement-process-coupling-1920.png')})
  await page.getByRole('spinbutton',{name:'单次降雨',exact:true}).fill('60')
  assert.equal(await page.getByRole('table',{name:'覆盖耦合计算结果'}).count(),0,'Editing an assumption clears the old process result')
  await page.getByRole('button',{name:'运行覆盖—产流—侵蚀—碳库耦合',exact:true}).click()
  await page.getByRole('table',{name:'覆盖耦合计算结果'}).waitFor()
  console.log('Five model workers, worker failure/retry, cancellation, scope-map synchronization and process coupling export passed')
  return {firstLayerMs,timings,models,coupling:{station:coupled.station,parameters:coupled.parameters,baseline:coupled.baseline,scenario:coupled.scenario,delta:coupled.delta},environment:'Headless Chrome software WebGL, external requests blocked, local HTTP. Timing is a single sample.'}
}
