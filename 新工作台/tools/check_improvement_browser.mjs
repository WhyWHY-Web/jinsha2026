import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkImprovements(page,origin,output) {
  await page.setViewportSize({width:1366,height:768})
  const started=Date.now()
  await page.goto(new URL('?scene=dashboard&board=map&online=0&year=2025',origin).href,{waitUntil:'domcontentloaded'})
  await page.locator('.map-surface[data-map-status="ready"]').waitFor()
  const firstLayerMs=Date.now()-started
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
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
  for(const model of ['forest','mlp']) {
    await page.getByRole('combobox',{name:'回测算法'}).selectOption(model)
    await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
    await page.getByRole('table',{name:'逐折模型验证'}).waitFor()
    const [exported]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出输入、参数和全部折 JSON',exact:true}).click()])
    const result=JSON.parse(await readFile(await exported.path(),'utf8'))
    assert.equal(result.model,model)
    assert.equal(result.predictions.length,result.testCount)
    assert.ok(result.run.id && result.inputs)
  }
  const point=page.locator('.learning-plot circle[role=button]').first()
  await point.focus();await point.press('Enter')
  await page.locator('.research-model-context .map-surface[data-map-status="ready"]').waitFor()
  await page.getByRole('button',{name:'在主地图查看年度依据',exact:true}).waitFor()
  await page.screenshot({path:join(output,'improvement-backtest-1920.png')})
  return {firstLayerMs,timings,environment:'Headless Chrome software WebGL, external requests blocked, local HTTP. Timing is a single sample.'}
}
