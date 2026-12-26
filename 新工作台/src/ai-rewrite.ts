// Pure post-processing for model rewrites (zero DOM/network dependencies).
export function splitClausesByPeriod(text: string): string[] {
  return text.split('。').map(s => s.trim()).filter(Boolean)
}

export function dedupeConsecutiveClauses(text: string): string {
  const clauses = splitClausesByPeriod(text)
  if (!clauses.length) return ''
  const deduped: string[] = []
  for (const clause of clauses) {
    const prev = deduped[deduped.length - 1]
    if (!prev || clause.replace(/\s+/g, '') !== prev.replace(/\s+/g, '')) {
      deduped.push(clause)
    }
  }
  const body = deduped.join('。')
  if (/[。！？!?]$/.test(body)) return body
  return /[。！？!?]$/.test(text.trim()) || deduped.length > 1 ? body + '。' : body
}

export function countSentences(text: string): number {
  return text.split(/[。！？!?]+/).map(s => s.trim()).filter(Boolean).length
}

export type RewriteValidationResult = {
  accepted: boolean
  rewrite?: string
  rejectionReason?: string
}

export function postProcessRewrite(originalSentence: string, rawRewrite: string): string | null {
  const orig = originalSentence.trim()
  const raw = rawRewrite.trim()
  if (!orig || !raw) return null
  const processed = dedupeConsecutiveClauses(raw).trim()
  if (!processed) return null
  if (processed.length > orig.length * 1.6) return null
  const origCount = countSentences(orig)
  const procCount = countSentences(processed)
  if (origCount === 0 || procCount !== origCount) return null
  return processed
}

const forbiddenControl = /[<>\u0000-\u0008\u000b-\u001f\u007f\u200e-\u200f\u202a-\u202e\u2066-\u2069]/u

function extractEvidenceTokens(text: string): string[] {
  return text.match(/R\d+C\d+|\d{4}[-/年.]\d{1,2}(?:[-/月.]\d{1,2}日?)?|[负正+−-]?(?:\p{N}+(?:[,，]\p{N}{3})*(?:\.\p{N}+)?|\.\p{N}+)(?:[eE][+-]?\d+)?[%％‰]?|负?[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬億]+(?:点[零一二三四五六七八九]+)?/giu) ?? []
}

function extractRewriteTokens(text: string): string[] {
  const sanitized = text.replace(/唯一|一定|一直|一致|一般|统一|单一|一旦|一些|一样|一切/g, '')
  return extractEvidenceTokens(sanitized)
}

export function validateAndProcessRewrite(
  originalSentence: string,
  rawRewrite: string,
  evidence: { id: string; text: string }[]
): RewriteValidationResult {
  const orig = originalSentence.trim()
  const raw = rawRewrite.trim()
  if (!orig || !raw) {
    return { accepted: false, rejectionReason: '改写过长或为空，已丢弃' }
  }
  const processed = dedupeConsecutiveClauses(raw).trim()
  if (!processed) {
    return { accepted: false, rejectionReason: '改写过长或为空，已丢弃' }
  }
  if (forbiddenControl.test(processed) || /[\[\]【】]|[负正+−-]\s+\d/u.test(processed) || !/\p{Script=Han}/u.test(processed)) {
    return { accepted: false, rejectionReason: '改写含非法符号或格式异常，已保留规则' }
  }
  if (processed.length > Math.max(120, Math.ceil(orig.length * 1.8))) {
    return { accepted: false, rejectionReason: '改写过长或为空，已丢弃' }
  }
  const origCount = countSentences(orig)
  const procCount = countSentences(processed)
  if (!origCount || procCount !== origCount) {
    return { accepted: false, rejectionReason: '模型改写跨句或断句数不符，已保留规则' }
  }

  const evText = evidence.map(e => e.text).join('\n')
  const available = new Set(evidence.flatMap(e => extractEvidenceTokens(e.text)).map(t => t.toUpperCase()))
  const rewriteTokens = extractRewriteTokens(processed)
  if (!rewriteTokens.every(tok => available.has(tok.toUpperCase()))) {
    return { accepted: false, rejectionReason: '改写引入了证据外数字或格号，已保留规则' }
  }

  const origCells = [...new Set(orig.toUpperCase().match(/R\d+C\d+/g) ?? [])]
  for (const cell of origCells) {
    if (available.has(cell) && !processed.toUpperCase().includes(cell)) {
      return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
    }
  }
  if (/缺测|缺数据|影像缺失|未定/.test(orig) && /缺测|未定/.test(evText) && !/缺测|未定|无法判定/.test(processed)) {
    return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
  }
  if (/首次达线/.test(orig) && /首次达线/.test(evText) && !/首次达线|达线/.test(processed)) {
    return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
  }
  if (/持续降绿|持续下降/.test(orig) && /持续降绿|持续下降/.test(evText) && !/持续降绿|持续下降|同季偏差/.test(processed)) {
    return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
  }
  if (/连续两期/.test(orig) && /连续两期/.test(evText) && !/连续两期/.test(processed)) {
    return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
  }
  if (/偏干/.test(orig) && /偏干/.test(evText) && !/偏干/.test(processed)) {
    return { accepted: false, rejectionReason: '改写遗漏了原句核心限定词或格号，已保留规则' }
  }

  const strippedOverclaim = processed.replace(
    /(?:不代表|不能说明|不能证明|不能认定为?|不等同于|不等于|并非|不是|并不|尚未|未|没有|无证据表明|不足以认定)[^，。；;]{0,14}(?:完全恢复|彻底恢复|恢复如初|恢复正常|持续退化|退化|因果|导致|稳定|100%)/g,
    ''
  )
  if (/完全恢复|彻底恢复|恢复如初|100%\s*(?:恢复|回升|达线)|一直(?:保持)?稳定|肯定退化|因果导致|唯一导致|完全由.*造成/.test(strippedOverclaim)) {
    return { accepted: false, rejectionReason: '改写包含未受支持的越权断言，已保留规则' }
  }
  if (/\d+\s*格林地/.test(processed)) {
    return { accepted: false, rejectionReason: '改写含误用量词「格林地」，已保留规则' }
  }
  if (/说明[^。]{0,12}(?:造成|导致)/.test(processed) && (!/独立因果对照/.test(evText) || /未提供独立因果对照/.test(evText))) {
    return { accepted: false, rejectionReason: '改写包含无证据因果断言「说明…造成/导致」，已保留规则' }
  }

  return { accepted: true, rewrite: processed }
}
