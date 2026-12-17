import type {ResultCell} from '../server/recovery-types.ts'

// The public cache and the UI must pick the same cell. This display choice
// is independent of the recovery algorithm and its scientific run identifier.
export function firstEvidenceCell(cells:ResultCell[]){
  return cells.find(c=>c.confirm!==null)??cells.filter(c=>c.decline!==null).sort((a,b)=>b.valid-a.valid||a.id.localeCompare(b.id))[0]??
    cells.find(c=>c.impact!==null)??cells[0]
}
