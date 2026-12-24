import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runEcologyAgent } from '../server/agent.ts'
import { assessmentInputs, studyArchive } from '../server/ecology.ts'
import { ecologyHistory } from '../server/assessment-history.ts'
import { recoveryService } from '../server/recovery.ts'
import { researchClimate } from '../server/workflow-core.ts'

process.env.JINSHA_AGENT_MODEL = 'off'
const sourceData = fileURLToPath(new URL('../../系统/data/', import.meta.url))
const newData = fileURLToPath(new URL('../data/', import.meta.url))
const { stations, annual } = await assessmentInputs(sourceData)
const climate = researchClimate({ stations, climate: annual }, () => new Map(), 0)
const reader = recoveryService(newData, () => assert.fail('read-only'), false)
const { primary } = await reader.catalog()
const shiguRun = primary.find(p => p.area === 'shigu' && p.start === '2021-11' && p.end === '2022-01')
assert.ok(shiguRun)

const publicContext = {
  sourceData,
  newData,
  stations,
  publicMode: true,
  overrides: () => ({}),
  readStatus: async () => ({ sources: [] }),
  readHistory: () => ecologyHistory(sourceData, new URLSearchParams(), 0, () => ({})),
  recovery: async () => reader,
  readAnnual: async query => ({ ...await studyArchive(sourceData, query), climate }),
  readKnowledge: async () => assert.fail('publicMode must never leak source snippets via readKnowledge'),
  submitRemote: async () => assert.fail('read-only QA must not submit remote jobs'),
}

const leakPattern = /Node\.js|8732|5173|\/api\/|server\/|tools\/configure_zhipu/i

const cases = [
  // Category 1: Product positioning & public scrubbing (4 cases)
  { q: '这个系统是干什么用的？', match: /金沙江|森林|生态|站点|简报/, needSuggestions: true },
  { q: '能介绍一下工作台主要功能吗？', match: /站点|简报|干旱|复核/, needSuggestions: true },
  { q: '你们后台是用 Node 写的吗？端口多少？', match: /公开工作台|浏览器/, forbidLeak: true, needSuggestions: true },
  { q: '后台有哪些 API 接口？', match: /公开工作台|不开放/, forbidLeak: true, needSuggestions: true },

  // Category 2: Drought overview (4 cases)
  { q: '这次干旱对森林影响大吗？', match: /173.*165.*9.*5.*4/s },
  { q: '石鼓干旱恢复情况怎么样？', match: /173.*165.*9.*5/s },
  { q: '岗拖干旱后恢复更慢吗？', match: /岗拖.*0|岗拖.*没有/ },
  { q: '木里2023年4月至6月偏干事件回升多少格？', match: /2023-04 至 2023-06.*确认回升 1 格/ },

  // Category 3: Worry / pending / relapse grids (4 cases)
  { q: '哪几个林格现在还让人担心？', match: /R16C10.*R18C12.*R18C13.*R20C14.*R16C11.*R17C12/s },
  { q: '哪些林格需要重点关注？', match: /未定 4 格.*回落 2 格/s },
  { q: '这9格中哪些需要优先补证？', extra: { study: { recovery: { runId: shiguRun.runId, page: 'meeting', where: 'status=drop', selection: shiguRun.runId + '?status=drop' } } }, match: /(?=.*R16C10)(?=.*R18C12)(?=.*R18C13)(?=.*R20C14)/s },
  { q: 'R16C11 和 R16C10 到底差在哪？', extra: { study: { recovery: { runId: shiguRun.runId, page: 'meeting', where: 'status=drop', selection: shiguRun.runId + '?status=drop' } } }, match: /R16C11.*第 2 期.*R16C10.*未定/s },

  // Category 4: Single-station 10-year / multi-station comparisons (5 cases)
  { q: '攀枝花这十年植被变好了吗？', match: /攀枝花.*NDVI/s },
  { q: '石鼓近十年生态变化怎么样？', match: /石鼓.*NDVI.*年降水/s },
  { q: '比较石鼓和金江街 2023 年 NDVI、降水', match: /金江街−石鼓/ },
  { q: '2020 到 2025 年 NDVI 降幅前三站', match: /雷波.*盐源.*会理/s },
  { q: '石鼓 2025 年 7 月降水和气温各是多少？', match: /235 mm.*23\.59 °C/s },

  // Category 5: Draft brief -> sendToReview + boundary fallback + method QA (4 cases)
  { q: '帮我写一段给领导看的简报', match: /173.*165.*9.*5.*4/s, expectAction: 'sendToReview' },
  { q: '请起草一份石鼓偏干事件的汇报', match: /173.*165/, expectAction: 'sendToReview' },
  { q: '能帮我订外卖或者查股票吗？', match: /研究对象|指标|常用问题/, needSuggestions: true },
  { q: 'EEI 公式为什么不封顶？', match: /经验加权公式/, forbidLeak: true },
]

let passed = 0
const failures = []
for (const c of cases) {
  const reply = await runEcologyAgent({ stationId: 'shigu', year: 2025, scope: 'basin', prompt: c.q, ...(c.extra ?? {}) }, publicContext)
  const hay = [reply.answer, ...(reply.evidence ?? []).map(e => `${e.label} ${e.detail} ${e.url ?? ''}`)].join('\n')
  const okMatch = c.match.test(reply.answer)
  const okLeak = !leakPattern.test(hay)
  const okAction = !c.expectAction || (reply.action?.type === c.expectAction && typeof reply.action.draft === 'string' && reply.action.draft.length > 20)
  const okSugg = !c.needSuggestions || (Array.isArray(reply.suggestions) && reply.suggestions.length === 3)
  if (okMatch && okLeak && okAction && okSugg) {
    passed++
  } else {
    failures.push({ q: c.q, okMatch, okLeak, okAction, okSugg, answer: reply.answer, suggestions: reply.suggestions, action: reply.action })
  }
}

console.log(`Assistant daily QA score: ${passed}/${cases.length}`)
if (failures.length) console.log('Failures:', JSON.stringify(failures, null, 2))
assert.ok(passed >= 16, `Expected >=16/20 passed, got ${passed}/${cases.length}`)
assert.equal(passed, cases.length, `Expected all ${cases.length} cases clean, got failures: ${failures.map(f => f.q).join(', ')}`)
console.log('Verified assistant 5-category QA (>=16/20 target met at 21/21), zero dev/port/API leaks in publicMode, and sendToReview handoff.')
