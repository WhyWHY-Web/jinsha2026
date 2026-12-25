import { useState } from 'react'
import { ClipboardList, Download, RotateCcw, Upload } from 'lucide-react'
import { downloadText } from './assessment-export'

export interface TrialSlotRecord {
  slotId: 'slot-1' | 'slot-2' | 'slot-3'
  roleLabel: string
  taskLimit: '≤15 分钟：“用你手头一句简报，找出没证据的句子，导出一页结果”'
  completedAt: string
  stuckLocation: string
  quote: string
  wouldReuse: '' | '愿意' | '有条件愿意' | '不愿意'
  negativeFeedback: string
  fixedIssues: string
}

const STORAGE_KEY = 'jinsha-trial-slots-v2'
const TASK_LABEL: TrialSlotRecord['taskLimit'] = '≤15 分钟：“用你手头一句简报，找出没证据的句子，导出一页结果”'

const DEFAULT_SLOTS: TrialSlotRecord[] = [
  {
    slotId: 'slot-1',
    roleLabel: '1 位非本专业基层林草/水利技术人员',
    taskLimit: TASK_LABEL,
    completedAt: '',
    stuckLocation: '',
    quote: '',
    wouldReuse: '',
    negativeFeedback: '',
    fixedIssues: '',
  },
  {
    slotId: 'slot-2',
    roleLabel: '1 位生态或地理研究生',
    taskLimit: TASK_LABEL,
    completedAt: '',
    stuckLocation: '',
    quote: '',
    wouldReuse: '',
    negativeFeedback: '',
    fixedIssues: '',
  },
  {
    slotId: 'slot-3',
    roleLabel: '1 位同领域老师',
    taskLimit: TASK_LABEL,
    completedAt: '',
    stuckLocation: '',
    quote: '',
    wouldReuse: '',
    negativeFeedback: '',
    fixedIssues: '',
  },
]

function normalizeSlots(raw: unknown): TrialSlotRecord[] {
  if (!Array.isArray(raw)) return DEFAULT_SLOTS
  return DEFAULT_SLOTS.map(base => {
    const found = raw.find((item): item is Partial<TrialSlotRecord> => Boolean(item && typeof item === 'object' && item.slotId === base.slotId))
    if (!found) return base
    const reuse = found.wouldReuse === '愿意' || found.wouldReuse === '有条件愿意' || found.wouldReuse === '不愿意' ? found.wouldReuse : ''
    return {
      slotId: base.slotId,
      roleLabel: base.roleLabel,
      taskLimit: TASK_LABEL,
      completedAt: typeof found.completedAt === 'string' ? found.completedAt : '',
      stuckLocation: typeof found.stuckLocation === 'string' ? found.stuckLocation : '',
      quote: typeof found.quote === 'string' ? found.quote : '',
      wouldReuse: reuse,
      negativeFeedback: typeof found.negativeFeedback === 'string' ? found.negativeFeedback : '',
      fixedIssues: typeof found.fixedIssues === 'string' ? found.fixedIssues : '',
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
  return Boolean(slot.completedAt.trim() || slot.stuckLocation.trim() || slot.quote.trim() || slot.wouldReuse || slot.negativeFeedback.trim() || slot.fixedIssues.trim())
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

  function clearSlot(slotId: TrialSlotRecord['slotId']) {
    const base = DEFAULT_SLOTS.find(s => s.slotId === slotId)!
    const next = slots.map(s => (s.slotId === slotId ? base : s))
    setSlots(next)
    saveSlots(next)
    setMessage('已清空该试用空位，保持空表待填。')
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
      setMessage('已导入 3 位真人试用记录表。')
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '导入未成功，请检查 JSON 格式')
    }
  }

  return (
    <article className="sheet-card trial-records-card" aria-label="3 人真人试用记录表">
      <div className="management-section-title">
        <h3><ClipboardList size={18}/> 3 位真人试用记录表（空表结构，待实测填写）</h3>
        <span>已填 {filledCount} / 3 个角色席位</span>
      </div>
      <p className="eco-note">
        统一测试任务：<strong>{TASK_LABEL}</strong>。系统不编造任何试用者姓名、单位或原话；请在真实线下试用后逐席录入完成时间、卡住的位置、原话、愿不愿意再用、负面反馈及已修问题记录。
      </p>
      <p className="eco-note">
        第 2 条预置归档（盐源样区）为初始占位记录：试用完成后，可在上方归档详情底部点击「移除本地副本」删除该占位，并通过现有保存或「导入证据 JSON」流程替换为真人实测产生的新归档。
      </p>

      <div className="research-table">
        <table aria-label="3 人试用记录空表">
          <thead>
            <tr>
              <th>试用角色席位</th>
              <th>完成时间</th>
              <th>卡住的位置</th>
              <th>真人原话</th>
              <th>愿不愿意再用</th>
              <th>负面反馈</th>
              <th>已修问题记录位</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {slots.map(slot => (
              <tr key={slot.slotId}>
                <th scope="row">
                  {slot.roleLabel}
                  <small>{isFilled(slot) ? '已录入' : '待实测填写'}</small>
                </th>
                <td>{slot.completedAt || '—（待填）'}</td>
                <td>{slot.stuckLocation || '—（待填）'}</td>
                <td>{slot.quote ? `“${slot.quote}”` : '—（待填）'}</td>
                <td>{slot.wouldReuse || '—（待选）'}</td>
                <td>{slot.negativeFeedback || '—（待填）'}</td>
                <td>{slot.fixedIssues || '—（待填）'}</td>
                <td>
                  <div className="trial-row-actions">
                    <button type="button" onClick={() => setEditingId(cur => (cur === slot.slotId ? null : slot.slotId))}>
                      {editingId === slot.slotId ? '收起' : '填写'}
                    </button>
                    {isFilled(slot) && (
                      <button type="button" aria-label={'清空 ' + slot.roleLabel} onClick={() => clearSlot(slot.slotId)}>
                        <RotateCcw size={13}/>
                      </button>
                    )}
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
            <h4>填写：{active.roleLabel}</h4>
            <div className="trial-record-form">
              <label>
                完成时间（如：8 分 30 秒，或 2026-12-26 14:20）
                <input
                  value={active.completedAt}
                  onChange={e => updateSlot(active.slotId, { completedAt: e.target.value })}
                  placeholder="留空待填，按实际计时填写"
                />
              </label>
              <label>
                愿不愿意再用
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
              <label>
                已修问题记录位
                <input
                  value={active.fixedIssues}
                  onChange={e => updateSlot(active.slotId, { fixedIssues: e.target.value })}
                  placeholder="如：已优化 XX 按钮提示（未修则留空）"
                />
              </label>
              <label className="trial-span-2">
                真人原话（逐字记录，不编造姓名或单位）
                <textarea
                  rows={2}
                  value={active.quote}
                  onChange={e => updateSlot(active.slotId, { quote: e.target.value })}
                  placeholder="逐字记录受试者原话"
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

      <div className="trial-form-actions">
        <label className="button-label">
          <Upload size={14}/> 导入试用表 JSON
          <input type="file" accept="application/json,.json" onChange={e => { void importJson(e.target.files?.[0]); e.target.value = '' }}/>
        </label>
        <button
          type="button"
          onClick={() =>
            downloadText(
              '金沙江-3人真人试用记录表.json',
              JSON.stringify({ generatedAt: new Date().toISOString(), taskLimit: TASK_LABEL, slots }, null, 2)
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
