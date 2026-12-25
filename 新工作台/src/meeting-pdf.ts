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
  const data = buildMeetingPrintBriefData(cx, args)
  await mountAndPrintBrief(data)
}

export function buildMeetingPrintHtml(cx: Context, args: Brief): string {
  const data = buildMeetingPrintBriefData(cx, args)
  return renderPrintBriefHtml(data, './fonts')
}
