import { qaNames, selectCells, summarize } from '../server/recovery-common.ts'
import { briefStatusNames as statusNames, outcomeText, periodCounts } from '../server/brief-facts.ts'
import type { ResultCell } from '../server/recovery-types.ts'
import type { Context } from './recovery-data.ts'
import { followUp, type LedgerState } from './review-ledger.ts'
import { checkClaims, type ClaimState } from './claim-review.ts'
import { demoDraft } from './claim-state.ts'
import { mountAndPrintBrief, renderPrintBriefHtml, type PrintBriefData } from './PrintBrief.tsx'

export type Brief = {
  revision: number
  text: string
  signer: string
  issued: string
  recipient: string
  claims?: ClaimState
  ledger?: LedgerState
  review?: {
    done: number
    total: number
    pending: number
    needsEvidence: number
    adopted: number
    calls: number
    fallbacks: number
    counter: string
  }
}

function observations(cx: Context, c: ResultCell) {
  const rows = followUp(cx, c)
  if (c.confirm !== null) {
    const first = c.confirm
    const pair = rows.filter((p) => p.step === first - 1 || p.step === first)
    const after = rows.find((p) => p.step === first + 1)
    const later = !after
      ? '后续窗口不足。'
      : after.delta === null
        ? '下一期缺测。'
        : '第 ' + after.step + ' 期偏差 ' + after.delta + (after.delta < -cx.info.spec.tolerance ? '（再次低于回升线）。' : '。')
    return '第 ' + (first - 1) + '、' + first + ' 期偏差 ' + pair.map((p) => p.delta).join('、') + '。' + later
  }
  if (c.status === 'unknown') {
    const missing = rows.filter((p) => p.step <= c.followed && p.delta === null)
    return '第 ' + missing.map((p) => p.step).join('、') + ' 期缺测，须按时间窗逐格补查并保留检索依据。'
  }
  return '随访 ' + c.followed + ' 期，缺测 ' + c.missing + ' 期，请核对逐期记录及随访终止条件。'
}

function groupLabel(c: ResultCell) {
  return c.confirm === null ? statusNames[c.status] : '第 ' + c.confirm + ' 期首达'
}

export function buildMeetingPrintBriefData(cx: Context, args: Brief): PrintBriefData {
  const { info } = cx
  const { event, runId, spec } = info
  const cells = selectCells(cx.rows, { status: 'drop' }).sort((a, b) => a.id.localeCompare(b.id))
  const full = summarize(cx.rows)
  const batch = summarize(cells)
  if (full.included !== info.totals.included || batch.included !== info.totals.declined) {
    throw Error('当前事件资料不全，请重新载入后生成简报。')
  }

  const fallbackText = batch.included
    ? '本次仅判读持续降绿林格。首次达线只描述绿度观测，后续仍可能波动；随访缺测保留未定，不能据此认定持续退化、实际灾损或因果关系。'
    : '本事件未检出持续降绿林格，无法评估首次达线时间。'

  const reviewSummary = args.review
    ? '审稿进度：已裁决 ' +
      args.review.done +
      '/' +
      args.review.total +
      ' 项 · 待审 ' +
      args.review.pending +
      ' · 需补证 ' +
      args.review.needsEvidence +
      (args.review.adopted ? ' · 采纳智能改写 ' + args.review.adopted + ' 句' : '') +
      (args.review.counter ? ' · 反证提醒：' + args.review.counter : '')
    : ''

  const claimRowsSource =
    args.claims?.rows && args.claims.rows.length > 0
      ? args.claims.rows
      : checkClaims(cx, args.claims?.draft || args.text || demoDraft)

  const claimRows = claimRowsSource.map((r) => {
    const modelRewrite = r.finding?.rewrite?.trim() || ''
    const ruleSuggestion = r.suggestion?.trim() || ''
    const humanRewrite = r.decision === '修改' ? r.replacement.trim() : ''
    let rewrite = '保留原句表述，未作改写。'
    let aiTag: string | undefined
    if (humanRewrite) {
      rewrite = humanRewrite
    } else if (r.ai?.accepted && modelRewrite) {
      rewrite = modelRewrite
      aiTag = '智能版'
    } else if (modelRewrite && r.verdict !== '支持') {
      rewrite = modelRewrite
      aiTag = '智能版'
    } else if (ruleSuggestion) {
      rewrite = ruleSuggestion
    }
    const basisParts = [
      ...r.gaps.map((g) => g.replace(/[。；]+$/g, '')),
      r.refs.length
        ? '关联读数：' + r.refs.slice(0, 3).map((ref) => ref.id).join('、') + (r.refs.length > 3 ? ' 等 ' + r.refs.length + ' 项' : '')
        : '无直接定位读数',
    ].filter(Boolean)
    return {
      original: r.text,
      verdict: r.verdict,
      basis: basisParts.join('；'),
      rewrite,
      aiTag,
    }
  })

  const afterFrames = info.frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.phase === 'after' && f.step !== null)

  const curveRows = afterFrames.map(({ f, idx }) => {
    const counts = periodCounts(cells, info.frames, idx)
    const possible = cells.filter((c) => c.possible !== null && c.possible <= f.step!).length
    return [
      '第 ' + f.step + ' 期',
      f.start + ' 至 ' + f.end,
      counts ? String(counts.new) + ' / ' + String(counts.cumulative) + ' 格' : '—',
      String(possible) + ' 格',
      counts ? String(counts.valid) + ' / ' + String(counts.total) : '—',
    ]
  })

  const eventFrames = info.frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.phase === 'event')

  const cellRows = cells.map((c) => {
    const evDeltas = eventFrames.map(({ f, idx }) => f.start.slice(5) + ':' + (c.delta[idx] ?? '缺')).join('；')
    const fuDeltas = followUp(cx, c)
      .map((p) => 'P' + p.step + ':' + (p.delta === null ? '缺(' + p.valid + '/4)' : p.delta))
      .join(' · ')
    const task = args.ledger?.tasks.find((t) => t.cellId === c.id)
    const ledgerNote = task
      ? '台账[' + task.number + ' · ' + task.stage + (task.owner ? ' · ' + task.owner : '') + ']' + (task.note ? ' ' + task.note : '')
      : ''
    return [
      c.id + ' · 雨格' + c.rainId,
      groupLabel(c),
      evDeltas || '—',
      fuDeltas || '—',
      [observations(cx, c), ledgerNote].filter(Boolean).join(' '),
    ]
  })

  const archived = info.provenance.batches
    .map((b) => b.savedAt)
    .filter((t) => Number.isFinite(Date.parse(t)))
    .sort()
    .at(-1)
  const minChild = spec.qa === 'four' ? 4 : 3
  const second = cells.find((c) => c.status === 'unknown') ?? cells[0]
  const qualityExample = second && followUp(cx, second).find((p) => p.delta === null && p.valid < minChild)
  const exclusion =
    qualityExample && second
      ? second.id + ' 第 ' + qualityExample.step + ' 期有效子格 ' + qualityExample.valid + '/4，低于 ' + minChild + ' 格阈值被排除；'
      : ''

  return {
    kicker: '金沙江流域森林生态智能评估 · 历史事件会审',
    title: info.name + '森林绿度复核简报',
    subtitle: '偏干时段 ' + event.start + ' 至 ' + event.end + ' · ' + spec.index + ' · ' + qaNames[spec.qa] + ' · MOD13Q1 16 天',
    statusLabel: (args.issued ? '签发版' : '待审稿') + ' V' + args.revision,
    statusTone: args.issued ? 'ok' : 'warn',
    conclusion: {
      heading: '一、会审结论',
      kpis: [
        { label: '全事件纳入', value: full.included + ' 格' },
        { label: '事件可判', value: full.judged + ' 格' },
        { label: '持续降绿', value: batch.included + ' 格' },
        { label: '首次达线', value: batch.confirmed + ' 格', tone: 'accent' },
        { label: '缺测未定', value: batch.statuses.unknown + ' 格', tone: 'warn' },
      ],
      paragraphs: [
        '批内格局：' + outcomeText(cells) + '。',
        '拟用会审结论：' + (args.text || fallbackText),
        ...(reviewSummary ? [reviewSummary] : []),
      ],
      signMeta: [
        { label: '负责人', value: args.issued ? args.signer : args.signer || '待填' },
        { label: '接收人', value: args.recipient || '待填' },
        { label: '签发日期', value: args.issued ? args.issued.slice(0, 10) : '待人工复核' },
        { label: '核查方式', value: args.review?.adopted ? '确定性规则 + 智能改写（人工裁决）' : '确定性规则核查与人工记录' },
        { label: '运行编号', value: runId.slice(0, 16) + '…' },
        { label: '复核范围', value: '整批 ' + batch.included + ' 格（含 ' + batch.rain + ' 个雨格）' },
      ],
    },
    claims: {
      heading: '二、逐句核查表',
      note: '按句切分核查原文表述与锁定林格证据的匹配度；仅模型真实返回的改写标明“智能版”，规则核查不含模型标注。',
      columns: ['原文', '判定', '依据', '改写'],
      rows: claimRows.length
        ? claimRows
        : [{ original: '暂未录入逐句核查内容', verdict: '证据不足', basis: '请先在简报核查中执行逐句核查。', rewrite: '—' }],
    },
    evidence: {
      heading: '三、依据清单',
      note: '上半表汇总第 1–8 期随访累计首次达线与缺测上限；下半表逐格列出持续降绿批各林格同季偏差与随访缺失记录。',
      summaryTable: {
        headers: ['随访期次', '合成时间窗', '新增 / 累计首达', '缺测全部达标上限', '有效 / 批内格数'],
        rows: curveRows,
      },
      detailTable: {
        headers: ['林格（雨格）', '随访结局', '事件期同季偏差', '随访第 1–8 期偏差（及有效子格）', '逐期依据与台账记录'],
        rows: cellRows.length ? cellRows : [['无', '—', '—', '—', '当前事件未检出持续降绿林格。']],
      },
    },
    boundaries: {
      heading: '四、数据与边界',
      bullets: [
        '降绿与回升判据：' + spec.index + ' 同季偏差连续两期 ≤ −' + spec.drop + ' 计为持续降绿，随访连续两期 ≥ −' + spec.tolerance + ' 计为首次达线；缺测打断连续计数。',
        '生态解释边界：首次达线仅反映遥感绿度回到参照线附近，不等于森林生态完全恢复；随访缺测保留“未定”，不得据此推断持续退化、实际灾损或干旱因果归因。',
        '空间代表性限制：本批涉及 ' + batch.rain + ' 个 CHIRPS 雨格与 ' + batch.soils + ' 个 SoilGrids 土点，相邻林格存在空间自相关，林格尺度不能直接对应经营小班。',
        '质控与档案口径：' + exclusion + '逐格原始观测.json 完整保留各期质量排除原因、有效子格及 2016—2020 年同季基线参照。',
      ],
      kv: [
        ['研究窗口与档案', info.window.from + '–' + info.window.to + ' 历史快照 · MODIS MOD13Q1 / MCD12Q1 / CHIRPS v2'],
        ['完整运行编号', runId],
        ['数据版本 SHA-256', spec.version],
        ['算法版本 SHA-256', info.algorithm],
        ['高程 / 土壤 SHA-256', info.provenance.dem.slice(0, 24) + '… / ' + info.provenance.soil.slice(0, 24) + '…'],
        ['光学子集归档', archived ?? '未登记（归档日期与实际观测期相互独立）'],
        ['原文试验链接', '?board=study&mode=recovery&layer=progress&runId=' + runId + '&grid_status=drop'],
      ],
      footerLeft: '金沙江流域森林生态智能评估 · 电子记录不替代本人正式签字',
      footerRight: '复核留档：请同步保存同版 meeting.json 与逐格原始观测.json',
    },
  }
}

export async function meetingPdf(cx: Context, args: Brief): Promise<void> {
  await downloadMeetingPdf(cx, args)
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function loadNotoSansScRegularBase64(fontUrl?: string): Promise<string> {
  let url = fontUrl
  if (!url) {
    if (typeof window !== 'undefined') {
      const base = new URL(import.meta.env.BASE_URL || '/', window.location.href)
      url = new URL('fonts/NotoSansSC-Regular.ttf.gz', base).href
    } else {
      url = '/fonts/NotoSansSC-Regular.ttf.gz'
    }
  }
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error('无法加载 PDF 字体文件（HTTP ' + response.status + '）')
  }
  const compressed = new Uint8Array(await response.arrayBuffer())
  const { gunzipSync } = await import('fflate')
  const ttf = gunzipSync(compressed)
  return uint8ToBase64(ttf)
}

type Rgb = [number, number, number]

export async function generateMeetingPdfBytes(
  cx: Context,
  args: Brief,
  options?: { fontBase64?: string; fontUrl?: string },
): Promise<{ filename: string; bytes: Uint8Array; pages: number; data: PrintBriefData }> {
  const data = buildMeetingPrintBriefData(cx, args)
  const [{ jsPDF }, fontBase64] = await Promise.all([
    import('jspdf'),
    options?.fontBase64 ? Promise.resolve(options.fontBase64) : loadNotoSansScRegularBase64(options?.fontUrl),
  ])

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  doc.addFileToVFS('NotoSansSC-Regular.ttf', fontBase64)
  doc.addFont('NotoSansSC-Regular.ttf', 'NotoSansSC', 'normal')
  doc.setFont('NotoSansSC', 'normal')

  const pageWidth = 210
  const pageHeight = 297
  const marginX = 14
  const marginTop = 14
  const maxY = 277
  const contentWidth = pageWidth - marginX * 2

  const cForest: Rgb = [16, 62, 54]
  const cNavy: Rgb = [17, 45, 64]
  const cInk: Rgb = [23, 35, 38]
  const cMuted: Rgb = [70, 93, 108]
  const cAccent: Rgb = [14, 99, 84]
  const cWarn: Rgb = [135, 64, 10]
  const cRed: Rgb = [140, 45, 25]
  const cBorder: Rgb = [196, 209, 205]
  const cHeadFill: Rgb = [237, 245, 243]
  const cZebra: Rgb = [249, 251, 250]
  const cBoxFill: Rgb = [245, 249, 248]
  const cWarnFill: Rgb = [253, 244, 235]

  const wrap = (text: string, width: number, fontSize: number): string[] => {
    doc.setFont('NotoSansSC', 'normal')
    doc.setFontSize(fontSize)
    const raw = String(text ?? '')
    const paragraphs = raw.split(/\r?\n/)
    const out: string[] = []
    for (const para of paragraphs) {
      if (!para) {
        out.push('')
        continue
      }
      const split = doc.splitTextToSize(para, width) as string[]
      for (const line of split) {
        if (doc.getTextWidth(line) <= width + 0.5) {
          out.push(line)
        } else {
          let cur = ''
          for (const ch of line) {
            if (cur && doc.getTextWidth(cur + ch) > width) {
              out.push(cur)
              cur = ch
            } else {
              cur += ch
            }
          }
          if (cur) out.push(cur)
        }
      }
    }
    return out.length ? out : ['']
  }

  const drawSectionHeading = (y: number, title: string): number => {
    doc.setFillColor(...cForest)
    doc.rect(marginX, y + 0.5, 1.4, 5.2, 'F')
    doc.setFont('NotoSansSC', 'normal')
    doc.setFontSize(11.5)
    doc.setTextColor(...cForest)
    doc.text(title, marginX + 3.2, y + 4.5)
    return y + 8
  }

  const drawTable = (
    startY: number,
    headers: string[],
    rows: string[][],
    widths: number[],
    opts: { fontSize: number; lineHeight: number; padX: number; padY: number; verdictCol?: number },
  ): number => {
    let y = startY
    const drawHeader = () => {
      doc.setFont('NotoSansSC', 'normal')
      doc.setFontSize(opts.fontSize)
      const hLines = headers.map((h, i) => wrap(h, widths[i] - opts.padX * 2, opts.fontSize))
      const maxLines = Math.max(1, ...hLines.map((l) => l.length))
      const rowH = maxLines * opts.lineHeight + opts.padY * 2
      let x = marginX
      for (let i = 0; i < headers.length; i++) {
        doc.setFillColor(...cHeadFill)
        doc.setDrawColor(...cBorder)
        doc.setLineWidth(0.2)
        doc.rect(x, y, widths[i], rowH, 'FD')
        doc.setTextColor(...cForest)
        const ty = y + opts.padY + opts.lineHeight * 0.78
        for (let li = 0; li < hLines[i].length; li++) {
          doc.text(hLines[i][li], x + opts.padX, ty + li * opts.lineHeight)
        }
        x += widths[i]
      }
      y += rowH
    }

    drawHeader()
    for (let r = 0; r < rows.length; r++) {
      const cells = rows[r]
      doc.setFont('NotoSansSC', 'normal')
      doc.setFontSize(opts.fontSize)
      const cLines = cells.map((cell, i) => wrap(cell, widths[i] - opts.padX * 2, opts.fontSize))
      const maxLines = Math.max(1, ...cLines.map((l) => l.length))
      const rowH = maxLines * opts.lineHeight + opts.padY * 2
      if (y + rowH > maxY) {
        doc.addPage()
        y = marginTop
        drawHeader()
      }
      let x = marginX
      const fill: Rgb = r % 2 === 1 ? cZebra : [255, 255, 255]
      for (let i = 0; i < widths.length; i++) {
        doc.setFillColor(...fill)
        doc.setDrawColor(...cBorder)
        doc.setLineWidth(0.2)
        doc.rect(x, y, widths[i], rowH, 'FD')
        let color: Rgb = cInk
        if (opts.verdictCol === i) {
          const v = cells[i]
          color = v === '支持' ? cAccent : v === '矛盾' ? cRed : cWarn
        }
        doc.setTextColor(...color)
        const ty = y + opts.padY + opts.lineHeight * 0.78
        for (let li = 0; li < cLines[i].length; li++) {
          doc.text(cLines[i][li], x + opts.padX, ty + li * opts.lineHeight)
        }
        x += widths[i]
      }
      y += rowH
    }
    return y
  }

  // Page 1: Header + 一、会审结论
  let y = marginTop
  const pillW = 28
  const pillH = 7.5
  const pillFill: Rgb = data.statusTone === 'warn' ? cWarnFill : cHeadFill
  const pillText: Rgb = data.statusTone === 'warn' ? cWarn : cForest
  doc.setFillColor(...pillFill)
  doc.setDrawColor(...pillText)
  doc.setLineWidth(0.35)
  doc.roundedRect(pageWidth - marginX - pillW, y, pillW, pillH, 1, 1, 'FD')
  doc.setFont('NotoSansSC', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(...pillText)
  doc.text(data.statusLabel, pageWidth - marginX - pillW / 2, y + 5.1, { align: 'center' })

  doc.setFontSize(8.5)
  doc.setTextColor(...cAccent)
  doc.text(data.kicker, marginX, y + 3.2)
  y += 8.2
  doc.setFontSize(15.5)
  doc.setTextColor(...cNavy)
  doc.text(data.title, marginX, y + 2.5)
  y += 7.2
  doc.setFontSize(9)
  doc.setTextColor(...cMuted)
  for (const line of wrap(data.subtitle, contentWidth - pillW - 4, 9)) {
    doc.text(line, marginX, y + 2)
    y += 4.3
  }
  y += 1.5
  doc.setDrawColor(...cForest)
  doc.setLineWidth(0.55)
  doc.line(marginX, y, pageWidth - marginX, y)
  y += 6

  y = drawSectionHeading(y, data.conclusion.heading)

  // 5 KPI cards
  const kpis = data.conclusion.kpis
  if (kpis.length > 0) {
    const gap = 2
    const kpiW = (contentWidth - gap * (kpis.length - 1)) / kpis.length
    const kpiH = 16
    for (let i = 0; i < kpis.length; i++) {
      const kpi = kpis[i]
      const kx = marginX + i * (kpiW + gap)
      doc.setFillColor(...cBoxFill)
      doc.setDrawColor(...cBorder)
      doc.setLineWidth(0.25)
      doc.roundedRect(kx, y, kpiW, kpiH, 1, 1, 'FD')
      doc.setFontSize(8)
      doc.setTextColor(...cMuted)
      doc.text(kpi.label, kx + 2.5, y + 5.3)
      doc.setFontSize(11.5)
      doc.setTextColor(...(kpi.tone === 'accent' ? cAccent : kpi.tone === 'warn' ? cWarn : cNavy))
      doc.text(kpi.value, kx + 2.5, y + 12.4)
    }
    y += kpiH + 4
  }

  // Summary box
  const summaryLines = data.conclusion.paragraphs.flatMap((p) => wrap(p, contentWidth - 7, 9.2))
  const summaryH = Math.max(16, summaryLines.length * 4.7 + 6.5)
  doc.setFillColor(250, 252, 251)
  doc.setDrawColor(...cBorder)
  doc.setLineWidth(0.25)
  doc.roundedRect(marginX, y, contentWidth, summaryH, 1, 1, 'FD')
  doc.setFontSize(9.2)
  doc.setTextColor(...cInk)
  let sy = y + 6.2
  for (const line of summaryLines) {
    doc.text(line, marginX + 3.5, sy)
    sy += 4.7
  }
  y += summaryH + 4.5

  // Sign metadata grid (3 columns)
  const metaItems = data.conclusion.signMeta
  if (metaItems.length > 0) {
    const cols = 3
    const gap = 2.5
    const cellW = (contentWidth - gap * (cols - 1)) / cols
    const cellH = 12
    for (let i = 0; i < metaItems.length; i += cols) {
      for (let c = 0; c < cols && i + c < metaItems.length; c++) {
        const item = metaItems[i + c]
        const mx = marginX + c * (cellW + gap)
        doc.setFillColor(255, 255, 255)
        doc.setDrawColor(...cBorder)
        doc.setLineWidth(0.22)
        doc.roundedRect(mx, y, cellW, cellH, 0.8, 0.8, 'FD')
        doc.setFontSize(8)
        doc.setTextColor(...cMuted)
        doc.text(item.label + '：', mx + 2.5, y + 4.6)
        doc.setFontSize(8.8)
        doc.setTextColor(...cNavy)
        const valLine = wrap(item.value, cellW - 5, 8.8)[0]
        doc.text(valLine, mx + 2.5, y + 9.4)
      }
      y += cellH + 2.2
    }
  }

  // Page 2: 二、逐句核查表
  doc.addPage()
  y = marginTop
  y = drawSectionHeading(y, data.claims.heading)
  if (data.claims.note) {
    doc.setFontSize(8.6)
    doc.setTextColor(...cMuted)
    for (const line of wrap(data.claims.note, contentWidth, 8.6)) {
      doc.text(line, marginX, y + 2.5)
      y += 4.2
    }
    y += 1.5
  }
  const claimTableRows = data.claims.rows.map((r) => [
    r.original,
    r.verdict,
    r.basis,
    (r.aiTag ? '[' + r.aiTag + '] ' : '') + r.rewrite,
  ])
  drawTable(y, data.claims.columns, claimTableRows, [44, 18, 62, 58], {
    fontSize: 8.5,
    lineHeight: 4.1,
    padX: 2.2,
    padY: 2.2,
    verdictCol: 1,
  })

  // Page 3: 三、依据清单（上）+ 9 格明细开头
  doc.addPage()
  y = marginTop
  y = drawSectionHeading(y, data.evidence.heading)
  if (data.evidence.note) {
    doc.setFontSize(8.4)
    doc.setTextColor(...cMuted)
    for (const line of wrap(data.evidence.note, contentWidth, 8.4)) {
      doc.text(line, marginX, y + 2.5)
      y += 4
    }
    y += 1.5
  }
  if (data.evidence.summaryTable && data.evidence.summaryTable.rows.length > 0) {
    y = drawTable(
      y,
      data.evidence.summaryTable.headers,
      data.evidence.summaryTable.rows,
      [22, 52, 38, 36, 34],
      { fontSize: 8.1, lineHeight: 3.7, padX: 1.8, padY: 1.7 },
    )
    y += 4.5
  }
  y = drawTable(
    y,
    data.evidence.detailTable.headers,
    data.evidence.detailTable.rows,
    [29, 21, 33, 47, 52],
    { fontSize: 7.7, lineHeight: 3.5, padX: 1.6, padY: 1.6 },
  )

  // Page 4–5: 四、数据与边界 + 签发栏
  // Ensure deterministic 4–5 pages even for a 1-sentence brief.
  const currentPages = doc.getNumberOfPages()
  if (currentPages < 4) {
    doc.addPage()
    y = marginTop
  } else if (y > 162 && currentPages < 5) {
    doc.addPage()
    y = marginTop
  } else {
    y += 6
  }

  y = drawSectionHeading(y, data.boundaries.heading)
  doc.setFontSize(8.6)
  doc.setTextColor(...cInk)
  for (const bullet of data.boundaries.bullets) {
    const lines = wrap('• ' + bullet, contentWidth - 2, 8.6)
    const need = lines.length * 4.1 + 1.5
    if (y + need > maxY && doc.getNumberOfPages() < 5) {
      doc.addPage()
      y = marginTop
    }
    for (const line of lines) {
      doc.text(line, marginX + 1, y + 2.8)
      y += 4.1
    }
    y += 1.2
  }
  y += 2

  // Provenance KV table
  const kvRows = data.boundaries.kv
  const kvWidths = [42, 140]
  for (let i = 0; i < kvRows.length; i++) {
    const [k, v] = kvRows[i]
    const kLines = wrap(k, kvWidths[0] - 4, 8.1)
    const vLines = wrap(v, kvWidths[1] - 4, 8.1)
    const rowH = Math.max(kLines.length, vLines.length) * 3.8 + 3
    if (y + rowH > maxY - 12 && doc.getNumberOfPages() < 5) {
      doc.addPage()
      y = marginTop
    }
    doc.setFillColor(...cBoxFill)
    doc.setDrawColor(...cBorder)
    doc.setLineWidth(0.2)
    doc.rect(marginX, y, kvWidths[0], rowH, 'FD')
    doc.setFillColor(255, 255, 255)
    doc.rect(marginX + kvWidths[0], y, kvWidths[1], rowH, 'FD')
    doc.setFontSize(8.1)
    doc.setTextColor(...cForest)
    kLines.forEach((line, li) => doc.text(line, marginX + 2, y + 4.3 + li * 3.8))
    doc.setTextColor(...cInk)
    vLines.forEach((line, li) => doc.text(line, marginX + kvWidths[0] + 2, y + 4.3 + li * 3.8))
    y += rowH
  }

  y += 5
  if (y + 10 > maxY && doc.getNumberOfPages() < 5) {
    doc.addPage()
    y = marginTop
  }
  doc.setDrawColor(...cBorder)
  doc.setLineWidth(0.3)
  doc.line(marginX, y, pageWidth - marginX, y)
  doc.setFontSize(8.2)
  doc.setTextColor(...cMuted)
  doc.text(data.boundaries.footerLeft, marginX, y + 4.5)
  doc.text(data.boundaries.footerRight, pageWidth - marginX, y + 4.5, { align: 'right' })

  // Page footer on all pages
  const totalPages = doc.getNumberOfPages()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    doc.setDrawColor(...cBorder)
    doc.setLineWidth(0.2)
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13)
    doc.setFont('NotoSansSC', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...cMuted)
    doc.text('金沙江流域森林生态智能评估 · 打印归档简报', marginX, pageHeight - 8.5)
    doc.text('第 ' + p + ' 页 / 共 ' + totalPages + ' 页', pageWidth - marginX, pageHeight - 8.5, { align: 'right' })
  }

  const filename =
    cx.info.name +
    '-' +
    cx.info.spec.eventId +
    '-V' +
    args.revision +
    (args.issued ? '-签发版' : '-待审稿') +
    '.pdf'
  const bytes = new Uint8Array(doc.output('arraybuffer'))
  return { filename, bytes, pages: totalPages, data }
}

export async function downloadMeetingPdf(cx: Context, args: Brief): Promise<string> {
  const { filename, bytes } = await generateMeetingPdfBytes(cx, args)
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  return filename
}

export function buildMeetingPrintHtml(cx: Context, args: Brief): string {
  const data = buildMeetingPrintBriefData(cx, args)
  return renderPrintBriefHtml(data, './fonts')
}
