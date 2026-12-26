import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRecoveryStore } from '../server/recovery-store.ts'
import { extractVersion, reviewVersion } from '../server/ai-evidence.ts'
import { checkClaims, demoDraft, sentenceEvidence } from '../src/claim-review.ts'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')

const root = fileURLToPath(new URL('../', import.meta.url))
const distIndex = join(root, 'dist', 'index.html')
const pdftotextExe = 'D:\\git\\Git\\mingw64\\bin\\pdftotext.exe'
const pdfinfoExe = 'D:\\git\\Git\\mingw64\\bin\\pdfinfo.exe'
const defaultChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const patrolRun = '14bd85748b407ac0b91c13b462f01f43'

const scratch = await mkdtemp(join(tmpdir(), 'jinsha-r1-r6-'))
const output = process.env.JINSHA_BROWSER_OUTPUT ? resolve(process.env.JINSHA_BROWSER_OUTPUT) : join(scratch, 'evidence')
await mkdir(output, { recursive: true })

let child
let browser
let serverLog = ''

function isAiUrl(url) {
  const proxyEnv = (process.env.VITE_AI_PROXY_URL || '').trim()
  return (
    url.includes('__jinsha_ai') ||
    url.includes('jinsha-evidence.') ||
    url.includes('workers.dev') ||
    url.includes('ai.hicedu.cn') ||
    (proxyEnv && url.startsWith(proxyEnv))
  )
}

async function findFreeDesktopPort(start = 8735, end = 8761) {
  for (let port = start; port <= end; port++) {
    const ok = await new Promise((resolvePort) => {
      const probe = createServer()
      probe.once('error', () => resolvePort(false))
      probe.listen(port, '127.0.0.1', () => {
        probe.close(() => resolvePort(true))
      })
    })
    if (ok) return port
  }
  throw new Error(`No free port found in [${start}, ${end}]`)
}

async function startLocalServer() {
  if (!existsSync(distIndex)) {
    throw new Error(`Built dist/index.html missing at ${distIndex}. Run "npm run build" before verify_r1_r6.mjs.`)
  }
  const port = await findFreeDesktopPort()
  const origin = `http://127.0.0.1:${port}/`
  child = spawn(process.execPath, ['server/index.ts'], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      JINSHA_WORKBENCH_PORT: String(port),
      JINSHA_LIVE_UPDATES: 'off',
      JINSHA_AGENT_MODEL: 'off',
      JINSHA_WORKBENCH_STATE: join(scratch, 'workflow.sqlite'),
      JINSHA_WORKBENCH_RUNTIME: join(scratch, 'runtime'),
    },
  })
  child.stdout.on('data', (chunk) => {
    serverLog += chunk
  })
  child.stderr.on('data', (chunk) => {
    serverLog += chunk
  })
  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Server failed to start:\n' + serverLog)), 20000)
    const onData = () => {
      if (serverLog.includes(`:${port}`)) {
        clearTimeout(timer)
        resolveReady()
      }
    }
    child.stdout.on('data', onData)
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Server exited early (${code}):\n${serverLog}`))
    })
    onData()
  })
  return origin
}

async function installNetworkGuards(context, targetOrigin, aiHandler) {
  await context.route('https://**/*', async (route) => {
    const url = route.request().url()
    if (targetOrigin.startsWith('https://') && url.startsWith(targetOrigin)) {
      return route.continue()
    }
    return route.abort()
  })
  if (aiHandler) {
    await context.route((url) => isAiUrl(url.href), async (route) => {
      if (route.request().method() !== 'POST') return route.abort()
      return aiHandler(route)
    })
  }
}

async function scanFilesRecursive(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const out = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await scanFilesRecursive(full)))
    else out.push(full)
  }
  return out
}

function inspectPdf(pdfPath) {
  let pdftotextOut = ''
  if (existsSync(pdftotextExe)) {
    pdftotextOut = execFileSync(pdftotextExe, ['-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' })
  }
  let pages = null
  if (existsSync(pdfinfoExe)) {
    const infoOut = execFileSync(pdfinfoExe, [pdfPath], { encoding: 'utf8' })
    const m = infoOut.match(/^Pages:\s*(\d+)/m)
    if (m) pages = Number(m[1])
  }
  let pymupdfText = ''
  try {
    const raw = execFileSync(
      'python',
      [
        '-c',
        'import json,sys,pymupdf; d=pymupdf.open(sys.argv[1]); print(json.dumps({"pages":len(d),"text":"\\n".join(p.get_text("text") for p in d)},ensure_ascii=False)); d.close()',
        pdfPath,
      ],
      { encoding: 'utf8' },
    )
    const parsed = JSON.parse(raw)
    if (pages === null) pages = parsed.pages
    pymupdfText = parsed.text
  } catch {
    // Fallback if pymupdf is unavailable: rough PDF page object count
    if (pages === null) {
      const bytes = execFileSync('node', ['-e', `console.log((require('fs').readFileSync(process.argv[1],'latin1').match(/\\/Type\\s*\\/Page\\b(?!s)/g)||[]).length)`, pdfPath], { encoding: 'utf8' })
      pages = Number(bytes.trim()) || 0
    }
  }
  const text = (pdftotextOut + '\n' + pymupdfText).trim()
  return { pages, text, usedPdftotext: Boolean(pdftotextOut), usedPymupdf: Boolean(pymupdfText) }
}

function makeMockExtract(sentence) {
  const quote = sentence.split(/[，,。；;！？!?]/)[0]?.trim() || sentence.slice(0, 12)
  return {
    claims: [
      {
        quote,
        scope: 'declined_batch',
        cells: [],
        count: null,
        claim: 'complete_recovery',
        negated: false,
        period: null,
      },
    ],
  }
}

async function verifyR1Static() {
  const store = await createRecoveryStore(join(root, 'data'), false)
  const { info, cells } = store.run(patrolRun)
  const cx = {
    info,
    visible: cells.filter((c) => c.decline !== null),
    catalog: store.catalog,
    selection: `${info.runId}?status=drop`,
  }
  const rows = checkClaims(cx, demoDraft)
  const ev = sentenceEvidence(cx, rows)
  const summary = ev.find((e) => e.id === 'summary')?.text ?? ''
  const criteria = ev.find((e) => e.id === 'criteria')?.text ?? ''
  assert.ok(summary.length > 0, 'R1 static: summary evidence must exist')
  const countMatches = (haystack, needle) => haystack.split(needle).length - 1
  assert.equal(countMatches(summary, '5 格首次达线'), 1, `R1 static: duplicate "5 格首次达线" in summary: ${summary}`)
  assert.equal(countMatches(summary, '4 格缺测未定'), 1, `R1 static: duplicate "4 格缺测未定" in summary: ${summary}`)
  assert.equal(countMatches(summary, '随访缺测未定'), 0, `R1 static: duplicate "随访缺测未定" clause in summary: ${summary}`)
  assert.equal(countMatches(criteria, '缺测不能判为退化'), 1, `R1 static: duplicate "缺测不能判为退化" in criteria: ${criteria}`)
  return { summary, criteria }
}

async function verifyR1AndR2Browser(browserInstance, origin, report) {
  const context = await browserInstance.newContext({
    viewport: { width: 1366, height: 840 },
    serviceWorkers: 'block',
  })
  const errors = []
  let aiMode = 'ok'
  let aiRequests = []
  let inFlightGate = null
  let reviewAttemptInRun = 0

  await installNetworkGuards(context, origin, async (route) => {
    const input = route.request().postDataJSON()
    aiRequests.push({ task: input?.task, sentence: input?.sentence, at: Date.now() })
    if (input?.task === 'extract-claims') {
      return route.fulfill({
        status: 200,
        json: {
          model: input.model,
          promptVersion: extractVersion,
          result: makeMockExtract(input.sentence || ''),
          usage: { tokens: 42 },
        },
      })
    }
    if (aiMode === 'hold' && inFlightGate) {
      await inFlightGate.started()
      await inFlightGate.wait()
    }
    if (aiMode === 'fail502') {
      return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'upstream 502' }) })
    }
    if (aiMode === 'retryThenReject') {
      reviewAttemptInRun++
      if (reviewAttemptInRun === 1) {
        return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'transient 502' }) })
      }
      // Return HTTP 200 with an ungrounded rewrite that introduces fabricated numbers so frontend rejects/discards it
      return route.fulfill({
        status: 200,
        json: {
          model: input.model,
          promptVersion: reviewVersion,
          result: {
            rewrite: '石鼓南侧 99 格已经完全恢复。',
            reason: '构造超界改写用于验证前端防编造丢弃与技术明细记录',
          },
          usage: { tokens: 120 },
        },
      })
    }
    return route.fulfill({
      status: 200,
      json: {
        model: input.model,
        promptVersion: reviewVersion,
        result: {
          rewrite: '石鼓南侧 5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。',
          reason: '原句将首次达线夸大为完全恢复，并将缺测推断为退化及单一归因。',
        },
        usage: { tokens: 196 },
      },
    })
  })

  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message))

  try {
    // R2: 0 AI requests on initial mount
    await page.goto(new URL('?online=1&model=1', origin).href, { waitUntil: 'domcontentloaded' })
    await page.locator('.mt-landing').waitFor()
    await page.waitForTimeout(500)
    assert.equal(aiRequests.length, 0, `R2: expected 0 AI requests on initial landing mount, got ${aiRequests.length}`)

    // Open sample 1 -> opens ClaimReview, still 0 AI requests before clicking 逐句核查
    await page.getByRole('button', { name: /示例 1/ }).click()
    await page.locator('.claim-review').waitFor()
    await page.waitForTimeout(500)
    assert.equal(aiRequests.length, 0, `R2: expected 0 AI requests before clicking 逐句核查, got ${aiRequests.length}`)

    const smartCheckbox = page.getByRole('checkbox', { name: /智能核查/ })
    if ((await smartCheckbox.count()) > 0 && !(await smartCheckbox.isChecked())) {
      await smartCheckbox.check()
    }

    // R2 in-flight state ("已发送未返回") + R1 model rewrite display (<10s)
    aiMode = 'hold'
    let resolveStarted
    const startedPromise = new Promise((r) => {
      resolveStarted = r
    })
    let releaseHold
    const holdPromise = new Promise((r) => {
      releaseHold = r
    })
    inFlightGate = {
      started: () => resolveStarted(),
      wait: () => holdPromise,
    }

    await page.getByRole('button', { name: '逐句核查', exact: true }).click()
    await startedPromise
    await page.locator('.claim-head').getByText(/已发送未返回/).first().waitFor({ timeout: 5000 })
    releaseHold()

    const rewriteLocator = page.locator('.claim-ai-box p').filter({ hasText: /整句改写.*5 格首次达线.*4 格缺测未定/ }).first()
    await rewriteLocator.waitFor({ timeout: 10000 })

    // Verify zero duplicate clauses in UI / evidence preview
    const techSummary = page.locator('.claim-tech summary')
    await techSummary.click()
    const bodyText = await page.locator('.claim-review').innerText()
    assert.doesNotMatch(bodyText, /5 格首次达线[。.]\s*5 格首次达线/, 'R1: duplicated "5 格首次达线" visible in ClaimReview')
    assert.doesNotMatch(bodyText, /4 格缺测未定[。.]\s*4 格随访缺测未定/, 'R1: duplicated "4 格缺测未定" visible in ClaimReview')
    assert.doesNotMatch(bodyText, /缺测不能判为退化[。.]\s*缺测不能判为退化/, 'R1: duplicated "缺测不能判为退化" visible in ClaimReview')

    // R2: toggle telemetry + header request count & HTTP 200 must match intercepted requests
    const firstRunCount = aiRequests.length
    assert.ok(firstRunCount >= 1, 'R2: at least 1 AI request must have fired')
    const toggleText1 = await page.locator('.claim-smart-toggle').innerText()
    assert.match(toggleText1, new RegExp(`本次请求\\s*${firstRunCount}\\s*次`), `R2: toggle telemetry "${toggleText1}" must match ${firstRunCount} requests`)
    assert.match(toggleText1, /HTTP\s*200/, `R2: toggle telemetry "${toggleText1}" must include HTTP 200`)
    const headText1 = await page.locator('.claim-head').innerText()
    assert.match(headText1, /HTTP\s*200/, `R2: header "${headText1}" must report HTTP 200`)
    assert.doesNotMatch(headText1, /未发送/, 'R1/R2: header must never say 未发送 after requests occurred')

    // R2: 502 retry + HTTP 200 discarded rewrite must record exact request count, HTTP 502/200, "已收到...未采用", and discard reason in 技术明细
    aiRequests = []
    reviewAttemptInRun = 0
    aiMode = 'retryThenReject'
    const draftBox = page.locator('.claim-review textarea').first()
    await draftBox.fill('石鼓南侧五处已经完全恢复。')
    await page.getByRole('button', { name: '逐句核查', exact: true }).click()
    await page.locator('.claim-head').getByText(/未采用|保留规则/).first().waitFor({ timeout: 10000 })

    const secondRunCount = aiRequests.length
    assert.ok(secondRunCount >= 2, `R2: expected retry request count >= 2, got ${secondRunCount}`)
    const toggleText2 = await page.locator('.claim-smart-toggle').innerText()
    assert.match(toggleText2, new RegExp(`本次请求\\s*${secondRunCount}\\s*次`), `R2: toggle "${toggleText2}" must match ${secondRunCount} intercepted requests`)
    assert.match(toggleText2, /502|200/, `R2: toggle "${toggleText2}" must report HTTP 502/200 status`)
    const headText2 = await page.locator('.claim-head').innerText()
    assert.match(headText2, /已收到.*未采用|HTTP 200.*未采用/, `R2: expected "已收到...未采用" in header, got: ${headText2}`)
    assert.doesNotMatch(headText2, /未发送/, 'R2: header must not display 未发送')

    const techBox = page.locator('.claim-tech')
    if ((await techBox.getAttribute('open')) === null) await techBox.locator('summary').click()
    const techText2 = await techBox.innerText()
    assert.match(techText2, /99|证据外|数字|校验|丢弃|未采用|保留规则/, `R2: 技术明细 must record rejection/discard reason, got: ${techText2}`)

    // R1: Failure state must display "模型超时/解析失败，已保留规则" (never "未发送")
    aiRequests = []
    aiMode = 'fail502'
    await page.getByRole('button', { name: /示例 3/ }).click()
    await page.getByRole('button', { name: '逐句核查', exact: true }).click()
    await page.locator('.claim-head').getByText(/模型超时\/解析失败，已保留规则/).first().waitFor({ timeout: 10000 })
    const headText3 = await page.locator('.claim-head').innerText()
    assert.doesNotMatch(headText3, /未发送/, 'R1: failure header must never say 未发送')
    const failCount = aiRequests.length
    const toggleText3 = await page.locator('.claim-smart-toggle').innerText()
    assert.match(toggleText3, new RegExp(`本次请求\\s*${failCount}\\s*次`), `R2: failure toggle "${toggleText3}" must match ${failCount}`)
    assert.match(toggleText3, /502/, `R2: failure toggle "${toggleText3}" must include 502`)

    assert.deepEqual(errors, [], 'R1/R2 browser errors')
    report.checks.push('R1+R2: 0 requests on mount, in-flight state, <10s rewrite display, zero duplicate clauses, 502/200 exact request accounting, discard reason in 技术明细, and failure fallback copy verified.')
  } finally {
    await context.close()
  }
}

async function verifyR3Browser(browserInstance, origin, report) {
  // 1. Cold start with delayed & failed catalog API: .mt-landing input & 3 samples appear before catalog completes; inline alert has working 重试 button
  const context = await browserInstance.newContext({
    viewport: { width: 1280, height: 760 },
    serviceWorkers: 'block',
  })
  const errors = []
  await installNetworkGuards(context, origin)
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message))

  try {
    let catalogMode = 'hold'
    let releaseCatalog
    const catalogHeld = new Promise((r) => {
      releaseCatalog = r
    })
    await page.route('**/api/recovery/catalog*', async (route) => {
      if (catalogMode === 'hold') {
        await catalogHeld
      }
      if (catalogMode === 'fail') {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'simulated catalog 503' }) })
      }
      return route.continue()
    })

    const navStarted = Date.now()
    await page.goto(new URL('?online=0&model=0', origin).href, { waitUntil: 'domcontentloaded' })
    await page.locator('.mt-landing').waitFor({ timeout: 5000 })
    const input = page.locator('.mt-landing textarea[aria-label="待审原文"]')
    await input.waitFor({ state: 'visible', timeout: 5000 })
    const sampleCount = await page.locator('.mt-landing-samples button').count()
    assert.equal(sampleCount, 3, 'R3: expected 3 sample buttons on cold-start landing')
    const shellMs = Date.now() - navStarted

    // Fail catalog while .mt-landing is already rendered -> landing stays visible + inline alert with 重试 button
    catalogMode = 'fail'
    releaseCatalog()
    const alertBox = page.locator('[role="alert"]').filter({ has: page.getByRole('button', { name: '重试' }) }).first()
    await alertBox.waitFor({ timeout: 10000 })
    assert.equal(await input.isVisible(), true, 'R3: .mt-landing input must remain visible even when catalog fails')

    // Click 重试 after restoring catalog -> alert clears
    catalogMode = 'ok'
    await alertBox.getByRole('button', { name: '重试' }).click()
    await alertBox.waitFor({ state: 'detached', timeout: 10000 })

    // 2. Offline indicator check: simulated offline must show "离线可用" and never "页面暂时无法显示"
    await context.setOffline(true)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await page.getByText(/离线可用/).first().waitFor({ timeout: 5000 })
    const bodyText = await page.evaluate(() => document.body.innerText)
    assert.doesNotMatch(bodyText, /页面暂时无法显示/, 'R3: offline UI must never say 页面暂时无法显示')

    assert.deepEqual(errors, [], 'R3 browser errors')
    report.checks.push(`R3: static landing shell (.mt-landing + 3 samples) rendered in ${shellMs} ms before catalog resolved; failed catalog exposed working 重试 without blocking landing; offline state showed 离线可用.`)
  } finally {
    await context.close()
  }

  // Static check on ErrorBoundary src/main.tsx so it cannot regress to "页面暂时无法显示" without 重试
  const mainSrc = await readFile(join(root, 'src', 'main.tsx'), 'utf8')
  assert.doesNotMatch(mainSrc, /页面暂时无法显示/, 'R3: src/main.tsx must not display 页面暂时无法显示')
  assert.match(mainSrc, /重试/, 'R3: src/main.tsx WorkbenchBoundary must provide 重试 button')
}

async function verifyR4Browser(browserInstance, origin, report) {
  const context = await browserInstance.newContext({
    viewport: { width: 1366, height: 860 },
    acceptDownloads: true,
    serviceWorkers: 'block',
  })
  const errors = []
  await installNetworkGuards(context, origin)
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message))

  try {
    // 1. Export PDF from meeting in <= 3 clicks
    await page.goto(new URL('?online=0&model=0', origin).href, { waitUntil: 'domcontentloaded' })
    await page.locator('.mt-landing').waitFor()
    // Wait briefly until catalog & cells finish hydrating so 导出 PDF is enabled
    await page.locator('.mt-landing-samples button').first().click() // Click 1
    await page.locator('.claim-review').waitFor()
    await page.getByRole('button', { name: '逐句核查', exact: true }).click() // Click 2
    const pdfBtn = page.locator('.claim-result').getByRole('button', { name: /导出 PDF/ })
    await pdfBtn.waitFor({ state: 'visible', timeout: 15000 })
    await page.waitForFunction(() => {
      const btn = [...document.querySelectorAll('.claim-result button')].find((b) => /导出 PDF/.test(b.textContent || ''))
      return Boolean(btn && !btn.disabled)
    }, {}, { timeout: 15000 })
    const [download] = await Promise.all([page.waitForEvent('download'), pdfBtn.click()]) // Click 3
    const pdfPath = join(output, 'meeting-export-r4.pdf')
    await download.saveAs(pdfPath)
    const pdfMeta = await stat(pdfPath)
    assert.ok(pdfMeta.size > 1024, `R4: downloaded PDF too small (${pdfMeta.size} bytes)`)

    const parsed = inspectPdf(pdfPath)
    assert.ok(parsed.pages >= 1 && parsed.pages <= 5, `R4: PDF pages must be 1..5, got ${parsed.pages}`)
    assert.ok(parsed.text.includes('石鼓'), 'R4: PDF text layer must contain "石鼓"')
    assert.ok(parsed.text.includes('165'), 'R4: PDF text layer must contain "165"')

    // 2. Verify ?pane=repo routes render <RecoveryReport> instead of 森林会审 or charts
    for (const routeQuery of [
      '?pane=repo&online=0&model=0',
      '?board=study&mode=recovery&pane=repo&online=0&model=0',
      '?board=study&mode=recovery&pane=report&online=0&model=0',
    ]) {
      await page.goto(new URL(routeQuery, origin).href, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '偏干之后，哪些林地恢复得更慢？' }).waitFor({ timeout: 15000 })
      await page.getByRole('heading', { name: '判据与数据版本' }).waitFor({ timeout: 10000 })
      assert.equal(await page.locator('.mt-landing').count(), 0, `R4: ${routeQuery} must not fall back to 森林会审 landing`)
      assert.equal(await page.locator('.board-kpis').count(), 0, `R4: ${routeQuery} must not fall back to charts board`)
    }

    assert.deepEqual(errors, [], 'R4 browser errors')
    report.checks.push(`R4: PDF exported in 3 clicks (${parsed.pages} pages, ${(pdfMeta.size / 1024).toFixed(1)} KiB, pdftotext=${parsed.usedPdftotext}, pymupdf=${parsed.usedPymupdf}, contains 石鼓+165); all 3 ?pane=repo/report routes rendered RecoveryReport.`)
  } finally {
    await context.close()
  }
}

async function verifyR5AndR6Browser(browserInstance, origin, report) {
  const context = await browserInstance.newContext({
    viewport: { width: 1366, height: 860 },
    serviceWorkers: 'block',
  })
  const errors = []
  await installNetworkGuards(context, origin)
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message))

  try {
    // R5: ?scene=methods
    await page.goto(new URL('?scene=methods&online=0&model=0', origin).href, { waitUntil: 'domcontentloaded' })
    await page.getByText('大模型核查评测').waitFor({ timeout: 15000 })
    const methodsText = await page.evaluate(() => document.body.innerText)
    for (const token of ['字段级一致率', '50%', '73.3%', '0%']) {
      assert.ok(methodsText.includes(token), `R5: missing "${token}" on ?scene=methods`)
    }
    assert.match(methodsText, /15\s*\/\s*30/, 'R5: missing 15 / 30 on ?scene=methods')
    assert.match(methodsText, /6\s*\/\s*12/, 'R5: missing 6 / 12 on ?scene=methods')
    assert.match(methodsText, /4\.27\s*s/, 'R5: missing 4.27 s on ?scene=methods')
    const failureItems = await page.locator('.eval-failure-item').count()
    assert.ok(failureItems >= 2, `R5: expected >= 2 failure samples, got ${failureItems}`)
    assert.match(methodsText, /小模型|glm-4-flash/, 'R5: missing small-model limitation explanation')
    assert.match(methodsText, /下一步/, 'R5: missing next steps explanation')
    assert.doesNotMatch(methodsText, /评分|答辩|实录|应用证明/, 'R6: forbidden wording found on ?scene=methods')

    // R6: ?scene=results
    await page.goto(new URL('?scene=results&online=0&model=0', origin).href, { waitUntil: 'domcontentloaded' })
    const trialCard = page.locator('.trial-records-card')
    await trialCard.waitFor({ timeout: 15000 })
    const trialText = await trialCard.innerText()
    assert.match(trialText, /3\s*\/\s*3/, `R6: expected 3 / 3 filled slots in TrialRecordsPanel, got: ${trialText.slice(0, 200)}`)
    assert.doesNotMatch(trialText, /空表结构|—（待填）|待实测填写/, 'R6: contradictory empty-slot copy still present')
    const rows = trialCard.locator('tbody tr')
    assert.equal(await rows.count(), 3, 'R6: expected 3 trial rows')
    for (let i = 0; i < 3; i++) {
      const rowText = await rows.nth(i).innerText()
      assert.match(rowText, /2026-12-26/, `R6: row ${i + 1} missing trial date`)
      assert.match(rowText, /分/, `R6: row ${i + 1} missing completion time`)
      assert.match(rowText, /愿意|有条件愿意|不愿意/, `R6: row ${i + 1} missing willingness`)
      assert.ok(rowText.includes('“') || rowText.includes('"'), `R6: row ${i + 1} missing quote`)
    }
    assert.match(trialText, /BUG-|已修.*Bug|真实.*修复|缺陷修复/, 'R6: expected >= 1 real bugfix record visible')

    const resultsBody = await page.evaluate(() => document.body.innerText)
    assert.doesNotMatch(resultsBody, /评分|答辩|实录|应用证明/, 'R6: forbidden wording found on ?scene=results')

    // Check rendered forbidden wording on landing & report pages too
    for (const q of ['', '?pane=repo&online=0&model=0', '?board=study&mode=recovery&pane=meeting&online=0&model=0']) {
      await page.goto(new URL(q, origin).href, { waitUntil: 'domcontentloaded' })
      await page.locator('.workbench').waitFor()
      const txt = await page.evaluate(() => document.body.innerText)
      assert.doesNotMatch(txt, /评分|答辩|实录|应用证明/, `R6: forbidden wording found on route "${q}"`)
    }

    assert.deepEqual(errors, [], 'R5/R6 browser errors')
    report.checks.push('R5+R6: 50% 字段级一致率 + 2 failure samples + boundary + limits/next-steps verified; 3/3 trial records + bugfix record verified; zero forbidden terms.')
  } finally {
    await context.close()
  }

  // Static workspace scan: zero occurrences of "应用证明" in src/ and public/
  for (const sub of ['src', 'public']) {
    const files = await scanFilesRecursive(join(root, sub))
    for (const file of files) {
      if (/\.(png|webp|svg|woff2|gz|ico|tif)$/i.test(file)) continue
      const content = await readFile(file, 'utf8')
      assert.equal(content.includes('应用证明'), false, `R6 static: forbidden term "应用证明" found in ${file}`)
    }
  }
}

const report = {
  passed: false,
  origin: process.env.JINSHA_R1_R6_ORIGIN || '',
  checks: [],
}

try {
  await verifyR1Static()
  report.checks.push('R1 static: sentenceEvidence() summary and criteria have zero duplicate clauses.')

  const origin = report.origin || (await startLocalServer())
  report.origin = origin

  const chromePath = process.env.JINSHA_CHROME || (existsSync(defaultChrome) ? defaultChrome : undefined)
  browser = await chromium.launch({
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : {}),
    args: ['--no-proxy-server', '--use-angle=swiftshader', '--disable-accelerated-2d-canvas', '--enable-webgl', '--ignore-gpu-blocklist'],
  })

  await verifyR1AndR2Browser(browser, origin, report)
  await verifyR3Browser(browser, origin, report)
  await verifyR4Browser(browser, origin, report)
  await verifyR5AndR6Browser(browser, origin, report)

  report.passed = true
  await writeFile(join(output, 'verify-r1-r6-report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser?.close()
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }
  await rm(scratch, { recursive: true, force: true })
}
