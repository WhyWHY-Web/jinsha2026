import {useState} from 'react'
import {ArrowDown,ArrowUp,ArrowUpDown} from 'lucide-react'

// Sorting is local to the view. Keep the report's order intact for exports.
export function useStationOrder<Key extends string>(initial?:Key){
  const [column,setColumn]=useState(initial)
  const [ascending,setAscending]=useState(false)
  function heading(key:Key,label:string){
    const active=key===column
    const Icon=active?(ascending?ArrowUp:ArrowDown):ArrowUpDown
    const restore=active && ascending && !initial
    const action=restore?'恢复原顺序':active&&!ascending?'升序排列':'降序排列'
    return <th scope="col" aria-sort={active?(ascending?'ascending':'descending'):undefined}>
      <button type="button" className="station-sort" title={action} onClick={event=>{
        setColumn(restore?undefined:key)
        setAscending(active&&!ascending)
        const container=event.currentTarget.closest('.assessment-plot-scroll,.preview-table')
        if(container)container.scrollTop=0
      }}>{label}<Icon size={14} aria-hidden="true"/></button>
    </th>
  }
  function ordered<Row>(rows:Row[],read:(row:Row,key:Key)=>number|null|undefined){
    if(column===undefined)return rows
    return rows.slice().sort((a,b)=>{
      const x=read(a,column),y=read(b,column)
      if(x==null || y==null)return Number(x==null)-Number(y==null)
      return ascending?x-y:y-x
    })
  }
  return {heading,ordered}
}
