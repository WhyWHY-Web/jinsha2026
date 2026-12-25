import { useState, type FormEvent } from 'react'
import { ClipboardList, Download, PlusCircle, Trash2, Upload } from 'lucide-react'
import { downloadText } from './assessment-export'

export interface TrialRecord {
  id: string
  userRole: string
  task: string
  legacyMethod: string
  legacyMinutes: number
  workbenchMinutes: number
  quote: string
  proofNote: string
  recordedAt: string
}

const STORAGE_KEY = 'jinsha-trial-records-v1'

function loadRecords(): TrialRecord[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(r => r && typeof r.id === 'string' && typeof r.userRole === 'string') : []
  } catch {
    return []
  }
}

function saveRecords(rows: TrialRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch {
    /* ignore storage limits */
  }
}

export function TrialRecordsPanel() {
  const [records, setRecords] = useState<TrialRecord[]>(loadRecords)
  const [userRole, setUserRole] = useState('')
  const [task, setTask] = useState('石鼓南侧旱后森林简报核查与导出')
  const [legacyMethod, setLegacyMethod] = useState('')
  const [legacyMinutes, setLegacyMinutes] = useState('')
  const [workbenchMinutes, setWorkbenchMinutes] = useState('')
  const [quote, setQuote] = useState('')
  const [proofNote, setProofNote] = useState('')
  const [message, setMessage] = useState('')

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const oldMin = Number(legacyMinutes), newMin = Number(workbenchMinutes)
    if (!userRole.trim() || !legacyMethod.trim() || !quote.trim() || !(oldMin > 0) || !(newMin > 0)) {
      setMessage('请完整填写试用人角色、以前做法、耗时与试用原话（耗时须大于 0）。')
      return
    }
    const next: TrialRecord = {
      id: crypto.randomUUID().slice(0, 8),
      userRole: userRole.trim(),
      task: task.trim(),
      legacyMethod: legacyMethod.trim(),
      legacyMinutes: oldMin,
      workbenchMinutes: newMin,
      quote: quote.trim(),
      proofNote: proofNote.trim() || '待补充应用证明扫描件',
      recordedAt: new Date().toISOString().slice(0, 10),
    }
    const list = [...records, next]
    setRecords(list); saveRecords(list)
    setUserRole(''); setLegacyMethod(''); setLegacyMinutes(''); setWorkbenchMinutes(''); setQuote(''); setProofNote('')
    setMessage('已登记真实试用记录，可导出 JSON 归档。')
  }

  async function importJson(file?: File) {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : []
      if (!rows.length) throw new Error('文件中没有有效的试用记录数组')
      const merged = [...records, ...rows.filter((r: Partial<TrialRecord>) => r && typeof r.userRole === 'string' && typeof r.quote === 'string')]
      setRecords(merged); saveRecords(merged)
      setMessage(`已导入 ${rows.length} 条真实试用记录。`)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '导入失败')
    }
  }

  function remove(id: string) {
    const list = records.filter(r => r.id !== id)
    setRecords(list); saveRecords(list)
  }

  const avgLegacy = records.length ? (records.reduce((s, r) => s + r.legacyMinutes, 0) / records.length).toFixed(1) : null
  const avgNew = records.length ? (records.reduce((s, r) => s + r.workbenchMinutes, 0) / records.length).toFixed(1) : null

  return <article className="sheet-card trial-records-card">
    <div className="management-section-title">
      <h3><ClipboardList size={18}/> 真实用户试用、流程对照与应用证明台账</h3>
      <span>已登记 {records.length} / 3 份真实试用</span>
    </div>
    {records.length === 0 ? (
      <p className="eco-note">当前尚未导入线下真实用户试用记录或单位应用证明。系统绝不预填或编造虚假用户原话及效率对照数字（如未核实的“几人几周”）；请由 3 名真实试用用户各跑通一次真实任务后在此登记或导入 JSON。</p>
    ) : (
      <>
        <p className="eco-note">已汇总 {records.length} 位真实用户对照：以前做法平均耗时 <strong>{avgLegacy} 分钟</strong> → 使用本工具平均耗时 <strong>{avgNew} 分钟</strong>（数据均源自下方可核对的真实记录）。</p>
        <div className="research-table">
          <table aria-label="真实用户试用与以前做法对照表">
            <thead><tr><th>用户角色</th><th>完成任务</th><th>以前怎么做（耗时）</th><th>本工具耗时</th><th>用户原话</th><th>证明材料</th><th>操作</th></tr></thead>
            <tbody>{records.map(r => <tr key={r.id}>
              <td>{r.userRole}<small>{r.recordedAt}</small></td>
              <td>{r.task}</td>
              <td>{r.legacyMethod}（{r.legacyMinutes} 分钟）</td>
              <td>{r.workbenchMinutes} 分钟</td>
              <td>“{r.quote}”</td>
              <td>{r.proofNote}</td>
              <td><button type="button" aria-label={'删除记录 ' + r.userRole} onClick={() => remove(r.id)}><Trash2 size={14}/></button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </>
    )}
    <details className="trial-form-details">
      <summary><PlusCircle size={15}/> 登记真实用户试用记录 / 导入或导出对照 JSON</summary>
      <form className="trial-record-form" onSubmit={submit}>
        <label>试用用户身份/岗位<input value={userRole} onChange={e => setUserRole(e.target.value)} placeholder="如：林草局生态监测工程师（姓名或脱敏编号）" required/></label>
        <label>实测任务<input value={task} onChange={e => setTask(e.target.value)} required/></label>
        <label>以前怎么做<input value={legacyMethod} onChange={e => setLegacyMethod(e.target.value)} placeholder="如：人工下载 Excel 对照 MOD13Q1 逐格统计与复核" required/></label>
        <label>以前耗时（分钟）<input type="number" min="1" step="0.5" value={legacyMinutes} onChange={e => setLegacyMinutes(e.target.value)} placeholder="如：120" required/></label>
        <label>本工具耗时（分钟）<input type="number" min="0.5" step="0.5" value={workbenchMinutes} onChange={e => setWorkbenchMinutes(e.target.value)} placeholder="如：8" required/></label>
        <label>试用原话<textarea rows={2} value={quote} onChange={e => setQuote(e.target.value)} placeholder="逐字记录试用后的真实评价或改进意见" required/></label>
        <label>应用证明说明<input value={proofNote} onChange={e => setProofNote(e.target.value)} placeholder="如：已签字试用表编号 / 单位盖章证明文件名"/></label>
        <div className="trial-form-actions">
          <button type="submit" className="desk-primary">保存真实记录</button>
          <label className="button-label"><Upload size={14}/> 导入记录 JSON<input type="file" accept="application/json,.json" onChange={e => { void importJson(e.target.files?.[0]); e.target.value = '' }}/></label>
          {records.length > 0 && <button type="button" onClick={() => downloadText('金沙江-真实试用与流程对照记录.json', JSON.stringify({ generatedAt: new Date().toISOString(), records }, null, 2))}><Download size={14}/> 导出对照 JSON</button>}
        </div>
      </form>
    </details>
    {message && <p className="eco-note" role="status">{message}</p>}
  </article>
}
