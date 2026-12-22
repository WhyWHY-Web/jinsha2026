import { useCallback,useEffect,useRef,useState,type PointerEvent,type KeyboardEvent,type MouseEvent,type ReactNode } from 'react'
import { Sparkles,GripHorizontal,Maximize2,Minimize2,Minus,PanelLeftClose,PanelRightClose,RotateCcw } from 'lucide-react'
import { AgentAvatar } from './AgentAvatar'
import { constrainAgent,type AgentLayout } from './agent-layout'
import './agent.css'

function useAgentPosition(companion=false) {
  const element=useRef<HTMLElement|null>(null)
  function viewport(){
    const width=window.visualViewport?.width ?? window.innerWidth,height=window.visualViewport?.height ?? window.innerHeight
    const box=document.querySelector('.workbench[data-desk]>.stage')?.getBoundingClientRect()
    return {width,height,left:box?.left??0,bottom:box?Math.max(36,height-box.bottom+8):36}
  }
  const mobile=()=>viewport().width<=700
  const storageKey=()=>`jinsha-agent-${companion?'companion':'window'}-${mobile()?'mobile':'desktop'}-v1`
  function defaults():AgentLayout {
    const {width,height}=viewport()
    if(companion)return {x:width-72,y:height-110,width:64,height:64,dock:'right'}
    const y=mobile() || height<680?8:72
    return {x:8,y,width:mobile()?width-16:Math.round(Math.min(700,Math.max(540,width*.42))),
      height:mobile()?height-44:Math.min(960,height-y-36),dock:'right'}
  }
  function restore():AgentLayout {
    try {
      const row=JSON.parse(localStorage.getItem(storageKey()) ?? 'null')
      if(row && [row.x,row.y,row.width,row.height].every(Number.isFinite) && ['float','left','right'].includes(row.dock)) {
        const view=viewport()
        return constrainAgent({...row,...(companion?{width:64,height:64}:{}),x:view.left+8+row.x*Math.max(0,view.width-view.left-row.width-16),y:8+row.y*Math.max(0,view.height-view.bottom-row.height-8)},view,companion)
      }
    } catch { /* The window remains movable when storage is disabled. */ }
    return constrainAgent(defaults(),viewport(),companion)
  }
  const [layout,setLayout]=useState(restore)
  const current=useRef(layout);current.current=layout
  const [moving,setMoving]=useState(false)
  const suppressClick=useRef(false)
  const drag=useRef<{id:number;startX:number;startY:number;layout:AgentLayout;next:AgentLayout;changed:boolean;resize:boolean;target:HTMLElement}|null>(null)
  function commit(next:AgentLayout,save=true) {
    const view=viewport(),value=constrainAgent(next,view,companion)
    current.current=value;setLayout(value)
    if(element.current)Object.assign(element.current.style,{transform:'',left:value.x+'px',top:value.y+'px',width:value.width+'px',height:value.height+'px'})
    if(save)try {localStorage.setItem(storageKey(),JSON.stringify({...value,x:(value.x-view.left-8)/Math.max(1,view.width-view.left-value.width-16),y:(value.y-8)/Math.max(1,view.height-view.bottom-value.height-8)}))}catch{}
  }
  useEffect(()=>{
    const resize=()=>{
      // Refit the saved size, so closing the keyboard also restores the available space.
      commit(!companion && mobile()?defaults():restore(),false)
      if(element.current && !companion)element.current.style.setProperty('--agent-offset', (window.visualViewport?.offsetTop ?? 0)+'px')
    }
    const stage=document.querySelector('.workbench>.stage')
    const observer=new ResizeObserver(resize)
    if(stage)observer.observe(stage)
    window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize)
    window.visualViewport?.addEventListener('scroll',resize)
    document.addEventListener('fullscreenchange',resize)
    return ()=>{observer.disconnect();window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('scroll',resize);document.removeEventListener('fullscreenchange',resize)}
  },[])
  function down(event:PointerEvent<HTMLElement>,resize=false) {
    if(event.button!==0 || (event.target as HTMLElement).closest('button,input,select,textarea,a') && !companion && !resize)return
    suppressClick.current=false
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current={id:event.pointerId,startX:event.clientX,startY:event.clientY,layout:current.current,next:current.current,changed:false,resize,target:event.currentTarget}
  }
  function move(event:PointerEvent<HTMLElement>) {
    const active=drag.current,node=element.current
    if(!active || active.id!==event.pointerId || !node)return
    const dx=event.clientX-active.startX,dy=event.clientY-active.startY
    if(!active.changed && Math.hypot(dx,dy)<=6)return
    active.changed=true
    const next=constrainAgent(active.resize
      ? {...active.layout,width:active.layout.width+(active.layout.dock==='right'?-dx:dx),height:active.layout.height+dy}
      : {...active.layout,dock:'float',x:active.layout.x+dx,y:active.layout.y+dy},viewport(),companion)
    active.next=next
    if(active.resize){node.style.width=next.width+'px';node.style.height=next.height+'px';node.style.left=next.x+'px';node.style.top=next.y+'px'}
    else node.style.transform=`translate(${next.x-active.layout.x}px,${next.y-active.layout.y}px)`
    event.preventDefault();event.stopPropagation()
  }
  function up(event:PointerEvent<HTMLElement>,cancel=false) {
    const active=drag.current
    if(!active || active.id!==event.pointerId)return
    drag.current=null
    if(active.target.hasPointerCapture(active.id))active.target.releasePointerCapture(active.id)
    suppressClick.current=active.changed
    let next=cancel?active.layout:active.next
    if(companion && active.changed && !cancel)next={...next,dock:next.x+next.width/2<viewport().width/2?'left':'right'}
    commit(next,!cancel)
    event.stopPropagation()
  }
  function keydown(event:KeyboardEvent<HTMLElement>) {
    if(event.key.toLowerCase()==='m'){setMoving(value=>!value);event.preventDefault();event.stopPropagation();return}
    if(!moving)return
    if(event.key==='Escape'){setMoving(false);event.preventDefault();event.stopPropagation();return}
    const step=event.shiftKey?40:12,deltas:Record<string,[number,number]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}
    const delta=deltas[event.key]
    if(delta){commit({...current.current,dock:'float',x:current.current.x+delta[0],y:current.current.y+delta[1]});event.preventDefault();event.stopPropagation()}
  }
  return {element,layout,moving,commit,reset:()=>commit(defaults()),
    handlers:{onPointerDown:down,onPointerMove:move,onPointerUp:(event:PointerEvent<HTMLElement>)=>up(event),onPointerCancel:(event:PointerEvent<HTMLElement>)=>up(event,true),onLostPointerCapture:(event:PointerEvent<HTMLElement>)=>up(event,true),onKeyDown:keydown,
      onClickCapture:(event:MouseEvent<HTMLElement>)=>{if(suppressClick.current){event.preventDefault();event.stopPropagation();suppressClick.current=false}}},
    resizeHandlers:{onPointerDown:(event:PointerEvent<HTMLElement>)=>down(event,true),onPointerMove:move,onPointerUp:(event:PointerEvent<HTMLElement>)=>up(event),onPointerCancel:(event:PointerEvent<HTMLElement>)=>up(event,true),onLostPointerCapture:(event:PointerEvent<HTMLElement>)=>up(event,true)}}
}

export function AgentWindow({open,onOpen,onClose,modal,hidden,title,context,children,onElement}:{
  open:boolean;onOpen:()=>void;onClose:()=>void;modal:boolean;hidden:boolean;title:string;context:ReactNode;children:ReactNode;onElement:(element:HTMLElement|null)=>void
}) {
  const panel=useAgentPosition(),companion=useAgentPosition(true)
  const attach=useCallback((node:HTMLElement|null)=>{panel.element.current=node;onElement(node)},[onElement])
  const [activated,setActivated]=useState(open)
  const [expanded,setExpanded]=useState(false)
  const movable=!expanded && (window.visualViewport?.width ?? window.innerWidth)>700
  useEffect(()=>{if(open)setActivated(true)},[open])
  useEffect(()=>{if(activated && open && !modal)panel.element.current?.focus({preventScroll:true})},[activated,open,modal])
  return <>
    {!open && !hidden && <button ref={node=>{companion.element.current=node}} type="button" className="agent-companion agent-positioned" data-dock={companion.layout.dock} style={{left:companion.layout.x,top:companion.layout.y,width:companion.layout.width,height:companion.layout.height}} {...companion.handlers}
      aria-label="打开生态协同智能体；拖动可移动，M 键进入键盘移动模式" onClick={onOpen}><span id="agent-move-hint">生态协同智能体<small>{companion.moving?'方向键移动 · Escape 完成':'拖动放置 · 轻点打开'}</small></span><AgentAvatar size={64}/><Sparkles className="desk-assistant-icon" size={23} aria-hidden="true"/></button>}
    {modal && open && <div className="agent-modal-backdrop"/>}
    {activated && <section ref={attach} className={'global-agent agent-positioned'+(modal?' agent-modal':'')+(expanded?' agent-expanded':'')} hidden={!open || hidden} style={{left:panel.layout.x,top:panel.layout.y,width:panel.layout.width,height:panel.layout.height}}
      tabIndex={-1} role="dialog" aria-modal={modal?true:undefined} aria-labelledby="global-agent-title" onKeyDown={event=>{if(event.key==='Escape' && !event.nativeEvent.isComposing){event.stopPropagation();onClose()}}}>
      <header>
        <div className="agent-drag-handle" {...(movable?panel.handlers:{})} role={movable?'button':undefined} tabIndex={movable?0:undefined} title={movable?'拖动标题栏移动，或按 M 后用方向键移动':undefined} aria-label={movable?'移动助手窗口，M 键进入移动模式，方向键移动，Escape 完成':undefined}>
          <AgentAvatar size={32}/><h2 id="global-agent-title">{title}</h2>{movable && <GripHorizontal size={18}/>}
        </div>
        {movable && <div className="agent-window-tools">
          <button type="button" onClick={()=>panel.commit({...panel.layout,dock:'left'})} aria-pressed={panel.layout.dock==='left'} aria-label="助手停靠左侧" title="停靠左侧"><PanelLeftClose size={18}/></button>
          <button type="button" onClick={()=>panel.commit({...panel.layout,dock:'right'})} aria-pressed={panel.layout.dock==='right'} aria-label="助手停靠右侧" title="停靠右侧"><PanelRightClose size={18}/></button>
          <button type="button" onClick={()=>panel.commit({...panel.layout,dock:'float'})} aria-pressed={panel.layout.dock==='float'}>悬浮</button>
          <button type="button" onClick={()=>{panel.reset();companion.reset()}} aria-label="复位助手位置" title="复位助手位置"><RotateCcw size={17}/></button>
        </div>}
        <button type="button" className="agent-expand" onClick={()=>setExpanded(value=>!value)} aria-label={expanded?'还原助手窗口':'放大助手窗口'} title={expanded?'还原助手窗口':'放大助手窗口'}>
          {expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}<span>{expanded?'还原':'放大'}</span>
        </button>
        <button type="button" onClick={onClose} aria-label="最小化助手" title="最小化助手"><Minus size={20}/></button>
      </header>
      {(modal || panel.moving) && <div className="agent-context">{panel.moving?'方向键移动 · Escape 完成':context}</div>}
      <div className="global-agent-content">{children}</div>
      {movable && <div className="agent-resize-handle" data-dock={panel.layout.dock} {...panel.resizeHandlers} aria-hidden="true"/>}
    </section>}
  </>
}
