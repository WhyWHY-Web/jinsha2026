import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile)
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRecoveryStore } from '../server/recovery-store.ts'
import { recoveryRoute } from '../server/recovery-routes.ts'
import { qaNames, selectCells, summarize } from '../server/recovery-common.ts'
import { briefStatusNames as statusNames, outcomeText, periodCounts } from '../server/brief-facts.ts'

const rootDir = fileURLToPath(new URL('../', import.meta.url))
const chromePath =
  process.env.JINSHA_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const pdftotextPath = 'D:/git/Git/mingw64/bin/pdftotext.exe'
const patrolRun = '14bd85748b407ac0b91c13b462f01f43'

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function buildMeetingHtml({ info, cells: rows }, printCss) {
  const cells = selectCells(rows, { status: 'drop' }).sort((a, b) => a.id.localeCompare(b.id))
  const full = summarize(rows)
  const batch = summarize(cells)
  const afterFrames = info.frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.phase === 'after' && f.step !== null)
  const eventFrames = info.frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.phase === 'event')

  const claimRows = [
    {
      original: '石鼓南侧的九处受灾林地中',
      verdict: '范围不明',
      basis: '遥感林格未对应经营小班，缺少地块边界和受灾认定；关联读数：14bd8574/R16C10 等 9 项',
      rewrite: '石鼓南侧 2021-11 至 2022-01 偏干事件中，165 个可判林格里有 9 格持续降绿。',
    },
    {
      original: '五处已经完全恢复',
      verdict: '矛盾',
      basis: '连续两期达线仅支持首次回到回升线，且 R16C11、R17C12 随后再次低于回升线，不能说明植被已完全恢复。',
      rewrite: '持续降绿批中 5 格首次达到预设绿度回升线，其中 2 格首达后再次回落。',
    },
    {
      original: '四处仍在退化',
      verdict: '证据不足',
      basis: '随访影像缺失或未达线不能认定为持续恶化，R16C10、R17C10、R18C10、R18C11 第 4–6 期有效子格不足。',
      rewrite: '另有 4 格因随访期云雪质量掩膜缺测，目前暂无法判定是否回升。',
    },
    {
      original: '说明本次干旱造成了持续性林损。',
      verdict: '证据不足',
      basis: '历史观测仅显示同期变化，当前试验未提供独立因果对照、归因检验和现场灾损认定。',
      rewrite: '建议补查同期高分辨率影像，并核对首次回升后的逐期波动记录。',
    },
  ]

  const curveRowsHtml = afterFrames
    .map(({ f, idx }) => {
      const counts = periodCounts(cells, info.frames, idx)
      const possible = cells.filter((c) => c.possible !== null && c.possible <= f.step).length
      return `<tr><td>第 ${f.step} 期</td><td>${escapeHtml(f.start + ' 至 ' + f.end)}</td><td>${counts.new} / ${counts.cumulative} 格</td><td>${possible} 格</td><td>${counts.valid} / ${counts.total}</td></tr>`
    })
    .join('')

  const cellRowsHtml = cells
    .map((c) => {
      const label = c.confirm === null ? statusNames[c.status] : `第 ${c.confirm} 期首达`
      const ev = eventFrames.map(({ f, idx }) => `${f.start.slice(5)}:${c.delta[idx] ?? '缺'}`).join('；')
      const fu = afterFrames
        .map(({ f, idx }) => `P${f.step}:${c.delta[idx] === null ? `缺(${c.validity[idx]}/4)` : c.delta[idx]}`)
        .join(' · ')
      const note =
        c.confirm !== null
          ? `第 ${c.confirm - 1}、${c.confirm} 期连续达线；请核对后续窗口波动。`
          : `随访 ${c.followed} 期、缺测 ${c.missing} 期，须按合成时间窗逐格补查。`
      return `<tr><td>${escapeHtml(c.id)}（雨格 ${c.rainId}）</td><td>${escapeHtml(label)}</td><td>${escapeHtml(ev)}</td><td>${escapeHtml(fu)}</td><td>${escapeHtml(note)}</td></tr>`
    })
    .join('')

  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<title>${escapeHtml(info.name)}森林绿度复核简报</title>
<style>
@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:400;font-display:block;src:url("/fonts/NotoSansSC-Regular.woff2") format("woff2");}
@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:700;font-display:block;src:url("/fonts/NotoSansSC-Bold.woff2") format("woff2");}
${printCss}
</style>
</head>
<body>
<article class="print-brief-root" data-preview="true">
  <header class="pb-header">
    <div>
      <p class="pb-kicker">金沙江流域森林生态智能评估 · 历史事件会审</p>
      <h1 class="pb-title">${escapeHtml(info.name)}森林绿度复核简报</h1>
      <p class="pb-subtitle">偏干时段 ${escapeHtml(info.event.start)} 至 ${escapeHtml(info.event.end)} · ${escapeHtml(info.spec.index)} · ${escapeHtml(qaNames[info.spec.qa])} · MOD13Q1 16 天</p>
    </div>
    <span class="pb-status-pill" data-tone="warn">待审稿 V1</span>
  </header>
  <section class="pb-block">
    <h2 class="pb-block-title">一、会审结论</h2>
    <div class="pb-kpis">
      <div class="pb-kpi"><span>全事件纳入</span><strong>${full.included} 格</strong></div>
      <div class="pb-kpi"><span>事件可判</span><strong>${full.judged} 格</strong></div>
      <div class="pb-kpi"><span>持续降绿</span><strong>${batch.included} 格</strong></div>
      <div class="pb-kpi" data-tone="accent"><span>首次达线</span><strong>${batch.confirmed} 格</strong></div>
      <div class="pb-kpi" data-tone="warn"><span>缺测未定</span><strong>${batch.statuses.unknown} 格</strong></div>
    </div>
    <div class="pb-summary-box">
      <p>批内格局：${escapeHtml(outcomeText(cells))}。</p>
      <p>拟用会审结论：石鼓南侧 2021-11 至 2022-01 偏干事件全事件纳入 ${full.included} 格，可判 ${full.judged} 格，持续降绿 ${batch.included} 格，其中 ${batch.confirmed} 格首次达线（含后续回落），${batch.statuses.unknown} 格随访缺测未定，不得推断持续退化或因果归因。</p>
    </div>
    <div class="pb-sign-grid">
      <div class="pb-sign-item"><span>负责人：</span><b>待填</b></div>
      <div class="pb-sign-item"><span>接收人：</span><b>待填</b></div>
      <div class="pb-sign-item"><span>签发日期：</span><b>待人工复核</b></div>
      <div class="pb-sign-item"><span>核查方式：</span><b>确定性规则核查与人工记录</b></div>
      <div class="pb-sign-item"><span>运行编号：</span><b>${escapeHtml(info.runId.slice(0, 16))}…</b></div>
      <div class="pb-sign-item"><span>复核范围：</span><b>整批 ${batch.included} 格（含 ${batch.rain} 个雨格）</b></div>
    </div>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">二、逐句核查表</h2>
    <p class="pb-note">按句切分核查原文表述与锁定林格证据的匹配度；规则核查不含模型标注。</p>
    <table class="pb-table">
      <thead><tr><th>原文</th><th>判定</th><th>依据</th><th>改写</th></tr></thead>
      <tbody>${claimRows.map((r) => `<tr><td>${escapeHtml(r.original)}</td><td><span class="pb-verdict" data-verdict="${r.verdict}">${r.verdict}</span></td><td>${escapeHtml(r.basis)}</td><td>${escapeHtml(r.rewrite)}</td></tr>`).join('')}</tbody>
    </table>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">三、依据清单</h2>
    <p class="pb-note">上半表汇总第 1–8 期随访累计首次达线与缺测上限；下半表逐格列出持续降绿批各林格同季偏差与随访缺失记录。</p>
    <table class="pb-table">
      <thead><tr><th>随访期次</th><th>合成时间窗</th><th>新增 / 累计首达</th><th>缺测全部达标上限</th><th>有效 / 批内格数</th></tr></thead>
      <tbody>${curveRowsHtml}</tbody>
    </table>
    <table class="pb-table">
      <thead><tr><th>林格（雨格）</th><th>随访结局</th><th>事件期同季偏差</th><th>随访第 1–8 期偏差（及有效子格）</th><th>逐期依据与台账记录</th></tr></thead>
      <tbody>${cellRowsHtml}</tbody>
    </table>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">四、数据与边界</h2>
    <ul class="pb-meta-list">
      <li>降绿与回升判据：${escapeHtml(info.spec.index)} 同季偏差连续两期 ≤ −${info.spec.drop} 计为持续降绿，随访连续两期 ≥ −${info.spec.tolerance} 计为首次达线；缺测打断连续计数。</li>
      <li>生态解释边界：首次达线仅反映遥感绿度回到参照线附近，不等于森林生态完全恢复；随访缺测保留“未定”，不得据此推断持续退化或因果归因。</li>
      <li>空间代表性限制：本批涉及 ${batch.rain} 个 CHIRPS 雨格与 ${batch.soils} 个 SoilGrids 土点，相邻林格存在空间自相关，林格尺度不能直接对应经营小班。</li>
      <li>质控与档案口径：逐格原始观测.json 完整保留各期质量排除原因、有效子格及 2016—2020 年同季基线参照。</li>
    </ul>
    <dl class="pb-kv-grid">
      <dt>研究窗口与档案</dt><dd>${info.window.from}–${info.window.to} 历史快照 · MODIS MOD13Q1 / MCD12Q1 / CHIRPS v2</dd>
      <dt>完整运行编号</dt><dd>${escapeHtml(info.runId)}</dd>
      <dt>数据版本 SHA-256</dt><dd>${escapeHtml(info.spec.version)}</dd>
      <dt>算法版本 SHA-256</dt><dd>${escapeHtml(info.algorithm)}</dd>
    </dl>
    <footer class="pb-footer-sign">
      <span>金沙江流域森林生态智能评估 · 电子记录不替代本人正式签字</span>
      <span>复核留档：请同步保存同版 meeting.json 与逐格原始观测.json</span>
    </footer>
  </section>
</article>
</body>
</html>`
}

function buildAssessHtml(printCss) {
  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<title>生态评估简报 · 金沙江全站</title>
<style>
@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:400;font-display:block;src:url("/fonts/NotoSansSC-Regular.woff2") format("woff2");}
@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:700;font-display:block;src:url("/fonts/NotoSansSC-Bold.woff2") format("woff2");}
${printCss}
</style>
</head>
<body>
<article class="print-brief-root" data-preview="true">
  <header class="pb-header">
    <div>
      <p class="pb-kicker">金沙江流域森林生态智能评估 · 视图简报</p>
      <h1 class="pb-title">生态评估 · 金沙江全站（含石鼓站）</h1>
      <p class="pb-subtitle">2025 年 · EEI 生态筛查指数 · 基准情景</p>
    </div>
    <span class="pb-status-pill" data-tone="ok">文字层打印归档</span>
  </header>
  <section class="pb-block">
    <h2 class="pb-block-title">一、评估结论</h2>
    <div class="pb-kpis">
      <div class="pb-kpi"><span>有效站点</span><strong>20 / 20</strong></div>
      <div class="pb-kpi"><span>有站子流域</span><strong>7 / 27</strong></div>
      <div class="pb-kpi" data-tone="accent"><span>分析时段</span><strong>2025 年</strong></div>
      <div class="pb-kpi"><span>对照范围</span><strong>2015—2025</strong></div>
      <div class="pb-kpi"><span>代表样本</span><strong>165 可判格</strong></div>
    </div>
    <div class="pb-summary-box"><p>统计口径为 20 个研究站等权均值，覆盖 7/27 个水文子流域，石鼓站及石鼓南侧林格试验（165/173 可判）独立列示。</p></div>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">二、逐项核查表</h2>
    <table class="pb-table">
      <thead><tr><th>项目</th><th>判定</th><th>依据与单位</th><th>核查说明</th></tr></thead>
      <tbody><tr><td>有效站点与子流域</td><td><span class="pb-verdict" data-verdict="支持">支持</span></td><td>20/20 站 · 7/27 子流域</td><td>站点等权均值不代表全流域面积统计</td></tr></tbody>
    </table>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">三、依据清单</h2>
    <table class="pb-table">
      <thead><tr><th>站点</th><th>分区</th><th>说明</th></tr></thead>
      <tbody><tr><td>石鼓（shigu）</td><td>金沙江上游</td><td>2021-11→2022-01 偏干事件 173 纳入 / 165 可判 / 9 持续降绿</td></tr></tbody>
    </table>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">四、数据与边界</h2>
    <ul class="pb-meta-list"><li>EEI 保留 jinsha-legacy-ecology-v1 公式，无固定 100 分上限，尚未经独立地面校准。</li></ul>
    <dl class="pb-kv-grid"><dt>数据来源</dt><dd>2015–2025 研究档案 · 站点等权口径</dd></dl>
    <footer class="pb-footer-sign"><span>金沙江流域森林生态智能评估</span><span>文字层校验样本</span></footer>
  </section>
</article>
</body>
</html>`
}

function inspectPdfWithPython(pdfPath, { expectShiguAnd165 = true, expectR16C11 = false, minPages = 1, maxPages = 5, maxBytes = 500 * 1024 } = {}) {
  const py = `
import json, os, sys
import pymupdf

pdf_path = sys.argv[1]
size = os.path.getsize(pdf_path)
doc = pymupdf.open(pdf_path)
pages = len(doc)
fonts = []
text_parts = []
for page in doc:
    for f in page.get_fonts(full=True):
        # tuple: (xref, ext, type, basefont, name, encoding, referenced)
        fonts.append({"xref": f[0], "ext": f[1], "type": f[2], "basefont": f[3], "name": f[4], "encoding": f[5]})
    text_parts.append(page.get_text("text"))
doc.close()
print(json.dumps({
    "size": size,
    "pages": pages,
    "fonts": fonts,
    "text": "\\n".join(text_parts),
}, ensure_ascii=False))
`
  const raw = execFileSync('python', ['-c', py, pdfPath], { encoding: 'utf8' })
  const info = JSON.parse(raw)
  const hasNotoType0 = info.fonts.some(
    (f) => /NotoSansSC/i.test(f.basefont || '') && f.type === 'Type0',
  )
  const hasType3 = info.fonts.some((f) => f.type === 'Type3')
  if (!hasNotoType0 || hasType3) {
    console.error(`[verify_pdf] Debug ${pdfPath} text preview:`, info.text.slice(0, 600))
  }
  assert.ok(hasNotoType0, `Expected Type0 NotoSansSC font in ${pdfPath}, got: ${JSON.stringify(info.fonts)}`)
  assert.equal(hasType3, false, `Unexpected Type3 fallback font in ${pdfPath}: ${JSON.stringify(info.fonts)}`)
  assert.ok(info.pages >= minPages && info.pages <= maxPages, `Expected ${minPages}..${maxPages} pages, got ${info.pages} in ${pdfPath}`)
  assert.ok(info.size <= maxBytes, `Expected <= ${maxBytes} bytes, got ${info.size} in ${pdfPath}`)
  if (expectShiguAnd165) {
    assert.ok(info.text.includes('石鼓'), `Missing "石鼓" in extracted PDF text (${pdfPath})`)
    assert.ok(info.text.includes('165'), `Missing "165" in extracted PDF text (${pdfPath})`)
  }
  if (expectR16C11) {
    assert.ok(info.text.includes('R16C11'), `Missing "R16C11" in extracted PDF text (${pdfPath})`)
  }
  return info
}

async function inspectPdfWithPdftotext(pdfPath, workDir) {
  const hasTool = await stat(pdftotextPath).then(() => true, () => false)
  if (!hasTool) return null
  const outTxt = join(workDir, 'pdftotext-out.txt')
  await execFileAsync(pdftotextPath, ['-enc', 'UTF-8', pdfPath, outTxt], { timeout: 15_000 })
  return readFile(outTxt, 'utf8')
}

async function runChromePrint(url, pdfPath, userDataDir) {
  await execFileAsync(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--no-proxy-server',
      `--user-data-dir=${userDataDir}`,
      '--virtual-time-budget=7000',
      '--no-pdf-header-footer',
      `--print-to-pdf=${pdfPath}`,
      url,
    ],
    { timeout: 30_000 },
  )
}

const workDir = await mkdtemp(join(tmpdir(), 'jinsha-verify-pdf-'))
let server
try {
  const store = await createRecoveryStore(join(rootDir, 'data'), false)
  const reader = {
    catalog: async () => store.catalog,
    events: async (area, rule) => store.area(area).books[rule],
    terrain: async (area) => store.area(area).source.terrain,
    info: async (id) => store.run(id).info,
    cells: async (id) => store.run(id).cells,
    source: async (area, id) => store.area(area).source.cells.find((c) => c.id === id),
    holdouts: async () => ({ algorithm: store.algorithm, versions: {}, folds: [] }),
    validation: async () => [],
  }
  const runData = store.run(patrolRun)
  const printCss = await readFile(join(rootDir, 'src', 'print-brief.css'), 'utf8')
  const meetingHtml = buildMeetingHtml(runData, printCss)
  const assessHtml = buildAssessHtml(printCss)
  const distDir = resolve(process.env.JINSHA_DIST_DIR || join(rootDir, 'dist'))
  const hasDist = await stat(join(distDir, 'index.html')).then(() => true, () => false)

  server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      const pathname = decodeURIComponent(reqUrl.pathname)
      if (process.env.DEBUG_PDF_REQ) console.log('[req]', pathname, reqUrl.search)
      if (pathname === '/standalone/meeting-brief.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(meetingHtml)
        return
      }
      if (pathname === '/standalone/assess-brief.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(assessHtml)
        return
      }
      if (pathname.startsWith('/fonts/')) {
        const fontFile = join(rootDir, 'public', pathname.slice(1))
        const bytes = await readFile(fontFile)
        res.writeHead(200, { 'Content-Type': 'font/woff2' })
        res.end(bytes)
        return
      }
      if (pathname.startsWith('/api/recovery/')) {
        const apiPath = pathname.slice('/api/recovery/'.length)
        const payload = await recoveryRoute(reader, apiPath, reqUrl.searchParams, null)
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(payload))
        return
      }
      if (hasDist) {
        const target = pathname === '/' ? 'index.html' : pathname.slice(1)
        const filePath = resolve(distDir, target)
        if (filePath.startsWith(resolve(distDir))) {
          const bytes = await readFile(filePath).catch(() => null)
          if (bytes) {
            res.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream' })
            res.end(bytes)
            return
          }
        }
      }
      res.writeHead(404)
      res.end('Not found')
    } catch (err) {
      res.writeHead(500)
      res.end(String(err))
    }
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  // 1. Verify standalone 4-block Meeting Brief PDF
  const meetingPdfPath = join(workDir, 'meeting-brief.pdf')
  await runChromePrint(`${baseUrl}/standalone/meeting-brief.html`, meetingPdfPath, join(workDir, 'chrome-1'))
  const meetingInfo = inspectPdfWithPython(meetingPdfPath, { expectShiguAnd165: true, maxPages: 5 })
  assert.ok(meetingInfo.text.includes('一、会审结论'))
  assert.ok(meetingInfo.text.includes('二、逐句核查表'))
  assert.ok(meetingInfo.text.includes('三、依据清单'))
  assert.ok(meetingInfo.text.includes('四、数据与边界'))
  console.log(
    `[verify_pdf] Meeting brief PDF OK: ${meetingInfo.pages} pages, ${(meetingInfo.size / 1024).toFixed(1)} KiB, fonts=${meetingInfo.fonts.map((f) => `${f.basefont}(${f.type})`).join(', ')}`,
  )

  // 2. Verify standalone Assessment Brief PDF
  const assessPdfPath = join(workDir, 'assess-brief.pdf')
  await runChromePrint(`${baseUrl}/standalone/assess-brief.html`, assessPdfPath, join(workDir, 'chrome-2'))
  const assessInfo = inspectPdfWithPython(assessPdfPath, { expectShiguAnd165: true, maxPages: 5 })
  console.log(
    `[verify_pdf] Assessment brief PDF OK: ${assessInfo.pages} pages, ${(assessInfo.size / 1024).toFixed(1)} KiB`,
  )

  // 3. If dist/ exists, verify live built app ?print=brief PDF
  if (hasDist) {
    const appPdfPath = join(workDir, 'app-print-brief.pdf')
    await runChromePrint(`${baseUrl}/?print=brief`, appPdfPath, join(workDir, 'chrome-3'))
    const appInfo = inspectPdfWithPython(appPdfPath, { expectShiguAnd165: true, maxPages: 5 })
    assert.ok(appInfo.text.includes('一、会审结论'))
    assert.ok(appInfo.text.includes('二、逐句核查表'))
    assert.ok(appInfo.text.includes('三、依据清单'))
    assert.ok(appInfo.text.includes('四、数据与边界'))
    console.log(
      `[verify_pdf] Built app (?print=brief) PDF OK: ${appInfo.pages} pages, ${(appInfo.size / 1024).toFixed(1)} KiB, fonts=${appInfo.fonts.map((f) => `${f.basefont}(${f.type})`).join(', ')}`,
    )
  } else {
    console.log('[verify_pdf] dist/ not built yet; skipped live ?print=brief check (run npm run build first to include it).')
  }
  // 4. Verify client-side downloadable vector text-layer PDF (downloadMeetingPdf / generateMeetingPdfBytes)
  const fontGzPath = join(rootDir, 'public', 'fonts', 'NotoSansSC-Regular.ttf.gz')
  const fontGzStat = await stat(fontGzPath)
  assert.ok(fontGzStat.size > 0 && fontGzStat.size <= 450 * 1024, `Expected NotoSansSC-Regular.ttf.gz <= 450 KiB, got ${fontGzStat.size}`)
  const { gunzipSync } = await import('fflate')
  const { createServer: createViteServer } = await import('vite')
  const { scoped, startMeeting } = await import('../src/meeting-state.ts')
  const { checkClaims } = await import('../src/claim-review.ts')
  const { meetingView } = await import('../src/recovery-view.ts')
  const vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  try {
    const pdfMod = await vite.ssrLoadModule('/src/meeting-pdf.ts')
    const batch = scoped(
      {
        info: runData.info,
        rows: runData.cells,
        visible: runData.cells,
        selected: undefined,
        totals: runData.info.totals,
        catalog: store.catalog,
        view: meetingView(patrolRun),
        selection: patrolRun + '?status=drop',
        frame: runData.info.frames.length - 1,
        switchRun: () => {},
        choose: () => {},
        change: () => {},
        retry: () => {},
      },
      { status: 'drop' },
    )
    const fontBase64 = Buffer.from(gunzipSync(new Uint8Array(await readFile(fontGzPath)))).toString('base64')

    for (const [label, draftText] of [
      ['1-sentence', 'R16C11 已完全恢复。'],
      ['4-sentence', startMeeting(batch).claims.draft],
    ]) {
      const m = startMeeting(batch)
      m.claims.draft = draftText
      m.claims.rows = checkClaims(batch, draftText)
      const generated = await pdfMod.generateMeetingPdfBytes(
        batch,
        { ...m, text: draftText },
        { fontBase64 },
      )
      const vectorPdfPath = join(workDir, `vector-${label}.pdf`)
      await writeFile(vectorPdfPath, generated.bytes)
      const vectorInfo = inspectPdfWithPython(vectorPdfPath, {
        expectShiguAnd165: true,
        expectR16C11: true,
        minPages: 4,
        maxPages: 5,
      })
      for (const token of ['9', '5', '4', '一、会审结论', '二、逐句核查表', '三、依据清单', '四、数据与边界']) {
        assert.ok(vectorInfo.text.includes(token), `Missing "${token}" in ${label} vector PDF`)
      }
      const pdftotextOut = await inspectPdfWithPdftotext(vectorPdfPath, workDir)
      if (pdftotextOut !== null) {
        for (const token of ['石鼓', '165', '9', '5', '4', 'R16C11']) {
          assert.ok(pdftotextOut.includes(token), `pdftotext missing "${token}" in ${label} vector PDF`)
        }
      }
      console.log(
        `[verify_pdf] Vector PDF (${label}) OK: ${vectorInfo.pages} pages, ${(vectorInfo.size / 1024).toFixed(1)} KiB, font=${vectorInfo.fonts.filter((f) => /NotoSansSC/i.test(f.basefont || '')).map((f) => `${f.basefont}(${f.type})`).join(', ')}`,
      )
    }
  } finally {
    await vite.close()
  }
} finally {
  if (server) await new Promise((resolveClose) => server.close(resolveClose))
  await rm(workDir, { recursive: true, force: true })
}
