import assert from 'node:assert/strict'
import {join} from 'node:path'
import {terrainZoomLevel} from '../src/basin-model.ts'

export async function checkRemoteContext(page,origin,output) {
  await page.setViewportSize({width:1920,height:1080})
  await page.goto(new URL('?scene=methods&dataTab=remote&online=0&year=2025',origin).href,{waitUntil:'domcontentloaded'})
  const surface=page.locator('.research-model-context .map-surface')
  await surface.locator('.terrain .maplibregl-canvas').waitFor()
  await page.locator('.research-model-context .map-surface[data-map-status="ready"]').waitFor()
  const canvas=await surface.locator('.maplibregl-canvas').elementHandle()
  const catalog=await (await fetch(new URL('/api/remote-sensing',origin))).json()
  const samples=[...new Map(catalog.areas.filter(area=>area.result?.quality==='valid').map(area=>[area.result.artifactId,area])).values()].slice(0,3)
  assert.equal(samples.length,3,'Three real released Sentinel-2 AOIs are available')
  const timings=[]
  const select=async sample=>{
    await page.locator('.remote-area-tabs button[data-area-id="'+sample.id+'"]').click()
    await page.getByRole('button',{name:'叠加到左侧三维地图',exact:true}).click()
  }
  const sameCanvas=async()=>assert.equal(await canvas.evaluate(node=>node===document.querySelector('.research-model-context .maplibregl-canvas')),true,'Switching AOIs and map modes keeps the same map canvas')
  for(const [index,sample] of samples.entries()) {
    const began=Date.now()
    await select(sample)
    await page.locator('.research-model-context .map-surface[data-raster-status="ready"]').waitFor()
    timings.push({name:sample.name,artifactId:sample.result.artifactId,displayMs:Date.now()-began})
    console.log('Inline AOI rendered',sample.name,timings.at(-1).displayMs+' ms')
    assert.equal(new URL(page.url()).searchParams.get('scene'),'methods','The result stays beside the data tools')
    assert.equal(new URL(page.url()).searchParams.get('dataTab'),'remote')
    assert.ok((await surface.getAttribute('data-raster-url')).endsWith(sample.result.artifactId+'/preview.png'))
    await sameCanvas()
    const opacity=page.getByRole('slider',{name:'左侧遥感成果透明度',exact:true})
    if(index===0)await opacity.fill('0.4')
    assert.equal(await opacity.inputValue(),'0.4','Opacity survives AOI changes')
    for(const name of ['二维地图','三维地图','流域三维模型']) {
      await page.getByRole('button',{name,exact:true}).click()
      await page.locator('.research-model-context .map-surface[data-raster-status="ready"]').waitFor()
      assert.equal(await opacity.inputValue(),'0.4')
      await sameCanvas()
    }
    await page.locator('.research-model-context .map-surface[data-render-status="ready"]').waitFor()
    await page.screenshot({path:join(output,'remote-context-'+index+'.png')})
  }
  const visible=page.getByRole('checkbox',{name:'显示成果',exact:true})
  await visible.uncheck();assert.equal(await visible.isChecked(),false)
  await visible.check();assert.equal(await visible.isChecked(),true)
  await page.getByRole('button',{name:'定位成果范围',exact:true}).click()
  await sameCanvas()

  const retrySample=samples[0],pattern='**/api/remote-sensing/artifacts/'+retrySample.result.artifactId+'/preview.png'
  let attempts=0,offline=true
  const failOnce=async route=>{
    attempts++
    if(offline)await route.fulfill({status:503,contentType:'text/plain',body:'regression: temporary image failure'})
    else await route.continue()
  }
  await page.route(pattern,failOnce)
  const retryUrl=new URL(page.url());retryUrl.searchParams.set('remote',retrySample.result.artifactId)
  await page.goto(retryUrl.href,{waitUntil:'domcontentloaded'})
  const retry=page.getByRole('button',{name:'重试遥感图层',exact:true})
  await retry.waitFor()
  const retryCanvas=await page.locator('.research-model-context .maplibregl-canvas').elementHandle()
  offline=false
  await retry.click()
  await page.locator('.research-model-context .map-surface[data-raster-status="ready"]').waitFor()
  assert.ok(attempts>=2,'Retry re-requests the same selected image')
  assert.equal(new URL(page.url()).searchParams.get('scene'),'methods')
  assert.equal(await page.getByRole('slider',{name:'左侧遥感成果透明度',exact:true}).inputValue(),'0.4')
  assert.equal(await retryCanvas.evaluate(node=>node===document.querySelector('.research-model-context .maplibregl-canvas')),true,'Retry keeps the existing map canvas')
  await page.unroute(pattern,failOnce)
  await page.screenshot({path:join(output,'remote-context-recovered.png')})

  const zooms=Array.from({length:601},(_,index)=>6+index/100)
  const zoomState={cameraSamples:zooms.length,previousDistinctValues:new Set(zooms).size,currentDistinctValues:new Set(zooms.map(terrainZoomLevel)).size}
  assert.equal(zoomState.currentDistinctValues,4)
  console.log('Inline remote AOIs, persistent canvas, all map modes, opacity and same-image retry passed.',JSON.stringify({timings,zoomState}))
  return {timings,zoomState,environment:'Headless Chrome software WebGL, external requests blocked; single local HTTP samples. Zoom states are a deterministic code check, not GPU FPS.'}
}
