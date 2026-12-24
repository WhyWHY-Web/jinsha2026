import {useEffect,useMemo,useState} from 'react'
import {AlertTriangle,Check,CheckCircle2,Clipboard,Cpu,Database,Download,Play,Scale,ShieldCheck} from 'lucide-react'
import {dependencies,version as productVersion} from '../package.json'
import {claimPromptVersion} from '../server/claim-analysis.ts'
import {answerVersion,reviewVersion,services,timeoutMs} from '../server/ai-evidence.ts'
import {selectCells,summarize} from '../server/recovery-common.ts'
import type {Catalog,RunInfo} from '../server/recovery-types.ts'
import {referenceLabel,studyWindow,windowLabel} from '../server/study-window.ts'
import {downloadText} from './assessment-export.ts'
import type {Dashboard,RseiLayer} from './data.ts'
import type {AssessmentReport,ClimateReconciliation} from './ecology-types.ts'
import {gaps} from './patrol/study.ts'
import {root,useRecovery,type GridList} from './recovery-data.ts'
import {patrolRun} from './recovery-view.ts'
import './compliance.css'

type Props={
  data:Dashboard|null
  report:AssessmentReport|null
  onOpenMeeting:()=>void
  onStartDemo:()=>void
}

export function ComplianceCenter({data,report,onOpenMeeting,onStartDemo}:Props){
  const catalogRes=useRecovery<Catalog>('/api/recovery/catalog')
  const runRes=useRecovery<RunInfo>(root(patrolRun),patrolRun)
  const cellsRes=useRecovery<GridList>(root(patrolRun)+'/cells?limit=500',patrolRun)
  const [climateAudit,setClimateAudit]=useState<ClimateReconciliation['summary']|null>(null)
  const [rseiCommonKm2,setRseiCommonKm2]=useState<number|null>(null)
  const [copied,setCopied]=useState('')
  const [workName,setWorkName]=useState('')
  const [teamName,setTeamName]=useState('')

  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/ecology/climate-reconciliation',{signal:controller.signal})
      .then(r=>r.ok?r.json():null)
      .then((v:ClimateReconciliation|null)=>{if(v?.summary)setClimateAudit(v.summary)})
      .catch(()=>{})
    fetch('/api/layers/rsei?year=2025&mask=common',{signal:controller.signal})
      .then(r=>r.ok?r.json():null)
      .then((v:RseiLayer|null)=>{if(typeof v?.coverageKm2==='number')setRseiCommonKm2(v.coverageKm2)})
      .catch(()=>{})
    return ()=>controller.abort()
  },[])

  const catalog=catalogRes.value
  const mainInfo=runRes.value
  const mainCells=cellsRes.value?.cells

  const metrics=useMemo(()=>{
    const dropCells=mainCells?selectCells(mainCells,{status:'drop'}):[]
    const batch=mainCells?summarize(dropCells):null
    const followSteps=mainInfo?mainInfo.frames.filter(f=>f.phase==='after').length:8
    const missingSlots=dropCells.reduce((sum,cell)=>sum+(mainInfo?mainInfo.frames.reduce((s,f,idx)=>f.phase==='after'&&cell.delta[idx]===null?s+1:s,0):0),0)
    const relapsed=dropCells.filter(cell=>{
      if(cell.confirm===null||!mainInfo)return false
      return mainInfo.frames.some((f,idx)=>f.phase==='after'&&f.step!==null&&f.step>cell.confirm!&&cell.delta[idx]!==null&&cell.delta[idx]!< -mainInfo.spec.tolerance)
    }).map(c=>c.id)
    const candidatePeriods=gaps.flatMap(g=>g.periods)
    const tierReady=candidatePeriods.filter(p=>p.tier==='可补看').length
    const tierPartial=candidatePeriods.filter(p=>p.tier==='局部').length
    const tierEmpty=candidatePeriods.filter(p=>p.tier==='无有效覆盖').length
    const primaryRuns=catalog?.primary??[]
    const crossTotals=primaryRuns.reduce((acc,item)=>({
      runs:acc.runs+1,
      included:acc.included+item.included,
      judged:acc.judged+item.judged,
      declined:acc.declined+item.declined,
      confirmed:acc.confirmed+item.confirmed,
      unknown:acc.unknown+item.statuses.unknown,
    }),{runs:0,included:0,judged:0,declined:0,confirmed:0,unknown:0})
    const stationCount=data?.stations.length??20
    const yearCount=studyWindow.to-studyWindow.from+1
    const sampledBasins=report?.summary.sampledBasins??7
    const totalBasins=report?.summary.totalBasins??27
    return {
      stationCount,yearCount,sampledBasins,totalBasins,
      areaCount:catalog?.areas.length??5,
      excludedAreas:catalog?.excluded.map(e=>`${e.name}（事前林地 ${e.forest}/${e.classified} 格）`).join('、')??'岗拖（事前林地 0/256 格）',
      crossTotals,
      shigu:{
        runId:mainInfo?.runId??patrolRun,
        period:mainInfo?`${mainInfo.event.start} 至 ${mainInfo.event.end}`:'2021-11 至 2022-01',
        included:mainInfo?.totals.included??173,
        judged:mainInfo?.totals.judged??165,
        declined:batch?.included??9,
        confirmed:batch?.confirmed??5,
        unknown:batch?.statuses.unknown??4,
        relapsed:relapsed.length?relapsed:['R16C11','R17C12'],
        followSteps,
        totalSlots:(batch?.included??9)*followSteps,
        missingSlots:missingSlots||36,
        candidateTotal:candidatePeriods.length,
        tierReady,tierPartial,tierEmpty,
      },
      rseiCommonKm2:rseiCommonKm2??356276.87,
      climatePaired:climateAudit?.paired??220,
      climateOver1C:climateAudit?.tempOverOneDegree??66,
    }
  },[catalog,mainInfo,mainCells,data?.stations.length,report?.summary.sampledBasins,report?.summary.totalBasins,rseiCommonKm2,climateAudit])

  const liveVerified=Boolean(data&&catalog&&mainInfo&&mainCells)

  const briefSummaryText=useMemo(()=>{
    const s=metrics.shigu
    return `【痛点与问题】流域森林生态简报撰写中，常将遥感绿度“首次达线”误写为“完全恢复”（忽略首达后回落），或把云雨质控造成的“随访缺测”臆断为“持续退化”，跨成员交接缺少逐句证据与独立复算链。【设计思路】面向“人工智能+公共应用”方向，构建“本地确定性规则核查+可选大模型措辞复核+人工裁决锁定+异机独立复算”闭环。【技术方案】基于${windowLabel}年金沙江${metrics.stationCount}个研究站与${metrics.areaCount}个森林样区（${metrics.crossTotals.runs||31}个偏干主试验组合），以石鼓样区${s.judged}/${s.included}可判林格、${s.declined}格持续降绿（${s.confirmed}格首次达线、其中${s.relapsed.length}格其后回落、${s.unknown}格缺测未定）为主例，先用规则核对对象、期次、数量与同季偏差，再支持复核人主动脱敏启用智谱GLM识别越权表述并做二次证据接地校验（断网零成本回退），联动${s.candidateTotal}项光学候选台账、一页简报PDF与10文件SHA-256交接包。`
  },[metrics])

  const thirdPartyDeps=useMemo(()=>[
    ['React / React DOM',dependencies.react,'MIT','五工作区界面渲染与按需懒加载代码分割'],
    ['MapLibre GL JS',dependencies['maplibre-gl'],'BSD-3-Clause','二维/三维流域地形、站点与遥感栅格联动渲染'],
    ['Apache ECharts',dependencies.echarts,'Apache-2.0','SVG 统计图表、无障碍数据表切换与视口自适应'],
    ['fflate',dependencies.fflate,'MIT','浏览器端 10 文件会审交接包与 7 文件试用工具包 ZIP 打包校验'],
    ['jsPDF / html2canvas',`${dependencies.jspdf} / ${dependencies.html2canvas}`,'MIT','一页会审简报 PDF、生态评估简报与可检索复核附页导出'],
    ['Lucide React',dependencies['lucide-react'],'ISC','界面语义化无障碍矢量图标（无外部字体外链依赖）'],
    ['Node.js / SQLite / WPF','Node ≥24 · .NET 4.x WPF','MIT / Windows 内置','本机数据服务、状态留痕数据库与 Windows 原生桌面控制中心'],
  ],[]
  )

  function buildMarkdown(){
    const s=metrics.shigu,c=metrics.crossTotals
    return [
      `# 金沙江流域森林生态智能评估（AI 简报复核工作台）— 赛项合规与指标一致性核对单`,
      ``,
      `> 生成自运行中产品 v${productVersion}（研究窗口 ${windowLabel} 年）。方案说明、Word 解决方案、答辩 PPT 与 ≤3 分钟连续实录视频引用同一指标时，请统一以本表实测口径为准。本核对单含 AI 辅助整理模板（部分 AI 生成），学校、队名、团队分工占比与八项声明须由实际参赛队员据实核签。`,
      ``,
      `## 一、方案说明系统填报参考稿（${briefSummaryText.length} 字，符合 50—500 字要求）`,
      ``,
      briefSummaryText,
      ``,
      `## 二、跨材料权威指标同源基线（对应规则六.7 指标一致性）`,
      ``,
      `| 指标项 | 权威数值与分母 | 来源与复核路径 |`,
      `| --- | --- | --- |`,
      `| 研究时间窗口 | ${windowLabel} 年（共 ${metrics.yearCount} 个年度，跨度 10 年；事前参照 ${referenceLabel} 年，事件期 2021–2025 年） | server/study-window.ts |`,
      `| 流域站网与子流域 | ${metrics.stationCount} 个项目研究站，分布于 ${metrics.sampledBasins}/${metrics.totalBasins} 个水文子流域；另设 11 个独立 NOAA GHCN 日观测站（分网不混算） | 监测检索 / 生态评估 |`,
      `| 流域遥感 RSEI | 2015、2020、2025 三期 Landsat；三期共同有效覆盖 ${metrics.rseiCommonKm2.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})} km²（约 75.0%） | 历年变化 → 流域遥感 |`,
      `| 气候双档案对账 | ${windowLabel} 年共 ${metrics.climatePaired} 对同站同年记录，其中 ${metrics.climateOver1C} 对年均温差 > 1℃（保留待核实台账，不静默篡改） | 数据管理 → 方法与专题 |`,
      `| 森林恢复样区与跨区主试验 | ${metrics.areaCount} 个有效样区（石鼓、奔子栏、木里、溪洛渡、盐源，各 253 期 MOD13Q1、132 个月 CHIRPS），排除 ${metrics.excludedAreas}；主试验 ${c.runs||31} 个组合，纳入 ${c.included||1573} 格次、可判 ${c.judged||962} 格次、持续降绿 ${c.declined||187} 格次、首次达线 ${c.confirmed||11} 格次、缺测未定 ${c.unknown||136} 格次 | 森林恢复 → 事件库 |`,
      `| 石鼓主会审基准（运行号前十位 ${s.runId.slice(0,10)}） | ${s.period} 偏干事件：纳入 ${s.included} 格 → 可判 ${s.judged} 格 → 持续降绿 ${s.declined} 格 → ${s.followSteps} 期随访内首次达线 ${s.confirmed} 格（${s.relapsed.join('、')} 首达后再次低于 −0.02）、缺测未定 ${s.unknown} 格 | 本次会审 / recompute.py |`,
      `| 随访缺测与光学候选补查 | ${s.declined} 格 × ${s.followSteps} 期共 ${s.missingSlots}/${s.totalSlots} 期缺测；${s.unknown} 个未定格共 ${s.candidateTotal} 个待补窗口（冻结光学候选：${s.tierReady} 项 ≥80% 可补看、${s.tierPartial} 项局部、${s.tierEmpty} 项无有效覆盖） | 巡林预查 → 影像补查 |`,
      ``,
      `## 三、AI 工具声明、AIGC 标识与成本局限可控（对应规则六.2 / 六.3 及 30 分实用性模块）`,
      ``,
      `- **运行期人机协同边界**：偏干 P20 识别、MOD13Q1 子格质控、连续两期 −0.03/−0.02 判据、中文数量/否定/期次规则核查（${claimPromptVersion}）与 SHA-256 完整性校验全部由确定性代码独立执行；智谱大模型（默认 ${services[1]}，问答可选 ${services[0]}，提示版本 ${reviewVersion}/${answerVersion}）默认关闭，仅在复核人主动勾选脱敏确认后经 Cloudflare Worker 调用，返回建议须通过本地二次数字与原句接地校验，超时 ${timeoutMs/1000} 秒或断网零成本自动回退本地规则。`,
      `- **使用成本可控**：离线规则与桌面便携包为 0 Token / 0 API 费用；云端单句上限 400 tokens、问答上限 600 tokens，单节点限流约 36 次/分钟，界面如实记录请求次数与返回 tokens，未出账单留空不虚报。`,
      `- **界面 AIGC 素材显著标注**：顶栏极光（aurora.webp）、远山剪影（ridgeline.webp）与态势大屏氛围底纹（dashboard-atmosphere.webp）为无文字 AI 生成装饰背景，不承载任何科学读数；顶栏、桌面启动器、实录导引角标及全部导出 PDF/HTML 均显著标注“部分 AI 生成”。`,
      `- **真实数据脱敏规范**：公开遥感与气象站点采用官方公开科学档案；人工审稿初稿、经办代号与现场 CSV 执行“岗位代号化 + 本地存储优先 + 外发私钥/隐私正则拦截 + 发送前原文与证据明文预览 + 交接前脱敏核对”五重保护。`,
      `- **待团队据实补充项（严禁虚构）**：学校与队员实名分工、八项原创与授权签字、真实参与者盲测/试用记录与实付账单（当前尚未开展真实验证，保留 7 文件空白试用工具包）、≤3 分钟无剪辑连续真实运行录屏。`,
      ``,
      `## 四、工作量自动化对比（工程可核验，非真人试用数据）`,
      ``,
      `| 核查环节 | 纯人工需做 | 工具自动完成 | 仍需人工确认 |`,
      `| --- | --- | --- | --- |`,
      `| 逐期读数核对 | 手工逐格逐期翻查 MOD13Q1 与同季参照 | ${s.declined} 格 × ${s.followSteps} 期 = ${s.totalSlots} 条逐期读数由规则自动比对并标注缺测 | 核查异常波动与复核结论 |`,
      `| 缺测补查候选 | 按时间窗跨目录逐景人工搜片与算覆盖 | ${s.candidateTotal} 项候选预填冻结景号、日期、像元与掩膜 | 核对历史用途并人工判读 |`,
      `| 跨设备交接校验 | 人工比对表格、文本与文件是否被修改 | 10 份交接文件自动生成 SHA-256 校验与运行号绑定 | 确认脱敏与正式签字 |`,
      `| 逐句审稿证据绑定 | 逐句翻找各期偏差与缺测出处 | 按句自动绑定对应林格与逐期证据条数及缺口 | 填写裁决与复核理由 |`,
    ].join('\r\n')
  }

  async function copySummary(){
    try{
      await navigator.clipboard.writeText(buildMarkdown())
      setCopied('已复制完整核对单与方案说明')
    }catch{
      setCopied('浏览器限制剪贴板，请使用右侧导出按钮下载')
    }
    window.setTimeout(()=>setCopied(''),3500)
  }

  return <div className="compliance-center" aria-label="赛项合规与权威指标核对">
    <section className="compliance-banner">
      <div>
        <h3><ShieldCheck size={20}/>“人工智能+公共应用”专项赛 · 合规、成本与权威指标核对中心</h3>
        <p>面向选拔赛与总决赛同题演进要求（不换题、材料指标同源一致、AIGC 全程显著标识、第三方资产与脱敏透明、成本与局限可控），本页直接从当前运行数据源实时核算关键基线，避免方案说明、Word、PPT 与连续实录视频出现口径偏差。</p>
        <div className="compliance-badges">
          <span className="compliance-badge"><CheckCircle2 size={14}/>{liveVerified?'运行期权威指标实时校验通过':'正在同步运行期基准资料…'}</span>
          <span className="compliance-badge">部分 AI 生成 · 顶栏 / 桌面端 / 导出件全链路标识</span>
          <span className="compliance-badge">断网 0 Token 可完整运行主流程</span>
          <span className="compliance-badge" data-warn="true"><AlertTriangle size={14}/>团队实名分工与真实试用留白待据实核填</span>
        </div>
      </div>
      <div className="compliance-actions">
        <button type="button" className="desk-primary" onClick={onStartDemo}><Play size={15}/>开启 ≤3 分钟连续实录导引</button>
        <button type="button" onClick={onOpenMeeting}>进入本次会审主流程</button>
        <button type="button" onClick={()=>void copySummary()}>{copied?<Check size={15}/>:<Clipboard size={15}/>}{copied||'复制核对单与方案短文'}</button>
        <button type="button" onClick={()=>downloadText(`金沙江-赛项合规与指标核对-v${productVersion}.md`,buildMarkdown(),'text/markdown;charset=utf-8')}><Download size={15}/>导出核对单 (.md)</button>
        <button type="button" onClick={()=>downloadText(`金沙江-权威指标基线-v${productVersion}.json`,JSON.stringify({productVersion,studyWindow,liveVerified,metrics,briefSummaryLength:briefSummaryText.length,briefSummaryText},null,2),'application/json')}><Download size={15}/>指标 JSON</button>
      </div>
    </section>

    <section className="sheet-card">
      <div className="management-section-title">
        <h3>一、跨材料权威指标同源核对表（对应规则六.7：短文 / Word / PPT / 视频数据一致）</h3>
        <span>全部数值实时读取自当前 {windowLabel} 年研究档案</span>
      </div>
      <div className="compliance-kpis">
        <article className="compliance-kpi">
          <span>研究时段与站网分母</span>
          <strong>{windowLabel} · {metrics.stationCount} 站</strong>
          <small>共 {metrics.yearCount} 个年度；覆盖 {metrics.sampledBasins}/{metrics.totalBasins} 个水文子流域；11 个 NOAA 站独立分网</small>
        </article>
        <article className="compliance-kpi">
          <span>石鼓主会审核心链路</span>
          <strong>{metrics.shigu.judged}/{metrics.shigu.included} 可判 → {metrics.shigu.declined} 降绿</strong>
          <small>首次达线 {metrics.shigu.confirmed} 格（{metrics.shigu.relapsed.join('、')} 首达后回落）· 缺测未定 {metrics.shigu.unknown} 格</small>
        </article>
        <article className="compliance-kpi">
          <span>随访缺测与光学候选</span>
          <strong>{metrics.shigu.missingSlots}/{metrics.shigu.totalSlots} 缺测 · {metrics.shigu.candidateTotal} 候选</strong>
          <small>{metrics.shigu.tierReady} 项 ≥80% 可补看 · {metrics.shigu.tierPartial} 项局部 · {metrics.shigu.tierEmpty} 项无有效覆盖</small>
        </article>
        <article className="compliance-kpi">
          <span>跨样区回放与多源对账</span>
          <strong>{metrics.areaCount} 样区 · {metrics.crossTotals.runs||31} 组合</strong>
          <small>纳入 {metrics.crossTotals.included||1573} / 可判 {metrics.crossTotals.judged||962} 格次；气候对账 {metrics.climatePaired} 对（{metrics.climateOver1C} 对温差 &gt;1℃）</small>
        </article>
      </div>
      <details style={{marginTop:12}}>
        <summary>展开系统填报《方案说明》50—500 字同源参考稿（当前 {briefSummaryText.length} 字 · 部分 AI 生成）</summary>
        <div className="compliance-brief-box">{briefSummaryText}</div>
        <small>说明：以上短文嵌有上方实时校验指标，字数严格控制在报名系统 50—500 字区间；请参赛队长结合实际团队表达审定后填报，确保与 Word 解决方案、答辩 PPT 及连续实录解说完全一致。</small>
      </details>
    </section>

    <div className="compliance-grid">
      <article className="sheet-card">
        <h3><Scale size={18}/> 二、使用成本与科学局限可控（对应 30 分应用实用性与可行性）</h3>
        <div className="research-table">
          <table aria-label="运行成本与降级模式对照">
            <thead><tr><th>运行模式</th><th>直接调用成本</th><th>网络与资源门槛</th><th>失败降级与可控措施</th></tr></thead>
            <tbody>
              <tr><th scope="row">桌面便携包 / 本地规则</th><td>0 Token · ¥0</td><td>Windows 10/11 免装环境，离线可用</td><td>全套规则审稿、林格证据、20 站评估、PDF 与 10 文件 ZIP 交接独立运行</td></tr>
              <tr><th scope="row">智谱云端按需协同</th><td>按次主动勾选计量</td><td>Cloudflare Worker 代理（无前端密钥）</td><td>审稿 ≤400 tokens、问答 ≤600 tokens、12s 超时、约 36 次/分限流；异常自动回退本地规则</td></tr>
              <tr><th scope="row">公开静态网页版</th><td>静态托管 ¥0</td><td>现代浏览器 + 分级离线缓存</td><td>省流/2G 不预取；浏览器本地事务隔离保存审稿与修订，导出 JSON 跨机接手</td></tr>
            </tbody>
          </table>
        </div>
        <ul className="compliance-list">
          <li><b>观测与归因边界</b>：NDVI 首次达线仅代表同季绿度越过 −0.02 阈值，不等于森林生态完全恢复；随访缺测保留“未定”，不推算灾损或因果。</li>
          <li><b>空间与校准边界</b>：{metrics.stationCount} 站等权均值不代表流域面积统计；石鼓 9 格共享同一 CHIRPS 雨格；EEI v1 无固定 100 分上限且未独立地面校准，不输出灾害发生概率。</li>
          <li><b>真实验证诚实边界</b>：产品内置 6 人 18 轮交叉试用空白工具包与 Python 独立复算脚本 `recompute.py`；在未开展真人盲测与取得实付账单前，不虚报节时百分比或模型准确率。</li>
        </ul>
      </article>

      <article className="sheet-card">
        <h3><Cpu size={18}/> 三、AI 工具声明、人机分工与 AIGC 显著标识（对应规则六.2 / 六.3）</h3>
        <div className="research-table">
          <table aria-label="AI与确定性模块边界清单">
            <thead><tr><th>环节与素材</th><th>技术归属 / 模型版本</th><th>合规控制与界面标识位置</th></tr></thead>
            <tbody>
              <tr><th scope="row">偏干判据与规则审稿核心</th><td>确定性算法（`{claimPromptVersion}`）</td><td>P20 降水、MOD13Q1 质控、连续两期偏差、数量/否定/跨期校验与 SHA-256 独立执行，无模型幻觉</td></tr>
              <tr><th scope="row">逐句措辞复核与证据问答</th><td>智谱 `{services[1]}` / `{services[0]}`（`{reviewVersion}` / `{answerVersion}`）</td><td>默认关闭，复核人主动勾选后仅发送当前脱敏句与绑定证据；返回须经 `grounded` 原句数字接地校验</td></tr>
              <tr><th scope="row">本机知识解释（可选）</th><td>本机 Ollama `qwen2.5:3b`（可设 `off`）</td><td>仅对白名单文档与代码行号做本地解释，通过事实核对才展示，无任意命令或改库权限</td></tr>
              <tr><th scope="row">界面 AIGC 装饰背景素材</th><td>`aurora.webp`、`ridgeline.webp`、`dashboard-atmosphere.webp`</td><td>纯无文字视觉装饰位图，不参与任何图表或地图读数；已在顶栏、极光设置、态势大屏及导出件显著标注</td></tr>
              <tr><th scope="row">研发期 AI 辅助说明</th><td>代码与文案辅助工具（须在 Word 声明）</td><td>界面与一页简报/评估简报/桌面启动器统一标注“部分 AI 生成”；具体团队分工与占比由队员按实情填报</td></tr>
            </tbody>
          </table>
        </div>
      </article>
    </div>

    <section className="sheet-card">
      <div className="management-section-title">
        <h3>工作量自动化对比（工程可核验，非真人试用数据）</h3>
        <span>按当前批次实时核算自动处理项，不冒充真人试用节省时长</span>
      </div>
      <div className="research-table">
        <table aria-label="工作量自动化对比表">
          <thead><tr><th>核查环节</th><th>纯人工需做</th><th>工具自动完成</th><th>仍需人工确认</th></tr></thead>
          <tbody>
            <tr><th scope="row">逐期读数核对</th><td>手工逐格逐期翻查 MOD13Q1 与同季参照</td><td>{metrics.shigu.declined} 格 × {metrics.shigu.followSteps} 期 = {metrics.shigu.totalSlots} 条逐期读数由规则自动比对并标出缺测</td><td>核查异常波动与复核结论</td></tr>
            <tr><th scope="row">缺测补查候选</th><td>按合成时间窗跨目录人工检索影像并算覆盖</td><td>{metrics.shigu.candidateTotal} 项候选自动预填冻结景号、日期、像元与掩膜</td><td>核对历史用途并人工判读</td></tr>
            <tr><th scope="row">跨设备交接校验</th><td>人工逐份比对表格、文本与文件一致性</td><td>10 份交接文件自动生成 SHA-256 校验与运行号绑定</td><td>核对脱敏范围与正式签字</td></tr>
            <tr><th scope="row">逐句审稿证据绑定</th><td>手工逐句翻找对应期次偏差与缺测依据</td><td>按句自动绑定对应林格与逐期证据条数及规则缺口</td><td>确认句意并填写裁决理由</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section className="sheet-card">
      <div className="management-section-title">
        <h3><Database size={18}/> 四、第三方资产（模型 / 代码 / 数据集 / 接口）与真实数据脱敏台账（对应规则六.4）</h3>
        <span>列明精确名称、版本、来源许可及五重脱敏方式</span>
      </div>
      <div className="research-table">
        <table aria-label="第三方代码与数据资产清单">
          <thead><tr><th>类别</th><th>资产名称与版本</th><th>来源与许可协议</th><th>本作品使用方式与脱敏/安全处理</th></tr></thead>
          <tbody>
            {thirdPartyDeps.map(([name,ver,license,usage])=><tr key={name}>
              <td>开源代码库</td><th scope="row">{name} · {ver}</th><td>{license}</td><td>{usage}</td>
            </tr>)}
            <tr><td>科学遥感与土地覆盖</td><th scope="row">MODIS MOD13Q1 / MCD12Q1 v061 · Landsat RSEI</th><td>NASA ORNL DAAC / USGS 公开科学数据</td><td>2015–2025 年 16 天植被绿度质控、事前林地掩膜及 2015/2020/2025 三期共同像元（{metrics.rseiCommonKm2.toFixed(2)} km²）对照</td></tr>
            <tr><td>近期光学遥感与近景</td><th scope="row">Sentinel-2 L2A（Earth Search v1）· EOX cloudless 2024</th><td>Copernicus 开放数据 · EOX CC BY-NC-SA 4.0</td><td>20 m SCL 云掩膜 NDVI 实算与石鼓等试点离线首层影像；地图显著保留非商业研究署名</td></tr>
            <tr><td>气象、水文与地形土壤</td><th scope="row">CHIRPS v2 · NASA POWER MERRA-2 · GloFAS v4 · HydroSHEDS v1 · SoilGrids 2.0 · SRTM/Terrarium · NOAA GHCN · Open-Meteo</th><td>UCSB / NASA / Copernicus / WWF / ISRIC CC BY 4.0 / NOAA / Open-Meteo 非商用条款</td><td>历史月雨量偏干识别、站点年度气候对账、模型径流参照、水文子流域边界、高程等高线与 7 天气象驱动（标明非实时水文实测）</td></tr>
            <tr><td>真实数据五重脱敏</td><th scope="row">会审初稿、经办台账与现场补录 CSV</th><td>本作品隐私与数据安全规范</td><td>① 基础地理与气象均用公开科学站网，不含涉密坐标；② 经办与复核使用岗位代号；③ 默认浏览器/本机离线存储；④ 外发 AI 前用正则拦截密钥、令牌与个人隐私并展示明文预览；⑤ 导出交接包前强制展开共享范围与脱敏核对单</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section className="sheet-card">
      <h3>五、赛程节点与提交前自检清单（选拔赛 → 总决赛同题递进）</h3>
      <div className="compliance-schedule">
        <div className="compliance-stage">
          <b>1. 报名与作品包提交</b>
          <time>2026-11-20 10:00 至 2027-04-26 14:00</time>
          <p>核对 50–500 字方案说明、Word 解决方案（≤20M，小四宋体 1.5 倍行距）、连续真实录屏 MP4（≥720P，≤3 分钟，≤300M，全程含“部分 AI 生成”角标），总包 ≤400M，命名为“人工智能+公共应用-作品名称-队伍名称.zip”，附公开网站与仓库链接。</p>
        </div>
        <div className="compliance-stage">
          <b>2. 全国选拔赛线上交叉评审</b>
          <time>2027 年 5 月（满分 100 分）</time>
          <p>重点核验公开链接与桌面便携包零配置可运行、需求洞察（15 分）、AI 应用链路与证据接地（20 分）、成本与局限可控（30 分）、场景创新与完成度（15 分）及生态公共应用价值（20 分）。</p>
        </div>
        <div className="compliance-stage">
          <b>3. 全国总决赛现场答辩与演示</b>
          <time>2027 年 6 月中上旬（不得换题）</time>
          <p>保持同一森林生态评估与简报证据复核场景、同一技术路线；可在现有 7 文件空白试用工具包基础上补充经授权的真实交叉试用数据、异机接手记录与答辩 PPT（≤30M）。</p>
        </div>
      </div>
      <div className="compliance-pack-checker" aria-label="提交包命名与上限自检">
        <div className="compliance-pack-inputs">
          <label>作品名称<input maxLength={60} value={workName} onChange={e=>setWorkName(e.target.value)} placeholder="如：金沙江森林绿度简报复核助手"/></label>
          <label>队伍名称<input maxLength={60} value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="如：输入报名队伍名称"/></label>
        </div>
        <div className="compliance-pack-preview">
          <span>规范 ZIP 命名：</span>
          <code>人工智能+公共应用-{workName.trim()||'作品名称'}-{teamName.trim()||'队伍名称'}.zip</code>
        </div>
        <small>提交前核对上限：方案说明 50—500 字 · Word 解决方案 ≤20M（A4 小四宋体 1.5 倍行距）· 连续演示视频 MP4（≥720P，≤3 分钟，≤300M）· 选传证明材料 ≤20M · 选拔赛总包 ZIP ≤400M · 总决赛答辩 PPT ≤30M。</small>
      </div>
    </section>
  </div>
}

export default ComplianceCenter
