import {useEffect,useRef,useState,useLayoutEffect,type RefObject} from 'react'
import type {Turn} from './agent-export'
import type {AgentStudy} from './ecology-types'

export function gridKey(r?:AgentStudy['recovery']){
  return JSON.stringify([r?.runId,r?.version,r?.selection,r?.page,r?.cell,r?.compareCells??[],r?.frame,r?.layer,r?.metric,r?.eventSet,r?.groupA,r?.groupB])
}

// Stored replies are untrusted. Restore text only, never a command, a trace or prior claims.
export function restoreText(rows:unknown,secret:RegExp):Turn[]{
  if(!Array.isArray(rows))return []
  return rows.slice(-10).flatMap(t=>typeof t?.prompt==='string'&&typeof t?.reply?.answer==='string'&&
    !secret.test(t.prompt)&&!secret.test(t.reply.answer)?
    [{prompt:t.prompt,historical:true,reply:{answer:t.reply.answer,mode:'local' as const,evidence:[]}}]:[])
}

export function useReadingPosition(thread:RefObject<HTMLDivElement|null>,turns:Turn[],busy:boolean,welcome:boolean){
  const [behind,setBehind]=useState(false)
  const reading=useRef(false)
  const jump=()=>{
    const log=thread.current
    if(!log?.clientHeight)return
    const anchor=log.querySelector<HTMLElement>('.agent-turn:last-child .agent-response-label[data-ai],.agent-turn:last-child .agent-response')
    if(welcome)log.scrollTop=0
    else if(busy)log.scrollTop=log.scrollHeight
    else if(anchor)log.scrollTop+=anchor.getBoundingClientRect().top-log.getBoundingClientRect().top-10
    reading.current=false
    setBehind(false)
  }
  useLayoutEffect(()=>{
    const log=thread.current
    if(!log)return
    let manual=false
    const intent=()=>{manual=true}
    const track=()=>{
      if(!manual)return
      const last=log.querySelector<HTMLElement>('.agent-turn:last-child')
      reading.current=!!last&&last.getBoundingClientRect().top>log.getBoundingClientRect().top+64
      setBehind(reading.current)
    }
    if(welcome||!reading.current)jump()
    const resize=new ResizeObserver(()=>{manual=false;if(!reading.current)jump()})
    resize.observe(log)
    const events=['wheel','touchmove','keydown','pointerdown']
    events.forEach(type=>log.addEventListener(type,intent,{passive:true}))
    log.addEventListener('scroll',track)
    return ()=>{resize.disconnect();log.removeEventListener('scroll',track);events.forEach(type=>log.removeEventListener(type,intent))}
  },[turns,busy,welcome])
  return {behind,jump}
}

type CacheStatus={version:string;runId:string;ready:boolean;summary:boolean;count:number;missing:string[];time?:number;error?:string}
export function useCacheStatus(active:boolean){
  const [state,setState]=useState<CacheStatus>()
  useEffect(()=>{
    if(!active||!navigator.serviceWorker)return
    const update=(e:MessageEvent)=>{
      if(e.source===navigator.serviceWorker.controller&&e.data?.type==='jinsha-status')setState(e.data)
    }
    const check=()=>navigator.serviceWorker.controller?.postMessage('jinsha-status')
    navigator.serviceWorker.addEventListener('message',update)
    navigator.serviceWorker.addEventListener('controllerchange',check)
    window.addEventListener('focus',check)
    window.addEventListener('offline',check)
    check()
    return ()=>{
      navigator.serviceWorker.removeEventListener('message',update)
      navigator.serviceWorker.removeEventListener('controllerchange',check)
      window.removeEventListener('focus',check)
      window.removeEventListener('offline',check)
    }
  },[active])
  return state
}
