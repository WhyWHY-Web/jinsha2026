import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {SlidersHorizontal,X} from 'lucide-react'

export function AuroraSettings(){
  const [brightness,setBrightness]=useState(75)
  const [playing,setPlaying]=useState(true)
  const [reduced,setReduced]=useState(()=>matchMedia('(prefers-reduced-motion:reduce)').matches)
  useEffect(()=>{
    const query=matchMedia('(prefers-reduced-motion:reduce)')
    const sync=()=>setReduced(query.matches)
    query.addEventListener('change',sync)
    return ()=>query.removeEventListener('change',sync)
  },[])
  useEffect(()=>{
    const root=document.documentElement.style
    root.setProperty('--aurora-light',String(brightness/100))
    root.setProperty('--aurora-motion',playing&&!reduced?'running':'paused')
    return ()=>{root.removeProperty('--aurora-light');root.removeProperty('--aurora-motion')}
  },[brightness,playing,reduced])
  return <>
    <button type="button" className="aurora-settings" aria-label="极光设置" title="极光设置" popoverTarget="aurora-controls"><SlidersHorizontal size={18}/></button>
    <div popover="auto" id="aurora-controls" className="aurora-pop" aria-label="极光设置">
      <div><strong>极光设置</strong><button popoverTarget="aurora-controls" popoverTargetAction="hide" aria-label="关闭设置"><X size={17}/></button></div>
      <label htmlFor="aurora-light">亮度 <output>{brightness}%</output></label>
      <input type="range" id="aurora-light" value={brightness} step={5} onChange={e=>setBrightness(e.target.valueAsNumber)}/>
      <label>{reduced?'系统已开启减少动态效果':'光带缓动'}<input type="checkbox" role="switch" checked={playing&&!reduced} disabled={reduced} onChange={e=>setPlaying(e.target.checked)}/></label>
      <small style={{display:'block',marginTop:6,opacity:.82,lineHeight:1.45}}>背景极光与远山剪影为 AI 生成装饰位图，不含观测读数。</small>
    </div>
  </>
}

const seenGuideKey='jinsha-nav-guide-seen-v1'
function readSeenGuides():string[]{
  try{const raw=localStorage.getItem(seenGuideKey);const v=raw?JSON.parse(raw):[];return Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[]}catch{return []}
}
function markGuideSeen(key:string){
  try{const set=new Set(readSeenGuides());set.add(key);localStorage.setItem(seenGuideKey,JSON.stringify([...set].slice(-24)))}catch{}
}
type Tip={anchor:HTMLElement;title:string;text:string}
export function useNavGuide(){
  const [tip,setTip]=useState<Tip>()
  const ref=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current
    if(!tip||!el)return
    const close=()=>{markGuideSeen(tip.title);setTip(undefined)}
    const place=()=>{
      const box=tip.anchor.getBoundingClientRect()
      if(!box.width||box.bottom<0||box.top>innerHeight){close();return}
      el.style.left=Math.max(12,Math.min(innerWidth-el.offsetWidth-12,box.left+(box.width-el.offsetWidth)/2))+'px'
      el.style.top=Math.max(8,box.bottom+el.offsetHeight+20<innerHeight?box.bottom+9:box.top-el.offsetHeight-9)+'px'
    }
    place()
    const outside=(e:Event)=>{if(!el.contains(e.target as Node)&&!tip.anchor.contains(e.target as Node))close()}
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')close()}
    const timer=window.setTimeout(close,6000)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside)
    document.addEventListener('keydown',escape)
    window.addEventListener('resize',place)
    window.addEventListener('scroll',place,true)
    return ()=>{
      clearTimeout(timer)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside)
      document.removeEventListener('keydown',escape)
      window.removeEventListener('resize',place)
      window.removeEventListener('scroll',place,true)
    }
  },[tip])
  return {
    explain:(anchor:HTMLElement,title:string,text:string)=>{
      if(readSeenGuides().includes(title))return
      markGuideSeen(title)
      setTip(old=>old?.anchor===anchor&&old.title===title?undefined:{anchor,title,text})
    },
    guide:tip&&<aside ref={ref} className="aurora-pop nav-guide" aria-label={tip.title+'说明'}>
      <div><strong>{tip.title}</strong><button type="button" aria-label="关闭说明" onClick={()=>{markGuideSeen(tip.title);setTip(undefined);tip.anchor.focus({preventScroll:true})}}><X size={17}/></button></div>
      <p role="status">{tip.text}</p>
    </aside>
  }
}
