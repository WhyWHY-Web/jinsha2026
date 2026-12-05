import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assessmentDigest } from '../server/assessment-integrity.ts'

export async function checkResearchQuality(page,origin,output) {
  await page.goto(new URL('?scene=methods&dataTab=methods&online=0',origin).href,{waitUntil:'domcontentloaded'})
  await page.getByRole('region',{name:'程序版本与资料时效'}).waitFor()
  const panel=page.getByRole('region',{name:'外部参照验证'})
  const year=panel.getByLabel('参照比较年度',{exact:true})
  await year.selectOption('2025')
  const held=Promise.withResolvers(),release=Promise.withResolvers()
  const query='**/api/ecology/assess?scope=basin&scenario=baseline&year=2025'
  await page.route(query,async route=>{held.resolve();await release.promise;await route.continue()})
  await panel.getByRole('button',{name:'读取年度基准用于验证',exact:true}).click();await held.promise
  assert.equal(await year.isDisabled(),true,'An in-flight baseline must lock the year and reference inputs')
  release.resolve();await panel.getByText('已固定 2025 年基准',{exact:false}).waitFor();await page.unroute(query)
  const csv='station_id,year,metric,value,unit,support,method,source\nshigu,2025,ndvi,0.4,1,annual_station,NDVI,browser-reference-fixture'
  const upload=panel.getByLabel('读取参照 CSV',{exact:true}),confirmed=panel.getByRole('checkbox')
  await upload.setInputFiles({name:'reference.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
  await confirmed.check();await panel.getByRole('button',{name:'运行参照比较',exact:true}).click()
  await panel.getByText('本批匹配完整',{exact:false}).waitFor()
  const download=page.waitForEvent('download');await panel.getByRole('button',{name:'导出参照验证 JSON',exact:true}).click()
  const comparison=JSON.parse(await readFile(await(await download).path(),'utf8'))
  assert.equal(comparison.complete,true);assert.equal(comparison.rows[0].reference,.4)
  assert.equal(await assessmentDigest(comparison.reference),comparison.referenceHash)
  assert.match(comparison.note,/不自动证明来源独立性/)
  await page.screenshot({path:join(output,'reference-validation.png')})
  await upload.setInputFiles({name:'oversize.csv',mimeType:'text/csv',buffer:Buffer.alloc(64001,97)})
  await panel.getByRole('alert').filter({hasText:'64 KB'}).waitFor()
  assert.equal(await confirmed.isChecked(),false)
  assert.equal(await panel.getByRole('button',{name:'导出参照验证 JSON',exact:true}).count(),0,'A rejected replacement must remove the old result')

  await page.getByRole('button',{name:'打开气候核查台账',exact:true}).click()
  const audit=page.getByRole('region',{name:'气候档案逐项对账'})
  await audit.getByRole('button',{name:'导出气候对账 CSV（520 对）',exact:true}).waitFor()
  const before=await(await page.request.get(new URL('/api/ecology/assess?scope=basin&year=2025',origin).href)).json()
  await audit.getByLabel('筛选气候对账站名或年份',{exact:true}).fill('金江街 2012')
  await audit.locator('tbody details summary').first().click()
  await audit.getByRole('button',{name:'核查此对记录',exact:true}).click()
  const review=audit.getByRole('region',{name:'当前气候记录核查'})
  for(const [status,reason] of [['explained','临时服务流程回归，测试材料不代表真实订正确认。'],['rejected','临时服务二次核查回归，保留原材料与完整历史。']]) {
    await review.getByRole('combobox').selectOption(status)
    await review.getByLabel('核查署名',{exact:true}).fill('浏览器回归')
    await review.getByLabel('真实来源（文件、链接或记录号）',{exact:true}).fill('browser-test-fixture-only')
    await review.getByLabel('核查说明',{exact:true}).fill(reason)
    await review.getByRole('button',{name:'保存核查标注并留痕',exact:true}).click()
    await review.getByText(status==='explained'?'#1 · 已解释':'#2 · 退回核查',{exact:false}).waitFor()
  }
  const journalDownload=page.waitForEvent('download');await audit.getByRole('button',{name:'导出核查记录 JSON',exact:true}).click()
  const journal=JSON.parse(await readFile(await(await journalDownload).path(),'utf8'))
  assert.deepEqual(journal.journal.entries.map(entry=>entry.status),['explained','rejected'])
  assert.equal(journal.journal.entries[1].previousId,1)
  const after=await(await page.request.get(new URL('/api/ecology/assess?scope=basin&year=2025',origin).href)).json()
  assert.equal(after.run.sha256,before.run.sha256,'Review annotations must not change scientific inputs or saved hashes')
  await review.scrollIntoViewIfNeeded();await page.screenshot({path:join(output,'climate-review-history.png')})
  const form=review.locator('.climate-review-form')
  const statusBox=await review.getByRole('combobox').boundingBox(),nameBox=await review.getByLabel('核查署名',{exact:true}).boundingBox()
  const sourceBox=await review.getByLabel('真实来源（文件、链接或记录号）',{exact:true}).boundingBox(),reasonBox=await review.getByLabel('核查说明',{exact:true}).boundingBox()
  assert.ok(Math.abs(statusBox.y-nameBox.y)<3,'Status and reviewer should align in two columns on the desktop')
  assert.ok(sourceBox.width>statusBox.width*1.8 && Math.abs(sourceBox.width-reasonBox.width)<3,'Source and explanation must each use a full row')
  assert.ok(reasonBox.height>=110)
  await form.screenshot({path:join(output,'climate-review-form-desktop.png')})
  await page.setViewportSize({width:390,height:844})
  const narrowStatus=await review.getByRole('combobox').boundingBox(),narrowName=await review.getByLabel('核查署名',{exact:true}).boundingBox()
  assert.ok(narrowName.y>narrowStatus.y && Math.abs(narrowName.x-narrowStatus.x)<3,'Narrow screens must stack form fields in one column')
  assert.ok(await form.evaluate(node=>node.scrollWidth<=node.clientWidth),'The form must not overflow horizontally')
  await form.screenshot({path:join(output,'climate-review-form-mobile.png')})
  await page.setViewportSize({width:1424,height:900})

  await page.goto(new URL('?scene=ecology&scope=basin&year=2025&online=0',origin).href,{waitUntil:'domcontentloaded'})
  const resultsButton=page.getByRole('button',{name:'结果与证据',exact:true})
  if(await resultsButton.getAttribute('aria-expanded')!=='true')await resultsButton.click()
  const coverage=page.locator('details[aria-label="覆盖与科学验证"]')
  await coverage.locator('summary').click()
  assert.equal(await coverage.locator('tbody tr').count(),20)
  const coverageDownload=page.waitForEvent('download');await coverage.getByRole('button',{name:'导出站点覆盖清单',exact:true}).click()
  const coverageCsv=await readFile(await(await coverageDownload).path(),'utf8')
  assert.equal(coverageCsv.split('\r\n').length,28)
  assert.match(coverageCsv,/未布设项目站/)
  await coverage.scrollIntoViewIfNeeded();await page.screenshot({path:join(output,'basin-coverage-gaps.png')})

  await page.goto(new URL('?scene=methods&dataTab=algorithms&online=0',origin).href,{waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'真实 NDVI 回测',exact:true}).click()
  for(const design of ['rolling','subbasin']) {
    await page.getByRole('combobox',{name:'回测验证方式',exact:true}).selectOption(design)
    await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
    const folds=page.getByRole('table',{name:'逐折模型验证',exact:true});await folds.waitFor()
    assert.equal(await folds.locator('tbody tr').count(),design==='subbasin'?7:5)
    const event=page.waitForEvent('download');await page.getByRole('button',{name:'导出输入、参数和全部折 JSON',exact:true}).click()
    const experiment=JSON.parse(await readFile(await(await event).path(),'utf8'))
    assert.equal(experiment.validation,design)
    for(const fold of experiment.folds) {
      assert.ok(Math.max(...fold.trainYears)<Math.min(...fold.testYears))
      if(design==='subbasin')assert.ok(fold.testStations.every(id=>!fold.trainStations.includes(id)))
    }
    await folds.scrollIntoViewIfNeeded();await page.screenshot({path:join(output,'learning-'+design+'.png')})
  }
}
