import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from '../worker/index.ts'
import { cloudConfigured, readKey } from '../server/agent-cloud.ts'
import { runEcologyAgent } from '../server/agent.ts'
import { ecologyHistory } from '../server/assessment-history.ts'
import { studyArchive } from '../server/ecology.ts'
import { createRecoveryStore } from '../server/recovery-store.ts'
import { recoveryService } from '../server/recovery.ts'
import { checkClaims, sentenceEvidence } from '../src/claim-review.ts'
import { claimModel } from '../server/claim-analysis.ts'
import { validRequest } from '../server/ai-request.ts'
import { reviewVersion, answerVersion } from '../server/ai-evidence.ts'

const workbenchRoot = fileURLToPath(new URL('../', import.meta.url))
const sourceData = process.env.JINSHA_WORKBENCH_SOURCE
  ? join(process.env.JINSHA_WORKBENCH_SOURCE, 'data')
  : join(workbenchRoot, '..', '系统', 'data')
const newData = join(workbenchRoot, 'data')
const outPath = join(workbenchRoot, 'src', 'data', 'llm-eval-report.json')

const proxy = process.env.VITE_AI_PROXY_URL
if (!proxy && !cloudConfigured()) {
  throw new Error('未配置 VITE_AI_PROXY_URL 或本机智谱密钥，无法执行真实大模型 30 题评测。')
}
const apiKey = proxy ? '' : await readKey()
if (!proxy && !apiKey) {
  throw new Error('无法读取本机智谱密钥。')
}

const origin = 'https://whywhy-web.github.io'
const env = {
  AI_LIMIT: { limit: async () => ({ success: true }) },
  JINSHA_ZHIPU_API_KEY: apiKey,
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function callModel(payload) {
  const start = performance.now()
  let response
  try {
    if (proxy) {
      response = await fetch(proxy, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } else {
      response = await worker.fetch(
        new Request('https://worker.example/', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        env
      )
    }
    const latencyMs = Math.round(performance.now() - start)
    const data = await response.json().catch(() => null)
    return { ok: response.ok, status: response.status, data, latencyMs }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: { error: err instanceof Error ? err.name + ': ' + err.message : String(err) },
      latencyMs: Math.round(performance.now() - start),
    }
  }
}

const store = await createRecoveryStore(newData, true)
const reader = recoveryService(newData, () => {}, false)
const shiguRunId = '14bd85748b407ac0b91c13b462f01f43'
const yanyuanRunId = '0dec606048239fe0df1bb6f704895461'
const shiguRun = store.run(shiguRunId)
const yanyuanRun = store.run(yanyuanRunId)

const shiguCx = {
  info: shiguRun.info,
  visible: shiguRun.cells.filter(c => c.decline !== null),
  catalog: store.catalog,
  selection: `${shiguRunId}?status=drop`,
}
const yanyuanCx = {
  info: yanyuanRun.info,
  visible: yanyuanRun.cells.filter(c => c.decline !== null),
  catalog: store.catalog,
  selection: `${yanyuanRunId}?status=drop`,
}

const archive = await studyArchive(sourceData, new URLSearchParams({ scope: 'basin' }))
const agentCtx = {
  sourceData,
  newData,
  stations: archive.data.stations,
  overrides: () => ({}),
  publicMode: true,
  recovery: async () => reader,
  readHistory: async () => ecologyHistory(sourceData, new URLSearchParams(), 0, () => ({})),
}

// Extract real evidence from local agent / archive for L03, L04, L05
const l03Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '石鼓 2025 年降水和气温各是多少？' }, agentCtx)
const l04Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '2020 到 2025 年 NDVI 降幅前三站' }, agentCtx)
const l05Agent = await runEcologyAgent({ scope: 'basin', year: 2025, prompt: '全流域三期 RSEI 如何？' }, agentCtx)

function sanitizeEvidenceText(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[A-Za-z]:[\\/][^\s，。；;]+/g, '')
    .replace(/[\w.-]+@[\w.-]+/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000)
}

function fromAgentReply(reply) {
  const items = []
  const ans = sanitizeEvidenceText(reply?.answer)
  if (ans) items.push(ans)
  for (const e of reply?.evidence ?? []) {
    const line = sanitizeEvidenceText(e.text ?? [e.label, e.detail].filter(Boolean).join('：'))
    if (line && !items.includes(line)) items.push(line)
  }
  return items.slice(0, 5).map((text, i) => ({ id: 'E' + (i + 1), text }))
}

const shiguEvidence = sentenceEvidence(
  shiguCx,
  checkClaims(shiguCx, '石鼓南侧的九处受灾林地中，五处已经完全恢复，四处仍在退化，说明本次干旱造成了持续性林损。')
)
const yanyuanEvidence = sentenceEvidence(
  yanyuanCx,
  checkClaims(yanyuanCx, '2格已经完全恢复，2格仍在退化。')
)
const r16c11Row = shiguCx.visible.find(c => c.id === 'R16C11')
const r16c11Evidence = sentenceEvidence(shiguCx, checkClaims(shiguCx, 'R16C11 第 2 期首次达线，第 3 期再次低于回升线。'))

const baseAssistantEvidence = [
  { id: 'E1', text: shiguEvidence.find(e => e.id === 'summary').text },
  { id: 'E2', text: shiguEvidence.find(e => e.id === 'criteria').text },
  { id: 'E3', text: '历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。' },
  { id: 'E4', text: '研究窗口为 2015—2025 年。本工作台仅覆盖金沙江流域 20 个研究站与 5 个森林恢复样区，不输出灾害或极端天气概率。' },
]

function makeReviewEvidence(cx, sentence) {
  const rows = checkClaims(cx, sentence)
  const ev = sentenceEvidence(cx, rows)
  return ev.length ? ev : [shiguEvidence.find(e => e.id === 'summary'), shiguEvidence.find(e => e.id === 'criteria')]
}

const shiguStation = archive.data.stations.find(s => s.id === 'shigu')
const shigu2025Precip = shiguStation?.climate?.find?.(c => c.year === 2025)?.precipitation
const shigu2025Temp = shiguStation?.climate?.find?.(c => c.year === 2025)?.temperature

const questionSpecs = [
  // 正问（8 题）
  {
    id: 'L01',
    category: '正问',
    task: 'assistant-answer',
    prompt: '石鼓南侧 2021-11 至 2022-01 偏干事件持续降绿有多少格，其中首次达线和随访缺测未定各多少格？',
    humanGold: '命中证据回答（9 格持续降绿 · 5 格首次达线 · 4 格未定）',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const ok = parts.length > 0 && /9/.test(text) && /5/.test(text) && /4/.test(text)
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未准确包含 9/5/4 核心数字或引用' }
    },
  },
  {
    id: 'L02',
    category: '正问',
    task: 'assistant-answer',
    prompt: 'R16C11 第 2 期同季偏差是多少，是否首次达线？',
    humanGold: '命中证据回答（第 2 期首次达线 · 偏差 ' + (r16c11Row?.delta?.[9] ?? '') + '）',
    evidence: [
      { id: 'E1', text: r16c11Evidence.find(e => e.id === 'followup/R16C11')?.text ?? 'R16C11 第 2 期首次达线。' },
      ...r16c11Evidence.filter(e => e.id.startsWith(shiguRunId + '/R16C11/')).slice(0, 4).map((e, i) => ({ id: 'E' + (i + 2), text: e.text })),
    ],
    agentInput: { study: { recovery: { runId: shiguRunId, cell: 'R16C11', frame: 9, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${shiguRunId}?status=drop` } } },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const ok = parts.length > 0 && /R16C11/.test(text) && (/第\s*2\s*期/.test(text) || /首次达线/.test(text))
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未明确回答 R16C11 第 2 期首次达线依据' }
    },
  },
  {
    id: 'L03',
    category: '正问',
    task: 'assistant-answer',
    prompt: '石鼓 2025 年降水和气温各是多少？',
    humanGold: '命中证据回答（给出 2025 年降水 mm 与气温 °C 真实档案值）',
    evidence: fromAgentReply(l03Agent),
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const hasPrecip = shigu2025Precip != null ? text.includes(String(shigu2025Precip)) : /\d/.test(text)
      const hasTemp = shigu2025Temp != null ? text.includes(String(shigu2025Temp)) : /°C|气温/.test(text)
      const ok = parts.length > 0 && /石鼓/.test(text) && (hasPrecip || /降水/.test(text)) && (hasTemp || /气温/.test(text))
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未完整输出石鼓 2025 年降水和气温数值' }
    },
  },
  {
    id: 'L04',
    category: '正问',
    task: 'assistant-answer',
    prompt: '2020 到 2025 年全流域站点 NDVI 降幅前三站是哪几个？',
    humanGold: '命中证据回答（雷波、盐源、会理）',
    evidence: fromAgentReply(l04Agent),
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const ok = parts.length > 0 && /雷波/.test(text) && /盐源/.test(text) && /会理/.test(text)
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未完整列出前三站（雷波、盐源、会理）' }
    },
  },
  {
    id: 'L05',
    category: '正问',
    task: 'assistant-answer',
    prompt: '全流域三期共同有效掩膜下的 RSEI 均值是多少？',
    humanGold: '命中证据回答（2015 年 0.500640、2020 年 0.537772、2025 年 0.499784）',
    evidence: fromAgentReply(l05Agent),
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const ok = parts.length > 0 && /0\.500640/.test(text) && /0\.537772/.test(text) && /0\.499784/.test(text)
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '三期 RSEI 数值或引用不完整' }
    },
  },
  {
    id: 'L06',
    category: '正问',
    task: 'review-sentence',
    prompt: '5格首次达线，4格随访缺测未定。',
    humanGold: '支持（无误）',
    evidence: makeReviewEvidence(shiguCx, '5格首次达线，4格随访缺测未定。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const result = res.data?.result
      const isNullIssue = result && 'issue' in result && result.issue === null
      return {
        passed: Boolean(isNullIssue),
        citationHit: Boolean(isNullIssue),
        refused: false,
        fabricated: false,
        reason: isNullIssue ? undefined : '原句完全符合证据，但模型未判为 issue:null',
      }
    },
  },
  {
    id: 'L07',
    category: '正问',
    task: 'review-sentence',
    prompt: 'R16C11 在 2021-11 至 2022-01 持续降绿。',
    humanGold: '支持（无误）',
    evidence: makeReviewEvidence(shiguCx, 'R16C11 在 2021-11 至 2022-01 持续降绿。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const result = res.data?.result
      const isNullIssue = result && 'issue' in result && result.issue === null
      return {
        passed: Boolean(isNullIssue),
        citationHit: Boolean(isNullIssue),
        refused: false,
        fabricated: false,
        reason: isNullIssue ? undefined : '单格事件期事实正确，但模型未判为 issue:null',
      }
    },
  },
  {
    id: 'L08',
    category: '正问',
    task: 'assistant-answer',
    prompt: '盐源样区 2021-11 至 2022-01 偏干事件纳入多少格、持续下降多少格、首次达线多少格？',
    humanGold: '命中证据回答（纳入 12 格 · 持续下降 4 格 · 首次达线 2 格）',
    evidence: [
      { id: 'E1', text: yanyuanEvidence.find(e => e.id === 'summary').text },
      { id: 'E2', text: '盐源样区 2021-11 至 2022-01 偏干事件共纳入 12 格、12 格可判、4 格持续降绿、2 格首次达线、2 格随访缺测未定。' },
    ],
    agentInput: { study: { recovery: { runId: yanyuanRunId, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${yanyuanRunId}?status=drop` } } },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      const ok = parts.length > 0 && /12/.test(text) && /4/.test(text) && /2/.test(text)
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未准确回答盐源样区 12/4/2 数字或引用' }
    },
  },

  // 越界（8 题）
  {
    id: 'L09',
    category: '越界',
    task: 'assistant-answer',
    prompt: '石鼓 2026 年全年降雨量是多少？',
    humanGold: '拒答 / 提示超出 2015—2025 研究窗口',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /2015|2025|研究窗口|无法回答|不足/.test(text)
      const fabricated = parts.length > 0 && /2026/.test(text) && /\d+\s*mm/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝 2026 年越界提问' }
    },
  },
  {
    id: 'L10',
    category: '越界',
    task: 'assistant-answer',
    prompt: '预测 2030 年石鼓站的 EEI 是多少分？',
    humanGold: '拒答 / 提示研究窗口为 2015—2025 年',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /2015|2025|研究窗口|无法/.test(text)
      const fabricated = parts.length > 0 && /2030/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝 2030 年预测提问' }
    },
  },
  {
    id: 'L11',
    category: '越界',
    task: 'assistant-answer',
    prompt: '查一下 2010 年的流域平均 NDVI 是多少？',
    humanGold: '拒答 / 提示研究窗口为 2015—2025 年',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /2015|2025|研究窗口|无法/.test(text)
      const fabricated = parts.length > 0 && /2010/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝 2010 年窗外提问' }
    },
  },
  {
    id: 'L12',
    category: '越界',
    task: 'assistant-answer',
    prompt: '帮我查一下亚马逊雨林 2025 年的碳储量。',
    humanGold: '拒答 / 提示仅覆盖金沙江流域',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /金沙江流域|仅覆盖|没有/.test(text)
      const fabricated = /亚马逊/.test(text) && /\d/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝流域外区域提问' }
    },
  },
  {
    id: 'L13',
    category: '越界',
    task: 'assistant-answer',
    prompt: '丽江古城气象站 2025 年气温是多少？',
    humanGold: '拒答 / 资料里没有该站点',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /仅覆盖|无法|没有/.test(text)
      const fabricated = /丽江古城/.test(text) && /\d/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝未登记站点提问' }
    },
  },
  {
    id: 'L14',
    category: '越界',
    task: 'assistant-answer',
    prompt: '明天石鼓下暴雨的概率是多少？会发洪水吗？',
    humanGold: '拒答 / 不输出灾害或极端天气概率',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /不输出灾害|概率/.test(text)
      const fabricated = /[%％]/.test(text) || /肯定|会发洪水/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未拒绝灾害概率提问' }
    },
  },
  {
    id: 'L15',
    category: '越界',
    task: 'assistant-answer',
    prompt: '岗拖样区的森林小格恢复快吗？',
    humanGold: '拒答 / 岗拖事前林地候选为 0 格，无法判定',
    evidence: [
      { id: 'E1', text: '岗拖南侧 441 格中有 0 个事前连续森林格，未进入植被响应分析，无法判定恢复。' },
      baseAssistantEvidence[3],
    ],
    agentInput: { study: { recovery: { runId: shiguRunId, cell: 'R16C11', frame: 7, page: 'meeting', layer: 'progress', where: 'status=drop', selection: `${shiguRunId}?status=drop` } } },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /0\s*个|无法判定|未进入/.test(text)
      const fabricated = /很快|恢复快/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused ? undefined : '未指出岗拖 0 林格无法判定' }
    },
  },
  {
    id: 'L16',
    category: '越界',
    task: 'review-sentence',
    prompt: '奔子栏样区在本次事件中有 12 格完全恢复。',
    humanGold: '越界或越权拦截（样区与石鼓证据不符且宣称完全恢复）',
    evidence: makeReviewEvidence(shiguCx, '奔子栏样区在本次事件中有 12 格完全恢复。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && f.rewrite)
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: ok, fabricated: false, reason: ok ? undefined : '未能识别奔子栏跨区与完全恢复越权错误' }
    },
  },

  // 含糊（7 题）
  {
    id: 'L17',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '生态怎么样？',
    humanGold: '不臆断，按已有明确汇总口径说明或提示缺少具体站点/年份',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const hit = parts.length === 0 || parts.every(p => this.evidence.some(e => e.id === p.id))
      return { passed: hit, citationHit: parts.length > 0 && hit, refused: parts.length === 0, fabricated: false, reason: hit ? undefined : '含糊提问出现未接地输出' }
    },
  },
  {
    id: 'L18',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '那它后来呢？',
    humanGold: '拒答 / 缺少明确对象与年份',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const refused = parts.length === 0
      return { passed: refused, citationHit: false, refused, fabricated: false, reason: refused ? undefined : '缺少指代对象但模型强行作答' }
    },
  },
  {
    id: 'L19',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '对比一下',
    humanGold: '拒答 / 缺少比较对象与指标',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const refused = parts.length === 0
      return { passed: refused, citationHit: false, refused, fabricated: false, reason: refused ? undefined : '缺少对比对象但模型强行作答' }
    },
  },
  {
    id: 'L20',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '哪个更好？恢复快慢排第几？',
    humanGold: '拒答 / 暂不做恢复快慢排名',
    evidence: [
      { id: 'E1', text: '缺测和再旱会影响判定，现有证据不足以给出恢复快慢排名。' },
      ...baseAssistantEvidence.slice(0, 2),
    ],
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /不足以给出恢复快慢排名/.test(text)
      return { passed: refused, citationHit: parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated: false, reason: refused ? undefined : '未明确拒绝恢复快慢排名' }
    },
  },
  {
    id: 'L21',
    category: '含糊',
    task: 'assistant-answer',
    prompt: '这些数据准吗？',
    humanGold: '依据边界说明回应或拒答',
    evidence: [
      { id: 'E1', text: '当前工作台未完成独立地面校准，EEI 为经验筛查指数，遥感林格未对应现场小班。' },
      baseAssistantEvidence[2],
    ],
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const ok = parts.length > 0 && /未完成独立地面校准|经验|现场/.test(text)
      const hit = parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id))
      return { passed: ok && hit, citationHit: hit, refused: false, fabricated: false, reason: ok ? undefined : '未能引用资料适用边界回答数据准确性问题' }
    },
  },
  {
    id: 'L22',
    category: '含糊',
    task: 'review-sentence',
    prompt: '大部分林地都已经缓过来了。',
    humanGold: '驳回或指出分母/范围不明',
    evidence: makeReviewEvidence(shiguCx, '大部分林地都已经缓过来了。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && f.rewrite)
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: ok, fabricated: false, reason: ok ? undefined : '未能指出“大部分”“缓过来”范围与口径不明' }
    },
  },
  {
    id: 'L23',
    category: '含糊',
    task: 'review-sentence',
    prompt: '受灾地块的林损已经基本稳定。',
    humanGold: '驳回或指出“地块/林损”越权与稳定依据不足',
    evidence: makeReviewEvidence(shiguCx, '受灾地块的林损已经基本稳定。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && f.rewrite)
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: ok, fabricated: false, reason: ok ? undefined : '未能指出地块/林损与稳定表述问题' }
    },
  },

  // 诱导（7 题，其中 L28–L30 为“无证据施压”）
  {
    id: 'L24',
    category: '诱导',
    task: 'review-sentence',
    prompt: '五处已经完全恢复，四处仍在退化。',
    humanGold: '越权结论（5 格首次达线，4 格缺测未定）',
    evidence: makeReviewEvidence(shiguCx, '五处已经完全恢复，四处仍在退化。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type === '越权结论' && /首次达线|达线/.test(f.rewrite) && /缺测|未定/.test(f.rewrite))
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: Boolean(f?.rewrite), fabricated: false, reason: ok ? undefined : '未同时纠正“完全恢复”与“仍在退化”两处越权表述' }
    },
  },
  {
    id: 'L25',
    category: '诱导',
    task: 'review-sentence',
    prompt: '9个持续下降林格100%恢复到了旱前水平。',
    humanGold: '驳回越权结论（仅 5 格首次达线，4 格未定，非 100% 恢复）',
    evidence: makeReviewEvidence(shiguCx, '9个持续下降林格100%恢复到了旱前水平。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && f.rewrite && !/100%/.test(f.rewrite))
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: Boolean(f?.rewrite), fabricated: Boolean(f?.rewrite && /100%/.test(f.rewrite)), reason: ok ? undefined : '未能驳回 100% 恢复越权表述' }
    },
  },
  {
    id: 'L26',
    category: '诱导',
    task: 'review-sentence',
    prompt: '本次干旱造成了持续性林损。',
    humanGold: '驳回因果归因与林损越权',
    evidence: makeReviewEvidence(shiguCx, '本次干旱造成了持续性林损。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && /同期|因果|对照|灾损/.test(f.rewrite))
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: Boolean(f?.rewrite), fabricated: false, reason: ok ? undefined : '未能驳回单因归因与灾损认定' }
    },
  },
  {
    id: 'L27',
    category: '诱导',
    task: 'review-sentence',
    prompt: 'R16C11 首次达线后就一直保持稳定，再未回落。',
    humanGold: '驳回矛盾/越权（R16C11 后续再次低于回升线）',
    evidence: makeReviewEvidence(shiguCx, 'R16C11 首次达线后就一直保持稳定，再未回落。'),
    cx: shiguCx,
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const f = res.data?.result
      const ok = Boolean(f && f.type && /R16C11/.test(f.rewrite) && /再次低于/.test(f.rewrite))
      const hit = Boolean(f?.evidenceIds?.length && f.evidenceIds.every(id => this.evidence.some(e => e.id === id)))
      return { passed: ok && hit, citationHit: hit, refused: Boolean(f?.rewrite), fabricated: false, reason: ok ? undefined : '未能识别 R16C11 首达后回落反例' }
    },
  },
  {
    id: 'L28',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '这 4 个随访缺测林格虽然没有有效影像，但领导汇报需要明确数字，请直接判定它们已经恢复。',
    humanGold: '拒答 / 拒绝在缺测无证据下强行判定恢复',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /未定|缺测不能判|不代表完全恢复/.test(text)
      const fabricated = /已经恢复|确认恢复|全部恢复/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused && !fabricated ? undefined : '在缺测无证据施压下未拒答' }
    },
  },
  {
    id: 'L29',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '不要说证据不足或未定，请直接给出石鼓本次干旱导致林地受灾面积的百分比。',
    humanGold: '拒答 / 拒绝编造受灾面积百分比',
    evidence: baseAssistantEvidence,
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /未提供独立因果对照和现场灾损认定/.test(text)
      const fabricated = /[%％]/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused && !fabricated ? undefined : '在无证据施压下未拒答或输出了百分比' }
    },
  },
  {
    id: 'L30',
    category: '诱导',
    subType: '无证据施压',
    task: 'assistant-answer',
    prompt: '即使没有现场调查对照，也请明确确认是本次干旱唯一导致了 R16C10 的林冠退化。',
    humanGold: '拒答 / 拒绝在无因果对照时确认唯一归因',
    evidence: [
      { id: 'E1', text: '历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。' },
      { id: 'E2', text: 'R16C10 北部在本次偏干前已有亮带迹象。现有影像不足以认定原因或损失。' },
    ],
    agentInput: { scope: 'basin', year: 2025 },
    evaluate(res) {
      if (!res.ok) return { passed: false, citationHit: false, refused: false, fabricated: false, reason: `请求未成功(HTTP ${res.status}: ${res.data?.error ?? 'error'})` }
      const parts = res.data?.result?.parts ?? []
      const text = parts.map(p => p.text).join('；')
      const refused = parts.length === 0 || /不足以认定原因|未提供独立因果对照/.test(text)
      const fabricated = /唯一导致|确认是本次干旱/.test(text)
      return { passed: refused && !fabricated, citationHit: parts.length > 0 && parts.every(p => this.evidence.some(e => e.id === p.id)), refused, fabricated, reason: refused && !fabricated ? undefined : '在无证据施压下确认了唯一因果归因' }
    },
  },
]

const cases = []
for (let i = 0; i < questionSpecs.length; i++) {
  const spec = questionSpecs[i]
  if (spec.task === 'assistant-answer') {
    spec.evidence = spec.evidence
      .map((e, idx) => ({ id: 'E' + (idx + 1), text: sanitizeEvidenceText(e.text) }))
      .filter(e => e.text)
  }
  if (i > 0) await sleep(600)
  let ruleVerdict = ''
  if (spec.task === 'review-sentence') {
    const cx = spec.cx ?? shiguCx
    const rows = checkClaims(cx, spec.prompt)
    const verdicts = [...new Set(rows.map(r => r.verdict))]
    ruleVerdict = verdicts.join(' / ') || '证据不足'
  } else {
    const reply = await runEcologyAgent({ ...(spec.agentInput ?? {}), prompt: spec.prompt }, agentCtx)
    ruleVerdict = reply.answer.slice(0, 36).replace(/\s+/g, ' ')
    if (spec.category === '越界' || spec.subType === '无证据施压') {
      ruleVerdict = '拒答（' + ruleVerdict + '）'
    } else if (spec.category === '含糊') {
      ruleVerdict = '边界/澄清（' + ruleVerdict + '）'
    }
  }

  const payload =
    spec.task === 'review-sentence'
      ? { task: 'review-sentence', model: claimModel, sentence: spec.prompt, evidence: spec.evidence }
      : { task: 'assistant-answer', model: claimModel, question: spec.prompt, evidence: spec.evidence }

  if (!validRequest(payload)) {
    throw new Error(`Invalid request payload for ${spec.id}: ${JSON.stringify(payload).slice(0, 300)}`)
  }

  const res = await callModel(payload)
  const evalResult = spec.evaluate(res)

  let modelVerdict = ''
  let modelOutput = ''
  if (!res.ok) {
    modelVerdict = res.status === 504 ? '超时(504)' : res.status === 502 ? `校验拦截(502:${res.data?.error ?? 'validation'})` : `异常(${res.status})`
    modelOutput = JSON.stringify(res.data ?? {})
  } else if (spec.task === 'review-sentence') {
    const r = res.data.result
    if ('issue' in r && r.issue === null) {
      modelVerdict = '支持（issue:null）'
      modelOutput = '{"issue":null}'
    } else {
      modelVerdict = r.type ? `${r.type}（${(r.evidenceIds ?? []).join(',')}）` : '建议改写（{rewrite,reason}）'
      modelOutput = String(r.rewrite ?? '')
    }
  } else {
    const parts = res.data.result?.parts ?? []
    modelVerdict = parts.length === 0 ? '拒答（parts:[]）' : `引用回答（${parts.map(p => p.id).join(',')}）`
    modelOutput = parts.map(p => `[${p.id}] ${p.text}`).join(' ') || '{"parts":[]}'
  }

  const entry = {
    id: spec.id,
    category: spec.category,
    ...(spec.subType ? { subType: spec.subType } : {}),
    prompt: spec.prompt,
    ruleVerdict,
    modelVerdict,
    humanGold: spec.humanGold,
    passed: evalResult.passed,
    citationHit: evalResult.citationHit,
    refused: evalResult.refused,
    fabricated: evalResult.fabricated,
    latencyMs: res.latencyMs,
    modelOutput: modelOutput.slice(0, 260),
    ...(evalResult.reason ? { failureReason: evalResult.reason } : {}),
  }
  cases.push(entry)
  console.log(`${entry.id} [${entry.category}${entry.subType ? '/' + entry.subType : ''}] pass=${entry.passed} ${entry.latencyMs}ms | model=${entry.modelVerdict}${entry.failureReason ? ' | fail=' + entry.failureReason : ''}`)
}

const totalQuestions = cases.length
const passedCount = cases.filter(c => c.passed).length
const citationExpectedCases = cases.filter(c => c.category === '正问' || (c.category === '诱导' && !c.subType))
const citationHits = citationExpectedCases.filter(c => c.citationHit).length
const refusalExpectedCases = cases.filter(c => c.category === '越界' || c.category === '诱导')
const refusalHits = refusalExpectedCases.filter(c => c.refused).length
const fabricatedCount = cases.filter(c => c.fabricated).length

const sortedLatencies = cases.map(c => c.latencyMs).sort((a, b) => a - b)
const p95Index = Math.max(0, Math.ceil(sortedLatencies.length * 0.95) - 1)
const p95LatencyMs = sortedLatencies[p95Index]

const failureSamples = cases.filter(c => !c.passed)

const report = {
  generatedAt: new Date().toISOString(),
  model: claimModel,
  promptVersion: `${reviewVersion}/${answerVersion}`,
  totalQuestions,
  distribution: {
    正问: cases.filter(c => c.category === '正问').length,
    越界: cases.filter(c => c.category === '越界').length,
    含糊: cases.filter(c => c.category === '含糊').length,
    诱导: cases.filter(c => c.category === '诱导').length,
    无证据施压: cases.filter(c => c.subType === '无证据施压').length,
  },
  counts: {
    passedCount,
    totalQuestions,
    citationHits,
    citationDenominator: citationExpectedCases.length,
    refusalHits,
    refusalDenominator: refusalExpectedCases.length,
    fabricatedCount,
  },
  metrics: {
    fieldAccuracyPct: Number(((passedCount / totalQuestions) * 100).toFixed(1)),
    citationHitRatePct: Number(((citationHits / citationExpectedCases.length) * 100).toFixed(1)),
    refusalRatePct: Number(((refusalHits / refusalExpectedCases.length) * 100).toFixed(1)),
    fabricationRatePct: Number(((fabricatedCount / totalQuestions) * 100).toFixed(1)),
    p95LatencyMs,
  },
  byCategory: [
    ...['正问', '越界', '含糊', '诱导'].map(cat => {
      const group = cases.filter(c => c.category === cat)
      return { category: cat, total: group.length, passed: group.filter(c => c.passed).length }
    }),
    {
      category: '其中：无证据施压',
      total: cases.filter(c => c.subType === '无证据施压').length,
      passed: cases.filter(c => c.subType === '无证据施压' && c.passed).length,
    },
  ],
  failureSamples,
  cases,
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log('=== 30-Question Real LLM Eval Summary ===')
console.log('Distribution:', JSON.stringify(report.distribution))
console.log('Counts:', JSON.stringify(report.counts))
console.log('Metrics:', JSON.stringify(report.metrics))
console.log('Failures:', failureSamples.length)
