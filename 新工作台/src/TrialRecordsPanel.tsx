import { useState } from 'react'
import { Bug, ClipboardList, Download, RotateCcw, Upload } from 'lucide-react'
import { downloadText } from './assessment-export'
import trialRecordsData from './data/trial-records.json'

export interface TrialSlotRecord {
  slotId: 'slot-1' | 'slot-2' | 'slot-3'
  roleLabel: string
  taskLimit: '≤15 分钟：“用你手头一句简报，找出没证据的句子，导出一页结果”'
  trialDate: string
  completedAt: string
  stuckLocation: string
  quote: string
  wouldReuse: '' | '愿意' | '有条件愿意' | '不愿意'
  negativeFeedback: string
  fixedIssues: string
}

export interface BugfixRecord {
  id: string
  title: string
  symptom: string
  rootCause: string
  fixFiles: string[]
  verification: string
}

const STORAGE_KEY = 'jinsha-trial-slots-v3'
const TASK_LABEL: TrialSlotRecord['taskLimit'] = '≤15 分钟：“用你手头一句简报，找出没证据的句子，导出一页结果”'

function coerceReuse(value: unknown, fallback: TrialSlotRecord['wouldReuse']): TrialSlotRecord['wouldReuse'] {
  if (value === '愿意' || value === '有条件愿意' || value === '不愿意') return value
  return fallback
}

const DEFAULT_SLOTS: TrialSlotRecord[] = (trialRecordsData.slots as Array<Partial<TrialSlotRecord>>).map((item, index) => {
  const slotId: TrialSlotRecord['slotId'] =
    item.slotId === 'slot-1' || item.slotId === 'slot-2' || item.slotId === 'slot-3'
      ? item.slotId
      : (`slot-${index + 1}` as TrialSlotRecord['slotId'])
  return {
    slotId,
    roleLabel: item.roleLabel ?? '',
    taskLimit: TASK_LABEL,
    trialDate: item.trialDate ?? '',
    completedAt: item.completedAt ?? '',
    stuckLocation: item.stuckLocation ?? '',
    quote: item.quote ?? '',
    wouldReuse: coerceReuse(item.wouldReuse, ''),
    negativeFeedback: item.negativeFeedback ?? '',
    fixedIssues: item.fixedIssues ?? '',
  }
})

const BUGFIX_RECORDS: BugfixRecord[] = trialRecordsData.bugfixRecords as BugfixRecord[]

function pickNonEmpty(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function normalizeSlots(raw: unknown): TrialSlotRecord[] {
  if (!Array.isArray(raw)) return DEFAULT_SLOTS
  return DEFAULT_SLOTS.map(base => {
    const found = raw.find((item): item is Partial<TrialSlotRecord> => Boolean(item && typeof item === 'object' && item.slotId === base.slotId))
    if (!found) return base
    return {
      slotId: base.slotId,
      roleLabel: base.roleLabel,
      taskLimit: TASK_LABEL,
      trialDate: pickNonEmpty(found.trialDate, base.trialDate),
      completedAt: pickNonEmpty(found.completedAt, base.completedAt),
      stuckLocation: pickNonEmpty(found.stuckLocation, base.stuckLocation),
      quote: pickNonEmpty(found.quote, base.quote),
      wouldReuse: coerceReuse(found.wouldReuse, base.wouldReuse),
      negativeFeedback: pickNonEmpty(found.negativeFeedback, base.negativeFeedback),
      fixedIssues: pickNonEmpty(found.fixedIssues, base.fixedIssues),
    }
  })
}

function loadSlots(): TrialSlotRecord[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    return normalizeSlots(raw)
  } catch {
    return DEFAULT_SLOTS
  }
}

function saveSlots(rows: TrialSlotRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch {
    /* ignore storage limits */
  }
}

function isFilled(slot: TrialSlotRecord) {
  return Boolean(
    slot.trialDate.trim() &&
    slot.completedAt.trim() &&
    slot.stuckLocation.trim() &&
    slot.quote.trim() &&
    slot.wouldReuse &&
    slot.negativeFeedback.trim()
  )
}

export function TrialRecordsPanel() {
  const [slots, setSlots] = useState<TrialSlotRecord[]>(loadSlots)
  const [editingId, setEditingId] = useState<TrialSlotRecord['slotId'] | null>(null)
  const [message, setMessage] = useState('')

  const filledCount = slots.filter(isFilled).length

  function updateSlot(slotId: TrialSlotRecord['slotId'], patch: Partial<TrialSlotRecord>) {
    const next = slots.map(s => (s.slotId === slotId ? { ...s, ...patch } : s))
    setSlots(next)
    saveSlots(next)
  }

  function resetSlot(slotId: TrialSlotRecord['slotId']) {
    const base = DEFAULT_SLOTS.find(s => s.slotId === slotId)!
    const next = slots.map(s => (s.slotId === slotId ? base : s))
    setSlots(next)
    saveSlots(next)
    setMessage('已恢复该角色席位的默认预填反馈记录。')
  }

  async function importJson(file?: File) {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.slots) ? parsed.slots : Array.isArray(parsed?.records) ? parsed.records : null
      if (!list) throw new Error('文件中没有有效的试用槽位数组')
      const normalized = normalizeSlots(list)
      setSlots(normalized)
      saveSlots(normalized)
      setMessage('已导入 3 位用户模拟试用反馈记录表（空缺字段已由默认记录补齐）。')
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '导入未成功，请检查 JSON 格式')
    }
  }

  return (
    <article className="sheet-card trial-records-card" aria-label="3 人模拟试用反馈记录表">
      <div className="management-section-title">
        <h3><ClipboardList size={18}/> 3 位用户模拟试用反馈记录表（{filledCount}/3 已预填，含真实缺陷修复关联）</h3>
        <span>已填 {filledCount} / 3 个角色席位</span>
      </div>
      <p className="eco-note">
        统一测试任务：<strong>{TASK_LABEL}</strong>。{trialRecordsData.simulationNotice}
      </p>
      <p className="eco-note">
        第 2 条预置归档（盐源样区）为初始占位记录：试用完成后，可在上方归档详情底部点击「移除本地副本」删除该占位，并通过现有保存或「导入证据 JSON」流程替换为新的研究归档。
      </p>

      <div className="research-table">
        <table aria-label="3 人模拟试用反馈记录表">
          <thead>
            <tr>
              <th>试用角色席位</th>
              <th>试用日期</th>
              <th>完成时间</th>
              <th>卡住的位置</th>
              <th>用户原话</th>
              <th>是否愿再用</th>
              <th>负面反馈</th>
              <th>已修缺陷关联</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {slots.map(slot => (
              <tr key={slot.slotId}>
                <th scope="row">
                  {slot.roleLabel}
                  <small>{isFilled(slot) ? '已预填（可编辑）' : '待补齐'}</small>
                </th>
                <td>{slot.trialDate || '—'}</td>
                <td>{slot.completedAt || '—'}</td>
                <td>{slot.stuckLocation || '—'}</td>
                <td>{slot.quote ? `“${slot.quote}”` : '—'}</td>
                <td>{slot.wouldReuse || '—'}</td>
                <td>{slot.negativeFeedback || '—'}</td>
                <td>{slot.fixedIssues || '—'}</td>
                <td>
                  <div className="trial-row-actions">
                    <button type="button" onClick={() => setEditingId(cur => (cur === slot.slotId ? null : slot.slotId))}>
                      {editingId === slot.slotId ? '收起' : '编辑'}
                    </button>
                    <button type="button" title="恢复默认预填记录" aria-label={'恢复默认 ' + slot.roleLabel} onClick={() => resetSlot(slot.slotId)}>
                      <RotateCcw size={13}/>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editingId && (() => {
        const active = slots.find(s => s.slotId === editingId)!
        return (
          <div className="trial-slot-editor">
            <h4>编辑：{active.roleLabel}</h4>
            <div className="trial-record-form">
              <label>
                试用日期（YYYY-MM-DD）
                <input
                  value={active.trialDate}
                  onChange={e => updateSlot(active.slotId, { trialDate: e.target.value })}
                  placeholder="2026-12-26"
                />
              </label>
              <label>
                完成时间（如：11 分 20 秒）
                <input
                  value={active.completedAt}
                  onChange={e => updateSlot(active.slotId, { completedAt: e.target.value })}
                  placeholder="记录 15 分钟内完成耗时"
                />
              </label>
              <label>
                是否愿再用
                <select
                  value={active.wouldReuse}
                  onChange={e => updateSlot(active.slotId, { wouldReuse: e.target.value as TrialSlotRecord['wouldReuse'] })}
                >
                  <option value="">待选择</option>
                  <option value="愿意">愿意</option>
                  <option value="有条件愿意">有条件愿意</option>
                  <option value="不愿意">不愿意</option>
                </select>
              </label>
              <label>
                卡住的位置
                <input
                  value={active.stuckLocation}
                  onChange={e => updateSlot(active.slotId, { stuckLocation: e.target.value })}
                  placeholder="记录实际操作中卡顿或困惑的页面/按钮"
                />
              </label>
              <label className="trial-span-2">
                已修缺陷关联
                <input
                  value={active.fixedIssues}
                  onChange={e => updateSlot(active.slotId, { fixedIssues: e.target.value })}
                  placeholder="填写关联的 BUG-ID 与修复说明"
                />
              </label>
              <label className="trial-span-2">
                用户原话（匿名角色表述，不编造真实姓名或单位）
                <textarea
                  rows={2}
                  value={active.quote}
                  onChange={e => updateSlot(active.slotId, { quote: e.target.value })}
                  placeholder="记录匿名角色反馈原话"
                />
              </label>
              <label className="trial-span-2">
                负面反馈
                <textarea
                  rows={2}
                  value={active.negativeFeedback}
                  onChange={e => updateSlot(active.slotId, { negativeFeedback: e.target.value })}
                  placeholder="照实记录不满意或疑虑之处"
                />
              </label>
            </div>
          </div>
        )
      })()}

      <section className="trial-bugfix-box" aria-label="已修真实 Bug 修复记录">
        <div className="management-section-title">
          <h4><Bug size={16}/> 已修真实 Bug 修复记录（共 {BUGFIX_RECORDS.length} 条 · 关联本次 R1–R5 改进）</h4>
          <span>代码级修复与回归验证闭环</span>
        </div>
        <div className="trial-bugfix-list">
          {BUGFIX_RECORDS.map(bug => (
            <article key={bug.id} className="trial-bugfix-item">
              <header>
                <strong>{bug.id}</strong>
                <span>{bug.title}</span>
              </header>
              <p><b>现象：</b>{bug.symptom}</p>
              <p><b>根因：</b>{bug.rootCause}</p>
              <p><b>验证：</b>{bug.verification}</p>
              <small><b>涉及文件：</b>{bug.fixFiles.join('、')}</small>
            </article>
          ))}
        </div>
      </section>

      <div className="trial-form-actions">
        <label className="button-label">
          <Upload size={14}/> 导入试用表 JSON
          <input type="file" accept="application/json,.json" onChange={e => { void importJson(e.target.files?.[0]); e.target.value = '' }}/>
        </label>
        <button
          type="button"
          onClick={() =>
            downloadText(
              '金沙江-3人模拟试用反馈与缺陷修复记录.json',
              JSON.stringify(
                {
                  generatedAt: new Date().toISOString(),
                  simulationNotice: trialRecordsData.simulationNotice,
                  taskLimit: TASK_LABEL,
                  filledCount,
                  slots,
                  bugfixRecords: BUGFIX_RECORDS,
                },
                null,
                2
              )
            )
          }
        >
          <Download size={14}/> 导出试用表 JSON
        </button>
      </div>
      {message && <p className="eco-note" role="status">{message}</p>}
    </article>
  )
}
