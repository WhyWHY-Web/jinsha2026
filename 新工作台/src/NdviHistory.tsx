import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { Point, Station } from './data'
import './ndvi-history.css'

export function NdviHistory({stations,years,history,stationId,year,onPick}:{
  stations:Station[];years:number[];history:Record<string,Point[]>;stationId?:string|null;year:number
  onPick:(station:Station,year:number)=>void
}) {
  const groups=[...new Set(stations.map(station=>station.zone))]
  const ordered=groups.flatMap(zone=>stations.filter(station=>station.zone===zone))
  const [active,setActive]=useState('')
  const scroll=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const container=scroll.current
    const column=container?.querySelector<HTMLElement>('thead [data-current="true"]')
    if(!container || !column)return
    const right=column.getBoundingClientRect().right-container.getBoundingClientRect().right
    const left=column.getBoundingClientRect().left-container.getBoundingClientRect().left
    if(right>0)container.scrollLeft+=right+10
    else if(left<70)container.scrollLeft+=left-70
  },[year])
  const preferred=(ordered.find(station=>station.id===stationId) ?? ordered[0])?.id+'|'+(years.includes(year)?year:years.at(-1))
  const interactive=ordered.some(station=>station.id===active.split('|')[0]) && years.includes(Number(active.split('|')[1]))?active:preferred
  function navigate(event:KeyboardEvent<HTMLButtonElement>,row:number,column:number) {
    const keys:Record<string,[number,number]>={ArrowLeft:[row,column-1],ArrowRight:[row,column+1],
      ArrowUp:[row-1,column],ArrowDown:[row+1,column],Home:[row,0],End:[row,years.length-1]}
    if(!Object.hasOwn(keys,event.key))return
    event.preventDefault()
    const [nextRow,nextColumn]=keys[event.key]
    event.currentTarget.closest('table')?.querySelector<HTMLButtonElement>('button[data-cell="'+
      Math.max(0,Math.min(ordered.length-1,nextRow))+'-'+Math.max(0,Math.min(years.length-1,nextColumn))+'"]')?.focus()
  }
  if(!ordered.length || !years.length)return <p role="status">当前范围没有年度 NDVI 记录。</p>
  return <div className="ndvi-history">
    <div className="ndvi-matrix" ref={scroll}><table aria-label="站点历年 NDVI 热图"><thead><tr><th scope="col">研究站</th>{years.map(value=><th key={value} scope="col" data-current={value===year}>{value}</th>)}</tr></thead>
      {groups.map(zone=><tbody key={zone}><tr className="ndvi-zone"><th colSpan={years.length+1} scope="rowgroup"><span>{zone}</span></th></tr>
        {ordered.filter(station=>station.zone===zone).map(station=>{
          const readings=new Map(history[station.id]?.map(point=>[point.year,point.value]))
          const row=ordered.indexOf(station)
          return <tr key={station.id}><th scope="row">{station.name}</th>{years.map((value,column)=>{
            const ndvi=readings.get(value),key=station.id+'|'+value
            const title=station.name+' '+value+' 年 NDVI '+(ndvi==null?'缺测':ndvi.toFixed(3))
            return <td key={value}><button type="button" data-cell={row+'-'+column} data-current={value===year}
              className={ndvi==null?'ndvi-missing':''} aria-label={title} title={title} aria-pressed={stationId===station.id && year===value}
              tabIndex={interactive===key?0:-1} style={ndvi==null?undefined:{'--ndvi':Math.max(0,Math.min(1,ndvi))*100+'%'} as CSSProperties}
              onFocus={()=>setActive(key)} onKeyDown={event=>navigate(event,row,column)} onClick={()=>onPick(station,value)}>{ndvi==null?'—':''}</button></td>
          })}</tr>
        })}
      </tbody>)}
    </table></div>
    <p className="ndvi-scale"><span>NDVI 0</span><i aria-hidden="true"/><span>1</span><span><b>—</b> 缺测</span><span>MODIS MOD13Q1 · 站点缓冲区</span></p>
  </div>
}
