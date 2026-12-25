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
