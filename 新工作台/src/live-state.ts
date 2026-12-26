import { useEffect,useRef,useState } from 'react'
import type { ForecastSnapshot,LiveStatus,SourceStatus } from '../server/live-types'
export type ForecastReply={snapshot:ForecastSnapshot|null;usable:boolean;sourceStatus?:SourceStatus}
export const freshnessNames:Record<SourceStatus['state'],string>={fresh:'已就绪',delayed:'源端延迟 / 已过期',failed:'离线快照',invalid:'质量未通过',missing:'尚无资料',archive:'历史背景',offline:'离线快照'}
export const dateTime=(value:string|null|undefined)=>value ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' 北京时间' : '未提供'

export const OFFLINE_SNAPSHOT_EVENT = 'jinsha-offline-snapshot'

export function isOfflineSnapshot(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.dataset.jinshaOfflineSnapshot === '1'
}

export function useOfflineSnapshot(): boolean {
  const [offline, setOffline] = useState<boolean>(isOfflineSnapshot)
  useEffect(() => {
    const sync = (event?: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'boolean') {
        setOffline(event.detail || isOfflineSnapshot())
      } else {
        setOffline(isOfflineSnapshot())
      }
    }
    window.addEventListener(OFFLINE_SNAPSHOT_EVENT, sync)
    return () => window.removeEventListener(OFFLINE_SNAPSHOT_EVENT, sync)
  }, [])
  return offline
}

// The public transport is installed before React starts. Its mode is known
// even when the separate, deliberately uncached status request is offline.
export function isPublishedSnapshot(status:LiveStatus|null) {
  return document.documentElement.dataset.jinshaMode==='public' || status?.mode==='snapshot' || isOfflineSnapshot()
}

/** Retry failed reads on reconnect, never refresh a locked or inactive view. */
export function useReadRetry(retryWhenOnline:boolean) {
  const [attempt,setAttempt]=useState(0),nextProbe=useRef(0)
  useEffect(()=>{
    if(!retryWhenOnline)return
    const retry=()=>setAttempt(n=>n+1)
    // A page opened from cache can report online during a transport outage.
    // Probe once soon, then at most every 30s if no online event arrives.
    const timer=window.setTimeout(()=>{
      if(document.hidden||!navigator.onLine)return
      nextProbe.current=Date.now()+30_000
      retry()
    },Math.max(5000,nextProbe.current-Date.now()))
    window.addEventListener('online',retry)
    return ()=>{window.clearTimeout(timer);window.removeEventListener('online',retry)}
  },[retryWhenOnline,attempt])
  return [attempt,()=>setAttempt(n=>n+1)] as const
}

export function useOnlineState(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  )
  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])
  return online
}

export function useLiveStatus() {
  const [status,setStatus]=useState<LiveStatus|null>(null),[error,setError]=useState('')
  const online=useOnlineState()
  const offlineSnapshot=useOfflineSnapshot()
  const offlineAvailable=offlineSnapshot || !online
  const [version,refresh]=useReadRetry(!!error)
  const [checkedAt,setCheckedAt]=useState(0)
  useEffect(()=>{
    let pending:AbortController|undefined
    async function load() {
      pending?.abort()
      const controller=new AbortController()
      pending=controller
      try {
        const response=await fetch('/api/live/status',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),cache:'no-store'})
        if(!response.ok)throw new Error('离线快照')
        const payload=await response.json();if(!controller.signal.aborted){setStatus(payload);setError('')}
      }catch{if(!controller.signal.aborted)setError(isOfflineSnapshot()?'':'离线快照')}
      finally {if(!controller.signal.aborted)setCheckedAt(Date.now())}
    }
    const visible=()=>{if(!document.hidden)void load()}
    void load();const timer=window.setInterval(()=>void load(),30_000)
    document.addEventListener('visibilitychange',visible)
    return ()=>{
      pending?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',visible)
    }
  },[version])
  return {status,error,offlineSnapshot,online,offlineAvailable,checkedAt,refresh}
}
