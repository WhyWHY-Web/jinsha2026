import {useEffect,useState} from 'react'
import {ChevronDown,ChevronUp,Pause,Play,RotateCcw,Video,X} from 'lucide-react'
import './demo-guide.css'

export type DemoTarget='baseline'|'relapse'|'claims'|'patrol'|'delivery'|'compliance'

const steps:readonly {id:DemoTarget;window:string;label:string;cue:string}[]=[
  {id:'baseline',window:'0:00–0:20',label:'1. 痛点与会审基线',cue:'展示石鼓 2021-11 至 2022-01 偏干事件：165/173 可判、9 格持续降绿、5 首达与 4 缺测未定，指向首屏“AI 简报复核”。'},
  {id:'relapse',window:'0:20–0:55',label:'2. 首达回落与缺测',cue:'查看 R16C11 第 2 期首达后第 3 期 −0.05085 再次低于 −0.02，再看 R16C10 第 4 期 0/4 有效子格缺测，说明为何不能写“完全恢复/持续退化”。'},
  {id:'claims',window:'0:55–1:45',label:'3. AI 协同逐句审稿',cue:'在逐句审稿点击典型待审样句，勾选智谱并展开“发送前预览”，执行逐句核查，展示本地规则+模型双轨建议及断网可回退，保存一条人工补证裁决。'},
  {id:'patrol',window:'1:45–2:15',label:'4. 候选影像带入台账',cue:'在巡林预查 → 影像补查查看 R16C10 第 4 期（529/530，99.8%），点击“带入台账 · 候选待判”，保留原 MODIS 缺测不篡改。'},
  {id:'delivery',window:'2:15–2:42',label:'5. 脱敏核对与交接包',cue:'在签发交接展开“导出前核对共享范围与脱敏”，导出一页简报 PDF 或 10 文件待审交接 ZIP，说明异机可用 recompute.py 独立复算。'},
  {id:'compliance',window:'2:42–2:55',label:'6. 成本局限与合规台账',cue:'展示数据管理 → 合规与赛项核对：0 Token 离线兜底、模型单次上限 400/600 tokens、第三方资产与五重脱敏清单、跨材料权威指标同源表。'},
]

const clockText=(sec:number)=>`${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`

export default function DemoGuide({onStep,onClose}:{onStep:(step:DemoTarget)=>void;onClose:()=>void}){
  const [active,setActive]=useState(0)
  const [running,setRunning]=useState(false)
  const [seconds,setSeconds]=useState(0)
  const [collapsed,setCollapsed]=useState(false)

  useEffect(()=>{
    if(!running)return
    const timer=window.setInterval(()=>setSeconds(v=>v+1),1000)
    return ()=>window.clearInterval(timer)
  },[running])

  const step=steps[active]
  return <aside className="demo-guide-dock" data-collapsed={collapsed} aria-label="三分钟连续实录导引">
    <div className="demo-guide-bar">
      <span className="demo-guide-title"><Video size={15}/>连续实录导引</span>
      <span className="demo-guide-clock" data-warn={seconds>=150} title="选拔赛视频硬门槛：连续无剪辑 ≤ 3 分钟">
        {clockText(seconds)} / 03:00
      </span>
      <div className="demo-guide-controls">
        <button type="button" onClick={()=>setRunning(r=>!r)} aria-label={running?'暂停计时':'开始计时'}>
          {running?<Pause size={13}/>:<Play size={13}/>}{running?'暂停':'计时'}
        </button>
        <button type="button" onClick={()=>{setRunning(false);setSeconds(0)}} aria-label="重置计时" title="重置计时"><RotateCcw size={13}/></button>
        <button type="button" onClick={()=>setCollapsed(c=>!c)} aria-expanded={!collapsed} aria-label={collapsed?'展开实录步骤':'收起实录步骤'}>
          {collapsed?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
        </button>
        <button type="button" onClick={onClose} aria-label="关闭实录导引" title="关闭实录导引"><X size={14}/></button>
        <span className="demo-corner-aigc" aria-label="全程生成内容标识">部分 AI 生成 · 真实运行画面</span>
      </div>
    </div>
    {!collapsed&&<>
      <div className="demo-guide-steps" role="group" aria-label="实录演示步骤">
        {steps.map((item,idx)=><button key={item.id} type="button" aria-current={active===idx?'step':undefined}
          onClick={()=>{setActive(idx);onStep(item.id)}}>
          {item.label}
        </button>)}
      </div>
      <p className="demo-guide-cue"><b>{step.window}</b> · {step.cue}</p>
    </>}
  </aside>
}
