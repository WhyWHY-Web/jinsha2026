import type {Catalog,ResultCell,RunInfo} from '../server/recovery-types.ts'

export function defaultMeeting(catalog:Catalog){
  return catalog.primary.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')
}

// Prefer the actual confirmation date. If none, show the last observation
// in follow-up. A fully missing series must still display its gap.
export function evidenceFrame(info:RunInfo,cell?:ResultCell){
  const target=cell?.confirm??cell?.lastValid??cell?.followed
  const i=target?info.frames.findIndex(f=>f.step===target):-1
  return i<0?info.frames.length-1:i
}

// The public cache and the UI must pick the same cell. This display choice
// is independent of the recovery algorithm and its scientific run identifier.
export function firstEvidenceCell(cells:ResultCell[]){
  return cells.find(c=>c.confirm!==null)??cells.filter(c=>c.decline!==null).sort((a,b)=>b.valid-a.valid||a.id.localeCompare(b.id))[0]??
    cells.find(c=>c.impact!==null)??cells[0]
}
