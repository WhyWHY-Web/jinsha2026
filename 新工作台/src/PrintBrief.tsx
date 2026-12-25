import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import './print-brief.css'
import printBriefCss from './print-brief.css?inline'

export interface PrintBriefKpi {
  label: string
  value: string
  tone?: 'accent' | 'warn'
}

export interface PrintBriefClaimRow {
  original: string
  verdict: string
  basis: string
  rewrite: string
  aiTag?: string
}

export interface PrintBriefTable {
  headers: string[]
  rows: string[][]
}

export interface PrintBriefData {
  kicker: string
  title: string
  subtitle: string
  statusLabel: string
  statusTone?: 'ok' | 'warn'
  conclusion: {
    heading: string
    kpis: PrintBriefKpi[]
    paragraphs: string[]
    signMeta: { label: string; value: string }[]
  }
  claims: {
    heading: string
    note?: string
    columns: [string, string, string, string]
    rows: PrintBriefClaimRow[]
  }
  evidence: {
    heading: string
    note?: string
    summaryTable?: PrintBriefTable
    detailTable: PrintBriefTable
  }
  boundaries: {
    heading: string
    bullets: string[]
    kv: [string, string][]
    footerLeft: string
    footerRight: string
  }
}

function resolveFontHref(filename: string, fontBaseHref?: string): string {
  if (fontBaseHref) {
    return fontBaseHref.replace(/\/?$/, '/') + filename
  }
  try {
    const base = new URL(import.meta.env.BASE_URL || '/', window.location.href)
    return new URL('fonts/' + filename, base).href
  } catch {
    return '/fonts/' + filename
  }
}

function fontFaceCss(fontBaseHref?: string): string {
  const regular = resolveFontHref('NotoSansSC-Regular.woff2', fontBaseHref)
  const bold = resolveFontHref('NotoSansSC-Bold.woff2', fontBaseHref)
  return [
    `@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:400;font-display:block;src:url("${regular}") format("woff2");}`,
    `@font-face{font-family:"Noto Sans SC";font-style:normal;font-weight:700;font-display:block;src:url("${bold}") format("woff2");}`,
  ].join('\n')
}

export async function ensurePrintFontFaces(): Promise<void> {
  if (typeof document === 'undefined') return
  const styleId = 'jinsha-print-font-faces'
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style')
    style.id = styleId
    style.textContent = fontFaceCss()
    document.head.appendChild(style)
  }
  if ('fonts' in document) {
    await Promise.allSettled([
      document.fonts.load('400 10pt "Noto Sans SC"', '金沙江石鼓165'),
      document.fonts.load('700 10pt "Noto Sans SC"', '金沙江石鼓165'),
      document.fonts.ready,
    ])
  }
}

function PrintBriefContent({ data, preview = false }: { data: PrintBriefData; preview?: boolean }) {
  return (
    <article
      className="print-brief-root"
      data-preview={preview ? 'true' : undefined}
      aria-label={data.title}
    >
      <header className="pb-header">
        <div>
          <p className="pb-kicker">{data.kicker}</p>
          <h1 className="pb-title">{data.title}</h1>
          <p className="pb-subtitle">{data.subtitle}</p>
        </div>
        <span className="pb-status-pill" data-tone={data.statusTone ?? 'ok'}>
          {data.statusLabel}
        </span>
      </header>

      <section className="pb-block" aria-labelledby="pb-block-1">
        <h2 id="pb-block-1" className="pb-block-title">{data.conclusion.heading}</h2>
        {data.conclusion.kpis.length > 0 && (
          <div className="pb-kpis">
            {data.conclusion.kpis.map((item) => (
              <div key={item.label} className="pb-kpi" data-tone={item.tone}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="pb-summary-box">
          {data.conclusion.paragraphs.map((text, idx) => (
            <p key={idx}>{text}</p>
          ))}
        </div>
        {data.conclusion.signMeta.length > 0 && (
          <div className="pb-sign-grid">
            {data.conclusion.signMeta.map((item) => (
              <div key={item.label} className="pb-sign-item">
                <span>{item.label}：</span>
                <b>{item.value}</b>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="pb-block" aria-labelledby="pb-block-2">
        <h2 id="pb-block-2" className="pb-block-title">{data.claims.heading}</h2>
        {data.claims.note && <p className="pb-note">{data.claims.note}</p>}
        <table className="pb-table">
          <thead>
            <tr>
              {data.claims.columns.map((col, idx) => (
                <th key={idx}>{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.claims.rows.map((row, idx) => (
              <tr key={idx}>
                <td>{row.original}</td>
                <td>
                  <span className="pb-verdict" data-verdict={row.verdict}>
                    {row.verdict}
                  </span>
                </td>
                <td>{row.basis}</td>
                <td>
                  {row.aiTag && <span className="pb-ai-tag">{row.aiTag}</span>}
                  {row.rewrite}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="pb-block" aria-labelledby="pb-block-3">
        <h2 id="pb-block-3" className="pb-block-title">{data.evidence.heading}</h2>
        {data.evidence.note && <p className="pb-note">{data.evidence.note}</p>}
        {data.evidence.summaryTable && data.evidence.summaryTable.rows.length > 0 && (
          <table className="pb-table">
            <thead>
              <tr>
                {data.evidence.summaryTable.headers.map((header, idx) => (
                  <th key={idx}>{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.evidence.summaryTable.rows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {cells.map((cell, cIdx) => (
                    <td key={cIdx}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <table className="pb-table">
          <thead>
            <tr>
              {data.evidence.detailTable.headers.map((header, idx) => (
                <th key={idx}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.evidence.detailTable.rows.map((cells, rIdx) => (
              <tr key={rIdx}>
                {cells.map((cell, cIdx) => (
                  <td key={cIdx}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="pb-block" aria-labelledby="pb-block-4">
        <h2 id="pb-block-4" className="pb-block-title">{data.boundaries.heading}</h2>
        <ul className="pb-meta-list">
          {data.boundaries.bullets.map((bullet, idx) => (
            <li key={idx}>{bullet}</li>
          ))}
        </ul>
        <dl className="pb-kv-grid">
          {data.boundaries.kv.map(([label, val]) => (
            <div key={label} style={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
        <footer className="pb-footer-sign">
          <span>{data.boundaries.footerLeft}</span>
          <span>{data.boundaries.footerRight}</span>
        </footer>
      </section>
    </article>
  )
}

export function PrintBrief({ data, preview = false }: { data: PrintBriefData; preview?: boolean }) {
  if (typeof document === 'undefined') return null
  return createPortal(<PrintBriefContent data={data} preview={preview} />, document.body)
}

function escapeHtml(text: string): string {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function renderPrintBriefHtml(data: PrintBriefData, fontBaseHref?: string): string {
  const kpisHtml = data.conclusion.kpis
    .map(
      (k) =>
        `<div class="pb-kpi"${k.tone ? ` data-tone="${escapeHtml(k.tone)}"` : ''}><span>${escapeHtml(k.label)}</span><strong>${escapeHtml(k.value)}</strong></div>`,
    )
    .join('')
  const paragraphsHtml = data.conclusion.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  const signMetaHtml = data.conclusion.signMeta
    .map((m) => `<div class="pb-sign-item"><span>${escapeHtml(m.label)}：</span><b>${escapeHtml(m.value)}</b></div>`)
    .join('')
  const claimRowsHtml = data.claims.rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.original)}</td><td><span class="pb-verdict" data-verdict="${escapeHtml(r.verdict)}">${escapeHtml(r.verdict)}</span></td><td>${escapeHtml(r.basis)}</td><td>${r.aiTag ? `<span class="pb-ai-tag">${escapeHtml(r.aiTag)}</span>` : ''}${escapeHtml(r.rewrite)}</td></tr>`,
    )
    .join('')
  const tableHtml = (t: PrintBriefTable) =>
    `<table class="pb-table"><thead><tr>${t.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const bulletsHtml = data.boundaries.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')
  const kvHtml = data.boundaries.kv
    .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
    .join('')

  return `<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(data.title)} · 打印归档简报</title>
<style>
${fontFaceCss(fontBaseHref)}
${printBriefCss}
body{margin:0;background:#eef2f1;color:#172326;font-family:"Noto Sans SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif;}
@media print{body{background:#ffffff;}}
</style>
</head>
<body>
<article class="print-brief-root" data-preview="true" aria-label="${escapeHtml(data.title)}">
  <header class="pb-header">
    <div>
      <p class="pb-kicker">${escapeHtml(data.kicker)}</p>
      <h1 class="pb-title">${escapeHtml(data.title)}</h1>
      <p class="pb-subtitle">${escapeHtml(data.subtitle)}</p>
    </div>
    <span class="pb-status-pill" data-tone="${escapeHtml(data.statusTone ?? 'ok')}">${escapeHtml(data.statusLabel)}</span>
  </header>
  <section class="pb-block">
    <h2 class="pb-block-title">${escapeHtml(data.conclusion.heading)}</h2>
    ${kpisHtml ? `<div class="pb-kpis">${kpisHtml}</div>` : ''}
    <div class="pb-summary-box">${paragraphsHtml}</div>
    ${signMetaHtml ? `<div class="pb-sign-grid">${signMetaHtml}</div>` : ''}
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">${escapeHtml(data.claims.heading)}</h2>
    ${data.claims.note ? `<p class="pb-note">${escapeHtml(data.claims.note)}</p>` : ''}
    <table class="pb-table">
      <thead><tr>${data.claims.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
      <tbody>${claimRowsHtml}</tbody>
    </table>
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">${escapeHtml(data.evidence.heading)}</h2>
    ${data.evidence.note ? `<p class="pb-note">${escapeHtml(data.evidence.note)}</p>` : ''}
    ${data.evidence.summaryTable && data.evidence.summaryTable.rows.length ? tableHtml(data.evidence.summaryTable) : ''}
    ${tableHtml(data.evidence.detailTable)}
  </section>
  <section class="pb-block">
    <h2 class="pb-block-title">${escapeHtml(data.boundaries.heading)}</h2>
    <ul class="pb-meta-list">${bulletsHtml}</ul>
    <dl class="pb-kv-grid">${kvHtml}</dl>
    <footer class="pb-footer-sign">
      <span>${escapeHtml(data.boundaries.footerLeft)}</span>
      <span>${escapeHtml(data.boundaries.footerRight)}</span>
    </footer>
  </section>
</article>
</body>
</html>`
}

let activePortalHost: HTMLElement | null = null
let activePortalRoot: Root | null = null

export async function mountAndPrintBrief(data: PrintBriefData): Promise<void> {
  if (typeof document === 'undefined') return
  if (activePortalRoot) {
    activePortalRoot.unmount()
    activePortalRoot = null
  }
  if (activePortalHost) {
    activePortalHost.remove()
    activePortalHost = null
  }

  const host = document.createElement('div')
  host.setAttribute('data-print-brief-host', 'true')
  document.body.appendChild(host)
  const root = createRoot(host)
  activePortalHost = host
  activePortalRoot = root
  root.render(<PrintBrief data={data} />)

  await ensurePrintFontFaces()
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup)
    if (activePortalRoot === root) {
      root.unmount()
      host.remove()
      activePortalRoot = null
      activePortalHost = null
    }
  }
  window.addEventListener('afterprint', cleanup, { once: true })
  window.setTimeout(cleanup, 60_000)
  window.print()
}

export function PrintBriefPage() {
  const [brief, setBrief] = useState<PrintBriefData | null>(null)
  const [status, setStatus] = useState('正在载入打印归档简报…')

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const params = new URLSearchParams(window.location.search)
        const [{ readRecovery, root, path }, { patrolRun, meetingView }, { scoped, startMeeting }, { buildMeetingPrintBriefData }, { demoDraft }] =
          await Promise.all([
            import('./recovery-data.ts'),
            import('./recovery-view.ts'),
            import('./meeting-state.ts'),
            import('./meeting-pdf.ts'),
            import('./claim-state.ts'),
          ])
        const runId = params.get('runId') || patrolRun
        const [catalog, info, list] = await Promise.all([
          readRecovery<import('../server/recovery-types.ts').Catalog>('/api/recovery/catalog'),
          readRecovery<import('../server/recovery-types.ts').RunInfo>(root(runId)),
          readRecovery<import('./recovery-data.ts').GridList>(path(runId) + 'cells?limit=500'),
        ])
        const baseCx: import('./recovery-data.ts').Context = {
          info,
          rows: list.cells,
          visible: list.cells,
          selected: undefined,
          totals: info.totals,
          catalog,
          view: meetingView(runId),
          selection: runId + '?status=drop',
          frame: info.frames.length - 1,
          switchRun: () => {},
          choose: () => {},
          change: () => {},
          retry: () => {},
        }
        const batch = scoped(baseCx, { status: 'drop' })
        const meeting = startMeeting(batch)
        const data = buildMeetingPrintBriefData(batch, {
          ...meeting,
          text: demoDraft,
        })
        await ensurePrintFontFaces()
        if (!active) return
        setBrief(data)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            document.documentElement.dataset.printBriefReady = '1'
          }),
        )
      } catch (e) {
        if (active) setStatus(e instanceof Error ? e.message : '无法加载简报资料，请刷新重试。')
      }
    })()
    return () => {
      active = false
    }
  }, [])

  if (!brief) {
    return (
      <main className="print-brief-root" data-preview="true">
        <p>{status}</p>
      </main>
    )
  }
  return <PrintBrief data={brief} preview />
}
