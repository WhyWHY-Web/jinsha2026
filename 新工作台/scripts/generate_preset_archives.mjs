import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assessmentDigest } from '../server/assessment-integrity.ts'
import { verifySaved, inSavedWindow } from '../server/evidence.ts'
import { filterQuery, makeGroups, resampleImpact, selectCells, summarize } from '../server/recovery-common.ts'
import { holdouts } from '../server/recovery-holdouts.ts'
import { createRecoveryStore } from '../server/recovery-store.ts'
import { validationChecks } from '../server/recovery-validation.ts'
import { checkClaims, demoDraft } from '../src/claim-review.ts'
import { initialClaims, rulesOnly } from '../src/claim-state.ts'
import { initialLedger } from '../src/ledger-state.ts'
import { validateState } from '../src/meeting-state.ts'

const rootDir = fileURLToPath(new URL('../', import.meta.url))
const dataDir = join(rootDir, 'data')
const outPath = join(rootDir, 'src', 'data', 'preset-archives.json')

const store = await createRecoveryStore(dataDir, true)
const holdoutData = holdouts(store)
const fixedAt = '2026-12-25T08:00:00.000Z'

function buildDropContext(run) {
  const filter = { status: 'drop' }
  const visible = selectCells(run.cells, filter)
  return {
    view: { page: 'meeting', layer: 'progress', runId: run.info.runId, filter },
    change: () => {},
    catalog: store.catalog,
    info: run.info,
    rows: run.cells,
    visible,
    selected: visible[0],
    totals: summarize(visible),
    frame: run.info.frames.length - 1,
    selection: run.info.runId + '?' + filterQuery(filter),
    switchRun: () => {},
    choose: () => {},
    retry: () => {},
  }
}

async function buildPresetEntry(config) {
  const run = store.run(config.runId)
  const { info, cells } = run
  const filter = {}
  const selected = selectCells(cells, filter)
  const totals = summarize(selected)
  const selection = info.runId + '?' + filterQuery(filter)
  const groups = makeGroups(selected, filter, false, false)

  const checks = validationChecks(store, run)
  const cohort = new Map(selected.map(c => [c.id, c]))
  const alternatives = checks.map(({ rows, controlMonths, ...description }) => {
    const picked = rows.flatMap(([id, impact, decline, status, confirm, possible]) => {
      const c = cohort.get(id)
      return c ? [{ ...c, impact, decline, status, confirm, possible }] : []
    })
    if (controlMonths) {
      const starts = new Map()
      for (const c of picked) {
        const start = controlMonths[c.rainId]
        if (start) starts.set(start, (starts.get(start) ?? 0) + 1)
      }
      description.event = starts.size
        ? [...starts].sort().map(([s, n]) => s + ' 起 ' + n + ' 格').join('、')
        : null
    }
    return { ...description, totals: description.event ? summarize(picked) : null }
  })
  const blocks = [...new Set(selected.map(c => c.rainId))]
    .sort((a, b) => a - b)
    .map(rainId => ({ rainId, totals: summarize(selected.filter(c => c.rainId !== rainId)) }))
  const boundaries = [2400, 2500, 2600].map(boundary => ({
    boundary,
    low: summarize(selectCells(selected, { boundary, altitude: 'low' })),
    high: summarize(selectCells(selected, { boundary, altitude: 'high' })),
  }))

  const view = { page: 'meeting', layer: 'progress', runId: info.runId, filter }
  const source = `https://whywhy-web.github.io/jinsha2026/?board=study&scene=dashboard&mode=recovery&pane=meeting&layer=progress&runId=${info.runId}`
  const bundle = {
    runId: info.runId,
    selection,
    filter,
    cells: selected,
    info,
    totals,
    groups,
    view,
    source,
    validation: {
      alternatives,
      blocks,
      boundaries,
      impactRange: resampleImpact(selected),
    },
    holdouts: holdoutData,
  }
  const digest = await assessmentDigest(bundle)
  const packet = { ...bundle, digest }
  const savedRun = {
    schema: 'jinsha-evidence-v1',
    kind: 'recovery',
    id: digest,
    title: config.title,
    savedAt: fixedAt,
    viewUrl: source,
    packet,
  }

  const validRun = inSavedWindow(savedRun) && (await verifySaved(savedRun))
  if (!validRun) {
    throw new Error(`Preset run failed verifySaved: ${config.runId}`)
  }

  // Build adjudicated meetingSeed matching Meeting.tsx's batch key (`${runId}?status=drop`)
  const dropCx = buildDropContext(run)
  const baseClaims = initialClaims(dropCx)
  const rows = checkClaims(dropCx, config.draft, rulesOnly).map((row, idx) => {
    const decision = row.suggestion ? '接受建议' : '驳回'
    const reason = config.reasons[idx] ?? '已核对逐期林格读数与缺测记录，按证据口径处置。'
    return {
      ...row,
      decision,
      reason,
      replacement: '',
      reviewer: '演示复核',
      decidedAt: fixedAt,
    }
  })

  const meetingSeed = {
    revision: 1,
    ledger: initialLedger(dropCx),
    claims: {
      ...baseClaims,
      draft: config.draft,
      reviewer: '演示复核',
      checkedAt: fixedAt,
      rows,
    },
    signer: '',
    recipient: '',
    issued: '',
  }

  validateState(dropCx, meetingSeed, true)

  const adjudicatedCount = meetingSeed.claims.rows.filter(r => r.decidedAt).length
  const totalClauses = meetingSeed.claims.rows.length
  const adjudicationLabel = `${adjudicatedCount}/${totalClauses} 已裁决`

  return {
    run: savedRun,
    presetBadge: '示例记录，可删除',
    ...(config.replacementSlot ? { replacementSlot: true } : {}),
    adjudicationLabel,
    meetingSeed,
  }
}

const entries = await Promise.all([
  buildPresetEntry({
    runId: '14bd85748b407ac0b91c13b462f01f43',
    title: '石鼓南侧 · 2021-11→2022-01 · 9 格 · 4/4 已裁决 · 2026-12-25',
    draft: demoDraft,
    replacementSlot: false,
    reasons: [
      '已核对研究范围与 165 个可判林格分母，按持续下降批口径采纳改写建议。',
      '连续两期达线仅支持首次达线（其中 R16C11、R16C12 后续回落），不能表述为完全恢复。',
      '4 格因随访 MODIS 子格未过质控导致缺测未定，缺测不能判为持续退化。',
      '当前试验仅显示同期植被偏差，无独立因果对照与现场灾损认定，不能归因。',
    ],
  }),
  buildPresetEntry({
    runId: '0dec606048239fe0df1bb6f704895461',
    title: '盐源样区 · 2021-11→2022-01 · 4 格 · 2/2 已裁决 · 2026-12-25',
    draft: '2格已经完全恢复，2格仍在退化。',
    replacementSlot: true,
    reasons: [
      '已核对盐源样区 4 格持续下降批，2 格首次达线但不能表述为完全恢复。',
      '已核对盐源样区 2 格随访缺测记录，缺测暂无法判定，不能判为仍在退化。',
    ],
  }),
])

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(entries, null, 2) + '\n', 'utf8')

for (const entry of entries) {
  const { info, totals } = entry.run.packet
  console.log(
    `Verified preset: ${entry.run.title} | runId=${info.runId} | id=${entry.run.id.slice(0, 12)} | included=${totals.included}, judged=${totals.judged}, declined=${totals.declined}, confirmed=${totals.confirmed}, unknown=${totals.statuses.unknown} | ${entry.adjudicationLabel}${entry.replacementSlot ? ' [replacementSlot]' : ''}`
  )
}
console.log(`Wrote ${entries.length} verified presets to ${outPath}`)
