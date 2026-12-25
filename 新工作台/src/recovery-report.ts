import type { Sensitivity, Totals } from '../server/recovery-types.ts'
import {
  parseFilter,
  filterQuery,
  limitations,
  qaNames,
  rainRules,
  summarize,
  selectCells,
  faces,
} from '../server/recovery-common.ts'
import { briefStatusNames as statusNames } from '../server/brief-facts.ts'
import { referenceLabel, windowLabel } from '../server/study-window.ts'
import {
  eventText,
  display,
  deltaLabel,
  filterLabel,
  stageNote,
  path,
  readRecovery,
  type Context,
} from './recovery-data.ts'
import { writeStudyView } from './recovery-view.ts'
import { mountAndPrintBrief, type PrintBriefData } from './PrintBrief.tsx'

export function studyLink(cx: Context) {
  const u = new URL(window.location.pathname, window.location.origin)
  u.searchParams.set('board', 'study')
  writeStudyView(u.searchParams, { ...cx.view, review: undefined })
  return u.toString()
}

export function methods(cx: Context) {
  const { info } = cx
  const { spec } = info
  return [
    '研究范围为 ' +
      windowLabel +
      ' 年。' +
      referenceLabel +
      ' 年 LC_Type1 为 1–5、QC=0 且 LW=2 的格子，须有 4 个完整植被子格和至少 135 个高程计算格。' +
      (spec.mask === 'stable' ? '本次另要求全期稳定林地，仅用于事后对照。' : '主试验按事件发生前确定候选。'),
    'P3 为截至当月的三个月累计降水，首两个月无前值。' +
      rainRules[spec.rain] +
      '，采用' +
      (spec.rain === 'prior' ? '此前至少 4 个有效年' : '除当年外至少 8 个有效年') +
      '同月经验分位数，达到或低于参考线计触发，下一有效月回到线以上确认退出。短记录百分位仅描述研究期内相对偏干。',
    spec.index +
      ' 子格原值乘 0.0001，' +
      qaNames[spec.qa] +
      '，取中位数。排除非陆地、无效合成日、高气溶胶、云、雪冰及阴影。按同一格同历序至少 4 年的中位数作基线。偏差为观测减去基线。',
    '事件内至少 60% 完整合成期可判且存在相邻有效期，连续两期偏差 ≤ −' +
      spec.drop +
      ' 计持续下降。' +
      (spec.lag ? '本次将响应窗向后平移一个完整合成期。' : '跨事件边界的合成期不计。') +
      '随访 8 期，连续两期偏差 ≥ −' +
      spec.tolerance +
      ' 时以第二期确认，缺测打断连续。',
    '再旱与地类改变终止原随访，完整随访未达与窗口结束分开记录。假设缺口全部达标所得上限仅反映缺测敏感性。绿度回升不能直接推断树木存活、碳汇或群落恢复，也不能据此归因于干旱。',
    '地形按 UTM 分区投影到 35 m 计算格，Horn 梯度求坡度方向。坡度 < 5° 归缓坡，方向一致度 < 0.5 归混合。黏粒按 5、10、15 cm 加权取 0–30 cm 平均，最近点超过 1.4 km 不纳入土壤分组。',
    '至少 5 个雨格含可判林格时，按雨格整块有放回抽样 1,000 次，保留格内全部可判林格。列出事件中位偏差的第 2.5 和 97.5 百分位。该范围只描述现有样本的敏感性，不能推广到全流域。',
  ]
}

export async function pdfReport(cx: Context) {
  const { info, totals: t, visible, view } = cx
  const check = await readRecovery<{ selection: string; alternatives: Sensitivity[] }>(
    path(info.runId) + 'validation?' + filterQuery(view.filter),
  )
  if (check.selection !== cx.selection) throw Error('试验或筛选指纹已变更，请重新载入。')

  const filter = filterLabel(view.filter)
  const boundary = view.filter.boundary ?? 2500

  const formatTotals = (totals: Totals | null) =>
    totals
      ? `${totals.included} / ${totals.judged} / ${totals.declined} / ${totals.confirmed} / 上限 ${totals.curve[2]?.possible ?? '—'}`
      : '无匹配暴露'

  const strata = [
    ['clayLow', '黏粒 < 25%'],
    ['clayHigh', '黏粒 ≥ 25%'],
    ['unknown', '未匹配土点'],
  ] as const

  const soilRows = strata.map(([soil, label]) => {
    if (view.filter.soil && view.filter.soil !== soil) {
      return {
        original: `表层黏粒 · ${label}`,
        verdict: '范围不明',
        basis: '处于当前筛选范围之外',
        rewrite: '筛选外',
      }
    }
    const g = summarize(selectCells(visible, { soil }))
    return {
      original: `表层黏粒 · ${label}`,
      verdict: g.declined >= 5 ? '支持' : g.included ? '证据不足' : '范围不明',
      basis: `纳入/可判/下降/确认/上限：${formatTotals(g)}`,
      rewrite: `事件偏差中位数：${g.judged >= 5 ? deltaLabel(g.impact) : '样本不足 5 格，暂隐藏'}`,
    }
  })

  const testNames = [
    '同格非偏干同期',
    '下降线 −0.02',
    '下降线 −0.04',
    '4 格优质',
    '含边缘质量',
    'EVI',
    'NDVI',
    '延迟 1 期',
    '仅事前参照',
  ]
  const alternatives = testNames
    .map((title) => check.alternatives.find((r) => r.title === title))
    .filter((r): r is Sensitivity => !!r)
    .slice(0, 7)

  const altRows = alternatives.map((r) => ({
    original: `替代判据 · ${r.title}`,
    verdict: r.totals && r.totals.declined >= 5 ? '支持' : '证据不足',
    basis: `纳入/可判/下降/确认/上限：${formatTotals(r.totals)}`,
    rewrite: `事件偏差中位数：${r.totals && r.totals.judged >= 5 ? deltaLabel(r.totals.impact) : '样本不足 5 格，暂隐藏'}`,
  }))

  const curveRows = t.curve.map((p) => [
    `第 ${p.step} 期`,
    t.declined < 5 ? (t.declined ? '样本不足 5 个，只列原数' : '没有持续下降格') : `${p.confirmed} / ${t.declined} 格`,
    t.declined ? `至多 ${p.possible} 格` : '无法估计',
  ])

  const groupRows = (['low', 'high'] as const).map((altitude, i) => [
    (i ? '≥ ' : '< ') + boundary + ' m',
    ...faces.map((face) => {
      const g = summarize(selectCells(visible, { face, altitude, boundary }))
      const excluded =
        (view.filter.altitude && view.filter.altitude !== altitude) ||
        (view.filter.face && view.filter.face !== face)
      return excluded ? '筛选外' : g.included ? `${g.included} / ${g.declined} / ${g.confirmed}` : '0 格'
    }),
  ])

  const fixedGroups: [string, string][] = []
  for (const key of ['groupA', 'groupB'] as const) {
    if (view[key] == null) continue
    const f = parseFilter(new URLSearchParams(view[key]))
    const g = summarize(selectCells(cx.rows, f))
    fixedGroups.push([
      `固定对照 ${key.at(-1)}`,
      `${filterLabel(f)} · 纳入 ${g.included} 格，下降 ${g.declined} 格，确认 ${g.confirmed} 格`,
    ])
  }

  const data: PrintBriefData = {
    kicker: '金沙江流域森林生态智能评估 · 研究简报（规则统计与原始观测复算）',
    title: `${info.name} · 偏干之后哪些林地恢复得更慢？`,
    subtitle: `${eventText(info.event)} · ${info.spec.index} · ${rainRules[info.spec.rain]} · ${qaNames[info.spec.qa]}`,
    statusLabel: `${windowLabel} 研究快照`,
    statusTone: 'ok',
    conclusion: {
      heading: '一、研究结论',
      kpis: [
        { label: '纳入林格', value: `${t.included} 格` },
        { label: '可判林格', value: `${t.judged} 格` },
        { label: '持续下降', value: `${t.declined} 格` },
        { label: '确认回升', value: `${t.confirmed} 格`, tone: 'accent' },
        { label: '缺测未定', value: `${t.statuses.unknown} 格`, tone: 'warn' },
      ],
      paragraphs: [
        `${stageNote(t)} 筛选：${filter || '全部纳入格'} · ${t.rain} 个雨量格 · ${t.soils} 个土点。`,
        limitations(t).join(''),
        '全部结局分布：' +
          Object.entries(statusNames)
            .map(([k, v]) => `${v} ${t.statuses[k as keyof typeof statusNames]}`)
            .join('，') +
          '。',
      ],
      signMeta: [
        { label: '运行编号', value: info.runId.slice(0, 16) + '…' },
        { label: '筛选指纹', value: cx.selection },
        { label: '空间基准', value: `EPSG:${info.provenance.site.utm}` },
      ],
    },
    claims: {
      heading: '二、分层与替代判据核查表',
      note: '每项均固定当前筛选中的林格再与相应暴露求交；少于 5 个可判格时隐藏事件偏差中位数。',
      columns: ['分层或判据', '样本判定', '纳入 / 可判 / 下降 / 确认 / 上限', '偏差中位数与口径'],
      rows: [
        {
          original: '当前筛选基准',
          verdict: t.declined >= 5 ? '支持' : '证据不足',
          basis: `纳入/可判/下降/确认/上限：${formatTotals(t)}`,
          rewrite: `事件偏差中位数：${t.judged >= 5 ? deltaLabel(t.impact) : '样本不足 5 格，暂隐藏'}`,
        },
        ...soilRows,
        ...altRows,
      ],
    },
    evidence: {
      heading: '三、依据清单',
      note: '上半表为第 2、4、8 期累计确认数与缺测全部达标上限；下半表按海拔与坡向列出“纳入 / 持续下降 / 确认回升”格数。',
      summaryTable: {
        headers: ['随访窗口', '确认 / 下降格', '缺测全部达标上限'],
        rows: curveRows,
      },
      detailTable: {
        headers: ['海拔分档', ...faces],
        rows: groupRows,
      },
    },
    boundaries: {
      heading: '四、数据与边界',
      bullets: methods(cx),
      kv: [
        ['输入许可', info.provenance.license],
        ['原生格长', `${display(info.provenance.grid[4], 2)} m / ${display(info.provenance.viGrid[4], 2)} m · EPSG:${info.provenance.site.utm}`],
        ['数据 SHA-256', info.spec.version],
        ['算法 SHA-256', info.algorithm],
        ['高程 SHA-256', info.provenance.dem],
        ['土壤 SHA-256', info.provenance.soil],
        ['筛选指纹', cx.selection],
        ...fixedGroups,
        ['原试验链接', studyLink(cx)],
      ],
      footerLeft: '金沙江流域森林生态智能评估 · 规则统计与原始观测复算',
      footerRight: `运行号：${info.runId}`,
    },
  }

  await mountAndPrintBrief(data)
}
