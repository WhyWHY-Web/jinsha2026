import type { AssessmentReport } from './ecology-types'
import { assessmentComparisonNote, assessmentMeans } from './assessment-export'
import { isDarkTheme } from './theme'
import { mountAndPrintBrief, type PrintBriefData } from './PrintBrief.tsx'

export type ExportRow = [string, string, string]
export type ExportView = {
  element: HTMLElement
  topic: string
  station: string
  year: number | string
  metric: string
  rows: ExportRow[]
  method: string
  source: string
  url: string
  run?: AssessmentReport
}

const safeName = (value: string) => value.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 48)

function download(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

async function screenshot(element: HTMLElement) {
  const { default: html2canvas } = await import('html2canvas')
  return html2canvas(element, {
    backgroundColor: isDarkTheme() ? '#0c1216' : '#f5f6f4',
    useCORS: true,
    scale: Math.min(2, window.devicePixelRatio || 1),
    logging: false,
    onclone: (document) => {
      const style = document.createElement('style')
      // html2canvas cannot parse CSS relative colors used by the map pin glow and can paint collapsed <details> bodies overlapping.
      style.textContent =
        '.pin-shape { box-shadow: 0 0 0 3px rgba(24,106,88,.22) !important; } details:not([open]) > :not(summary) { display: none !important; }'
      document.head.append(style)
      for (const input of document.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
        const track = document.createElement('div')
        const percent = Math.max(
          0,
          Math.min(
            100,
            ((Number(input.value) - Number(input.min || 0)) /
              Math.max(1, Number(input.max || 100) - Number(input.min || 0))) *
              100,
          ),
        )
        track.style.cssText = `width:${input.getBoundingClientRect().width}px;height:8px;margin:7px 0;border-radius:5px;background:linear-gradient(to right,#186a58 ${percent}%,#ccd4ce ${percent}%);`
        input.replaceWith(track)
      }
      document.querySelector('.export-message')?.remove()
    },
  })
}

const filename = (view: ExportView, extension: string) =>
  `金沙江流域森林生态智能评估_${new Date().toLocaleDateString('en-CA')}_${safeName(view.station)}.${extension}`

export async function exportPng(view: ExportView) {
  const canvas = await screenshot(view.element)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('无法生成 PNG 图片'))), 'image/png'),
  )
  download(blob, filename(view, 'png'))
}

function fmt(value: number | null | undefined) {
  return value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
}

export function buildViewPrintBriefData(view: ExportView): PrintBriefData {
  const period = typeof view.year === 'number' ? `${view.year} 年` : String(view.year)
  const run = view.run
  const means = run ? assessmentMeans(run) : null
  const generatedAt = new Date().toLocaleString('zh-CN')

  const kpis = run
    ? [
        { label: '有效站点', value: `${run.summary.count} / ${run.summary.eligible}` },
        { label: '有站子流域', value: `${run.summary.sampledBasins} / ${run.summary.totalBasins}` },
        { label: 'EEI 均值', value: fmt(means?.eei), tone: 'accent' as const },
        { label: '分析时段', value: period },
        { label: '对照情况', value: run.comparison ? `${run.comparison.count} 站共同` : '单期基准' },
      ]
    : [
        { label: '专题范围', value: view.station },
        { label: '分析时段', value: period },
        { label: '主指标', value: view.metric, tone: 'accent' as const },
        { label: '记录条数', value: `${view.rows.length} 项` },
        { label: '生成日期', value: new Date().toLocaleDateString('zh-CN') },
      ]

  const summaryParagraphs = run
    ? [
        `专题与范围：${view.topic} · ${run.scope.name}（${period} · ${run.scenario.name}）。`,
        assessmentComparisonNote(run) +
          (run.comparison && run.summary.means
            ? `；本期全部 ${run.summary.count} 个有效站 EEI 均值 ${fmt(run.summary.means.eei)}。`
            : '。'),
        `统计口径：站点等权均值（有效 ${run.summary.count}/${run.summary.eligible} 站），有有效站的子流域 ${run.summary.sampledBasins}/${run.summary.totalBasins} 个，不代表全流域面积覆盖。`,
      ]
    : [
        `专题与范围：${view.topic} · ${view.station}（${period} · ${view.metric}）。`,
        `处理口径：${view.method}`,
      ]

  const signMeta = run
    ? [
        { label: '运行编号', value: run.run.id.slice(0, 18) + '…' },
        { label: '摘要 SHA-256', value: run.run.sha256.slice(0, 18) + '…' },
        { label: '评估模型', value: run.method },
        { label: '完整性范围', value: run.run.hashVersion === 2 ? 'v2（含结果与参数）' : 'v1（仅报告内容）' },
        { label: '生成时间', value: generatedAt },
        { label: '核查状态', value: run.quality.review?.note ?? '按档案基准输出' },
      ]
    : [
        { label: '专题', value: view.topic },
        { label: '范围', value: view.station },
        { label: '生成时间', value: generatedAt },
      ]

  const claimRows =
    view.rows.length > 0
      ? view.rows.map(([name, value, unit]) => ({
          original: name,
          verdict: value === '—' || /缺测|不足|待核/.test(value + unit) ? '证据不足' : '支持',
          basis: unit || '取自当前研究档案与选定范围',
          rewrite: `${name}：${value}${unit ? `（${unit}）` : ''}`,
        }))
      : run
        ? run.metricDefinitions.map(({ id, name, unit }) => ({
            original: `${name}（${id}）`,
            verdict: means?.[id] == null ? '证据不足' : '支持',
            basis: unit || '档案指标',
            rewrite: run.comparison
              ? `对照 ${fmt(run.comparison.means?.[id])} → 本期 ${fmt(means?.[id])}（差值 ${fmt(run.comparison.delta?.[id])}）`
              : `${fmt(means?.[id])} ${unit}`,
          }))
        : [{ original: view.metric, verdict: '支持', basis: view.source, rewrite: `${view.station} · ${period}` }]

  const detailTable = run?.stations?.length
    ? {
        headers: ['站点', '经验等级 / 关注级别', 'EEI 读数', '气温 / 降水输入', '分区与 NDVI'],
        rows: run.stations.map((s) => {
          const temp = s.inputs.climate?.temp
          const precip = s.inputs.climate?.precip
          return [
            `${s.name}（${s.id}）`,
            `${s.grade} 级 · ${s.riskLevel}`,
            fmt(s.metrics.eei),
            `${temp ? temp.adopted + ' °C' : s.inputs.temp + ' °C'} / ${precip ? precip.adopted + ' mm' : s.inputs.precip + ' mm'}`,
            `${s.zone} · NDVI ${fmt(s.ndvi)}`,
          ]
        }),
      }
    : {
        headers: ['项目', '读数', '单位 / 依据说明'],
        rows: view.rows.length ? view.rows : [[view.topic, view.station, `${period} · ${view.metric}`]],
      }

  const cleanUrl = (() => {
    try {
      const address = new URL(view.url)
      return address.origin + address.pathname + address.search
    } catch {
      return view.url
    }
  })()

  return {
    kicker: '金沙江流域森林生态智能评估 · 视图简报',
    title: `${view.topic} · ${view.station}`,
    subtitle: `${period} · ${view.metric} · 读数取自研究档案`,
    statusLabel: '文字层打印归档',
    statusTone: 'ok',
    conclusion: {
      heading: '一、评估结论',
      kpis,
      paragraphs: summaryParagraphs,
      signMeta,
    },
    claims: {
      heading: '二、逐项核查表',
      note: '按当前筛选范围与研究档案核对各项读数、单位与可用性口径。',
      columns: ['项目', '判定', '依据与单位', '核查说明'],
      rows: claimRows,
    },
    evidence: {
      heading: '三、依据清单',
      note: run?.stations?.length
        ? '列出纳入本次评估的站点读数、气候输入采用值及所属水文子流域。'
        : '列出当前视图摘要条目与对应档案说明。',
      detailTable,
    },
    boundaries: {
      heading: '四、数据与边界',
      bullets: [
        'EEI 生态筛查指数保留 jinsha-legacy-ecology-v1 公式，无固定 100 分上限；经验分级（A/B/C/D）与综合生态风险敏感性维度不同，且尚未经独立地面样本校准。',
        '站点等权均值仅反映有效监测站样本，不代表流域面积加权状态；两期差值不能直接推断长期趋势或因果关系。',
        `处理口径：${view.method}`,
        '复算方式：可导出对应证据包 JSON，按原始输入、参数条件与 SHA-256 摘要哈希跨设备独立复算。',
      ],
      kv: [
        ['数据来源', view.source],
        ...(run
          ? ([
              ['完整运行 ID', run.run.id],
              ['摘要 SHA-256', run.run.sha256],
              ['空间范围框', run.run.parameters.bbox?.join(', ') ?? run.scope.id],
            ] as [string, string][])
          : []),
        ['完整视图链接', cleanUrl],
      ],
      footerLeft: '金沙江流域森林生态智能评估 · 读数取自研究档案',
      footerRight: `生成时间：${generatedAt}`,
    },
  }
}

export async function exportPdf(view: ExportView) {
  const data = buildViewPrintBriefData(view)
  await mountAndPrintBrief(data)
}
