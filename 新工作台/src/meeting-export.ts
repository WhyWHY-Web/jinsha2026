import { strToU8, zipSync } from 'fflate'
import { assessmentDigest } from '../server/assessment-integrity.ts'
import type { Evidence, Review, Run, Filter } from '../server/recovery-types.ts'
import { csv, exportCells } from './RecoveryTable'
import { reviewTemplate } from './ReviewBatch'
import { checkClaims, reviewedText } from './claim-review.ts'
import { ledgerXlsx } from './ledger-workbook.ts'
import { buildMeetingPrintHtml, downloadMeetingPdf } from './meeting-pdf.ts'
import { trialCsv } from './meeting-trial.ts'
import { path, readRecovery, type Context } from './recovery-data.ts'
import { evidence, handoff, validateState, type MeetingState } from './meeting-state.ts'

export async function observations(cx: Context) {
  const rows = []
  for (let start = 0; start < cx.visible.length; start += 4) {
    const chunk = await Promise.all(
      cx.visible.slice(start, start + 4).map(async (cell) => {
        const r = await readRecovery<Evidence>(path(cx.info.runId) + 'cells/' + cell.id)
        if (
          r.runId !== cx.info.runId ||
          r.cell.id !== cell.id ||
          r.observations.length !== cx.info.frames.length ||
          r.observations.some(
            (p, i) =>
              p.start !== cx.info.frames[i].start ||
              p.valid !== cell.validity[i] ||
              p.delta !== cell.delta[i],
          )
        ) {
          throw Error(cell.id + ' 的逐期证据不一致，请重试。')
        }
        const { observations, forest, cover, landQA, landWater } = r
        return { id: cell.id, observations, forest, cover, landQA, landWater }
      }),
    )
    rows.push(...chunk)
  }
  return { rows, digest: await assessmentDigest(rows, {}) }
}

export async function exportMeeting(
  cx: Context,
  state: MeetingState,
  zip: boolean,
  viewingFilter?: Filter,
) {
  cx = { ...cx, frame: cx.info.frames.length - 1 }
  validateState(cx, state, true)
  const { info, selection, catalog } = cx
  const prefix = info.name + '-' + info.spec.eventId + '-V' + state.revision + (state.issued ? '-签发版' : '-待审稿')
  const claims = state.claims
  const prior = claims.rows.flatMap((row) => row.external ?? []).find((entry) => entry.id === 'prior/R16C10')
  const priorDate = prior?.text.match(/与 (\d{4}-\d{2}-\d{2}) 两景/)?.[1]
  const review = {
    done: claims.rows.filter((r) => r.decidedAt).length,
    total: claims.rows.length,
    pending: claims.rows.filter((r) => r.decision === '待审').length,
    needsEvidence: claims.rows.filter((r) => r.decision === '要求补证').length,
    adopted: new Set(claims.rows.filter((r) => r.ai?.accepted).map((r) => r.sentence)).size,
    calls: claims.attempts?.length ?? 0,
    fallbacks: claims.attempts?.filter((a) => a.status === '回退').length ?? 0,
    counter: prior
      ? prior.text.split('。')[0] + (priorDate ? '（影像 ' + priorDate + '）' : '') + '。请核历史地表用途及巡护记录。'
      : '',
  }
  const briefArgs = { ...state, text: reviewedText(claims), review }
  if (!zip) {
    await downloadMeetingPdf(cx, briefArgs)
    return
  }

  const briefHtml = buildMeetingPrintHtml(cx, briefArgs)
  const source = await observations(cx)
  const data = await handoff(cx, state, source.digest, true, viewingFilter)
  const [raw, records] = await Promise.all([
    readRecovery<Run & { selection: string }>(path(info.runId) + 'export?' + selection.split('?')[1]),
    catalog.canReview
      ? readRecovery<{ records: Review[] }>('/api/recovery/reviews?runId=' + info.runId).then((r) => r.records)
      : (JSON.parse(localStorage.getItem('jinsha-recovery-notes-v1-' + info.runId) ?? '[]') as Review[]),
  ])
  if (
    raw.selection !== selection ||
    !Array.isArray(records) ||
    (await assessmentDigest(evidence({ ...cx, info: raw.info, visible: raw.cells }), {})) !==
      (await assessmentDigest(data.evidence, {}))
  ) {
    throw Error('复算资料和当前试验不一致，请刷新后核对。')
  }
  const log = csv([
    [
      '原文版本',
      '原句片段',
      '起点',
      '终点',
      '判定',
      '证据编号',
      '缺口',
      '建议',
      '人工决定',
      '修改',
      '理由',
      '复核人',
      '时间',
      '模型',
      '提示版本',
      '修改后引用',
      '智能引用',
      '智能改写',
      '智能采纳',
      '影像反证',
      '本句请求记录',
    ],
    ...claims.rows.map((r) => [
      claims.version,
      r.text,
      r.start,
      r.end,
      r.verdict,
      r.refs.map((c) => c.id).join(' '),
      r.gaps.join(' '),
      r.suggestion,
      r.decision,
      r.replacement,
      r.reason,
      r.reviewer,
      r.decidedAt,
      r.ai?.model ?? claims.meta.model ?? '仅规则核查',
      r.ai?.promptVersion ?? claims.promptVersion,
      r.decision === '修改' ? checkClaims(cx, r.replacement).flatMap((p) => p.refs.map((t) => t.id)).join(' ') : '',
      r.ai?.evidenceIds.join(' ') ?? '',
      r.finding?.rewrite ?? '',
      r.ai?.accepted ? '是' : r.finding ? '否' : '',
      r.external?.map((e) => e.id + ' ' + e.text).join(' ') ?? '',
      JSON.stringify(claims.attempts?.filter((a) => a.sentence === r.sentence) ?? []),
    ]),
  ])
  const files: Record<string, Uint8Array> = {
    'meeting.json': strToU8(JSON.stringify(data)),
    '逐格原始观测.json': strToU8(JSON.stringify(source.rows)),
    '一页会审简报.html': strToU8(briefHtml),
    '会审台账.xlsx': ledgerXlsx(cx, state.ledger),
    '复算.json': strToU8(JSON.stringify(raw)),
    '原始判据.csv': strToU8(exportCells(cx)),
    '原生回填模板.csv': strToU8(reviewTemplate(cx, records)),
    '审稿记录.csv': strToU8(log),
    '试用记录空表.csv': strToU8(trialCsv()),
  }
  const hashes = await Promise.all(
    Object.entries(files).map(async ([file, bytes]) => {
      const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('') + '  ' + file
    }),
  )
  files['交接说明.txt'] = strToU8(
    [
      prefix,
      selection,
      '资料版本 ' + info.spec.version,
      '整批交接范围 ' +
        cx.visible.length +
        ' 格；清单筛选不删减整批。打开相同事件的本次会审，在签发与交接中导入 meeting.json。逐格对照原始判据与复算 JSON。仅确认收到文件不代表完成复现。',
      '包内一页会审简报.html 为四块结构化自包含打印简报（零截图），浏览器打开后可直接打印或另存为带文字层的 PDF。',
      '导出时查看筛选 ' + JSON.stringify(viewingFilter ?? cx.view.filter) + '；此筛选仅供追溯，不改变整批交接内容。',
      '结局、候选影像的冻结来源和人工处置、模型请求/回退/重试均保存在 meeting.json；完整审稿文字和影像反证见 state.claims 与审稿记录.csv。',
      '原生模板前六列保持原样。仅录入有来源的观测，已有个人记录请在接收设备重新下载空模板。',
      'SHA-256 仅核验文件一致性。签发栏由责任人确认，不能替代真实签字或事实核查。',
      ...hashes,
    ].join('\r\n'),
  )
  const body = zipSync(files)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(body)], { type: 'application/zip' }))
  a.download = prefix + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
