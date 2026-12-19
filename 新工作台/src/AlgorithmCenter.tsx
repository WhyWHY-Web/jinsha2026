import {studyRows,windowLabel} from '../server/study-window.ts'
import { useEffect,useMemo,useRef,useState } from 'react'
import { ArrowDown,BrainCircuit,CheckCircle2,Download,Layers3,Play,Satellite,Workflow } from 'lucide-react'
import type { Dashboard,Point } from './data'
import type { AgentAction,EcologyOptions } from './ecology-types'
import { learningModelNames,learningResultsCsv,planLearningValidation,type LearningGroup,type LearningModel,type LearningResult,type LearningPrediction,type LearningValidation } from './learning'
import { downloadText } from './assessment-export'
import { ProcessCoupling } from './ProcessCoupling'
import './algorithms.css'

const methods=[
  {id:'forest',name:'随机森林 RF',family:'机器学习',state:'可运行回测',purpose:'从连续三年 NDVI 学习下一年的非线性关系，与保持基线比较。',input:'年度站点 NDVI；实验使用 24 棵树、最大深度 5。',validation:'末期留出、滚动年份及整水文子流域留出；MAE、RMSE、R² 与保持基线。',url:'https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.RandomForestRegressor.html'},
  {id:'mlp',name:'双隐层神经网络 MLP',family:'深度学习',state:'可运行回测',purpose:'使用 3 → 12 → 6 → 1 网络拟合 NDVI 时序，展示真实训练损失。',input:'连续三年 NDVI；标准化参数只在训练集拟合。',validation:'固定种子、240 轮训练；各折独立标准化，支持年份与整子流域隔离。',url:'https://scikit-learn.org/stable/modules/neural_networks_supervised.html'},
  {id:'svr',name:'线性 ε-SVR · 实验版',family:'机器学习',state:'可运行回测',purpose:'使用 ε 不敏感损失拟合下一年 NDVI；浏览器内线性原始目标优化。',input:'连续三年 NDVI；训练集标准化，600 轮固定步长衰减子梯度，ε=0.05（标准化空间）。',validation:'时间 / 子流域隔离，与保持基线比较；不是核 SVM 分类器。',url:'https://scikit-learn.org/stable/modules/generated/sklearn.svm.LinearSVR.html'},
  {id:'boost',name:'梯度提升回归树 · 实验版',family:'机器学习',state:'可运行回测',purpose:'逐轮学习 NDVI 预测残差，展示训练损失。',input:'连续三年 NDVI；60 棵深度 2 回归树，学习率 0.08。',validation:'时间 / 子流域隔离；本机实现普通梯度提升树，未运行 XGBoost 软件。',url:'https://scikit-learn.org/stable/modules/ensemble.html#gradient-boosting'},
  {name:'CNN / U-Net',family:'深度学习',state:'待标注影像',purpose:'森林覆盖、退化斑块与遥感地物语义分割。',input:'已校准多光谱影像、云掩膜与像元标注。',validation:'按区域隔离影像块，以 IoU / F1 核查分割。',url:'https://arxiv.org/abs/1505.04597'},
  {id:'lstm',name:'年度序列 LSTM · 实验版',family:'深度学习',state:'可运行回测',purpose:'通过输入、遗忘、输出门与细胞状态学习前三年到下一年的 NDVI 关系。',input:'三步年度单变量序列，6 个隐藏单元，180 轮反向传播；非 ConvLSTM 影像模型。',validation:'每折独立训练 / 标准化，与保持基线比较；年度短序列不足以证明长期预测能力。',url:'https://www.bioinf.jku.at/publications/older/2604.pdf'},
  {name:'Transformer',family:'深度学习',state:'待多源样本',purpose:'研究长时间依赖与多源特征融合。',input:'统一时空编码的遥感、气象与地面样本。',validation:'独立区域与时间验证，报告误差与外推限制。',url:'https://arxiv.org/abs/1706.03762'},
]
const processModels=[['SCS-CN 产流','事件产流与覆盖变化','单次降雨、林地 / 其他 CN、背景林地比例','可运行参数实验'],['RUSLE 因子公式','长期平均年坡面侵蚀','用户提供 R、K、LS、C、P；本地校准待完成','可运行参数实验'],['覆盖碳库汇总','覆盖变化下碳储量比较','用户提供两类覆盖四碳库合计密度与情景面积','可运行参数实验'],['完整 SWAT / InVEST / Biome-BGC','分布式过程与服务模型','完整驱动、工程参数、软件引擎及独立校准','尚未接入引擎']]
const num=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:5})
const validationNames={holdout:'末期年份留出',rolling:'滚动年份验证',subbasin:'整子流域与末期年份留出'}
function baselineComparison(mae:number,baseline:number,label='上一年保持') {
  const difference=baseline-mae
  return difference===0?'MAE 与'+label+'基线相同':`MAE 比${label}${difference>0?'降低':'增加'} ${num(Math.abs(difference))}${baseline>0?'（'+(Math.abs(difference)/baseline*100).toFixed(2)+'%）':'；基线误差为零，不计算相对百分比'}`
}

export function AlgorithmCenter({data,onData,onAssess,onLocate,onPreview,onTestSelect,selectedStation,researchScope,eligible,scopeName}:{researchScope:string;eligible?:string[];scopeName?:string;data:Dashboard|null;onData:(tab:NonNullable<AgentAction['tab']>)=>void;onAssess:(task?:'current'|'change')=>void;onLocate:(station:string,year:number)=>void;onPreview:(rows:LearningPrediction[])=>void;onTestSelect:(id:string)=>void;selectedStation:string|null}) {
  const [tab,setTab]=useState<'architecture'|'catalog'|'experiment'|'process'>('architecture')
  const [family,setFamily]=useState('全部'),[zone,setZone]=useState(researchScope==='basin'?'all':'current'),[model,setModel]=useState<LearningModel>('forest')
  const [result,setResult]=useState<LearningResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [validation,setValidation]=useState<LearningValidation>('holdout'),[groups,setGroups]=useState<LearningGroup[]|null>(null)
  const [groupError,setGroupError]=useState(''),[groupRetry,setGroupRetry]=useState(0),[runInputs,setRunInputs]=useState<Record<string,Point[]>>({})
  const [progress,setProgress]=useState(''),[runMeta,setRunMeta]=useState<{id:string;at:string;scope:string}|null>(null)
  const [testStation,setTestStation]=useState(''),[testYear,setTestYear]=useState(0),[mapOpen,setMapOpen]=useState(false)
  const worker=useRef<Worker|null>(null)
  useEffect(()=>()=>worker.current?.terminate(),[])
  useEffect(()=>{
    if(tab!=='experiment' || validation!=='subbasin' || groups)return
    const controller=new AbortController();setGroupError('')
    fetch('/api/ecology/options',{signal:controller.signal}).then(response=>{
      if(!response.ok)throw new Error('水文子流域归属读取失败，请重试。')
      return response.json() as Promise<EcologyOptions>
    }).then(value=>{
      if(!Array.isArray(value.regions))throw new Error('水文子流域归属格式无效。')
      setGroups(value.regions.filter(region=>region.kind==='subbasin').map(region=>({id:region.id,name:region.name,kind:'subbasin',stationIds:region.stationIds ?? []})))
    }).catch(error=>{if(!controller.signal.aborted)setGroupError(error.message)})
    return ()=>controller.abort()
  },[tab,validation,groups,groupRetry])
  const stations=useMemo(()=>data?.stations.filter(station=>zone==='current'?eligible?.includes(station.id):zone==='all' || station.zone===zone) ?? [],[data,zone,eligible])
  const history=useMemo(()=>Object.fromEntries(stations.map(station=>[station.id,studyRows(data?.ndviHistory?.[station.id] ?? [])])),[data,stations])
  const preflight=useMemo(()=>{
    if(validation==='subbasin' && !groups)return {plan:null,error:groupError || '正在读取真实水文子流域归属…'}
    try{return {plan:planLearningValidation(history,{validation,groups:groups ?? []}),error:''}}
    catch(error){return {plan:null,error:(error as Error).message}}
  },[history,validation,groups,groupError])
  function reset(){worker.current?.terminate();worker.current=null;setBusy(false);setResult(null);setRunMeta(null);setRunInputs({});setMapOpen(false);setTestStation('');setTestYear(0);setProgress('');setError('');onPreview([])}
  function run() {
    if(!preflight.plan || busy)return
    reset();setBusy(true);setProgress('校验样本与建立训练分组')
    const inputs=structuredClone(history),meta={id:crypto.randomUUID(),at:new Date().toISOString(),scope:zone==='current'?researchScope:zone}
    let current:Worker
    try{current=new Worker(new URL('./learning.worker.ts',import.meta.url),{type:'module'});worker.current=current}
    catch{setBusy(false);setError('浏览器无法启动计算线程，请使用 HTTP/HTTPS 打开工作台后重试。');return}
    current.onmessage=(event:MessageEvent<{result?:LearningResult;error?:string;progress?:string}>)=>{
      if(current!==worker.current)return
      if(event.data.progress){setProgress(event.data.progress);return}
      if(event.data.result){setResult(event.data.result);setRunInputs(inputs);setRunMeta(meta);setTestYear(event.data.result.testYears.at(-1)!);setMapOpen(true);setTestStation('')}
      setError(event.data.error ?? '');setBusy(false);current.terminate();worker.current=null
    }
    current.onerror=()=>{if(current!==worker.current)return;setError('研究计算未完成，请重试。');setBusy(false);current.terminate();worker.current=null}
    current.postMessage({history:inputs,model,options:{validation,groups:groups ?? []}})
  }
  function cancel(){worker.current?.terminate();worker.current=null;setBusy(false);setProgress('本次计算已取消');setError('本次计算已取消，可重新运行。')}
  const testRows=result?.predictions.filter(row=>row.year===testYear) ?? []
  useEffect(()=>{onPreview(tab==='experiment' && mapOpen?testRows:[]);return()=>onPreview([])},[result,testYear,mapOpen,tab])
  const activeTestStation=testRows.some(row=>row.station===selectedStation)?selectedStation:testRows.some(row=>row.station===testStation)?testStation:testRows[0]?.station
  useEffect(()=>{if(tab==='experiment' && mapOpen && activeTestStation && activeTestStation!==selectedStation)onTestSelect(activeTestStation)},[result,testYear,mapOpen,tab,selectedStation])
  const worstFold=result?.folds.find(fold=>fold.id===result.worstFoldId)
  return <section className="algorithm-center" aria-label="算法与模型中心">
    <header className="algorithm-heading"><div><span className="eyebrow">ECOLOGICAL MODEL LAB</span><h3><BrainCircuit size={24}/>算法与生态模型</h3><p>让多源资料、生态过程和学习算法共同服务于可复核的研究。</p></div><span className="algorithm-badge">正式评估与研究实验分区展示</span></header>
    <div className="learning-controls" aria-label="生态研究任务"><button type="button" onClick={()=>onAssess('current')}>年度生态评估</button><button type="button" onClick={()=>onAssess('change')}>两期生态变化</button><button type="button" onClick={()=>setTab('experiment')}>运行真实 NDVI 回测</button><button type="button" onClick={()=>setTab('process')}>运行生态过程耦合</button></div>
    <nav className="algorithm-tabs" aria-label="算法中心内容">{([['architecture','数据—模型—应用'],['catalog','机器学习 / 深度学习'],['experiment','真实 NDVI 回测'],['process','生态过程耦合']] as const).map(([id,name])=><button type="button" aria-pressed={tab===id} key={id} onClick={()=>setTab(id)}>{name}</button>)}</nav>
    {tab==='architecture' && <>
      <div className="ecology-architecture" aria-label="生态评估体系架构">
        <section className="architecture-layer"><header><Satellite size={20}/><b>数据层</b><span>空 · 天 · 地多源观测</span></header><div className="architecture-sources"><button type="button" onClick={()=>onData('methods')}>Landsat<small>RSEI 研究档案</small></button><button type="button" onClick={()=>onData('remote')}>Sentinel-2<small>真实 NDVI 处理</small></button><button type="button" onClick={()=>onData('observations')}>气象 / 土壤<small>公开观测与栅格资料</small></button><button type="button" onClick={()=>onData('field')}>地面 / 无人机<small>手动或 CSV 导入</small></button><div>Meta 1 m 树冠高度<small>待接入与许可核验</small></div></div></section>
        <ArrowDown className="architecture-arrow" size={22}/>
        <section className="architecture-layer architecture-model"><header><BrainCircuit size={20}/><b>模型层</b><span>对齐时空尺度 → 质量核查 → 模型验证</span></header><div className="architecture-models"><article><h4>耦合生态过程</h4><p>SCS-CN 产流 · RUSLE 因子 · 覆盖碳库</p><small>共享覆盖场景的可运行参数实验；完整过程引擎与地面校准待完成</small><button type="button" onClick={()=>setTab('process')}>运行生态过程耦合</button></article><article className="architecture-core"><Workflow size={29}/><h4>生态动态评估与数字孪生工作流</h4><p>当前：经验 EEI + 独立遥感证据 + 人工修正闭环</p><small>每次运行保留范围、输入、方法与结果哈希</small><button type="button" onClick={()=>onAssess('current')}>打开生态评估</button></article><article><h4>机器学习 / 深度学习</h4><p>RF · 线性 SVR · 梯度提升树 · MLP · LSTM</p><small>五种算法使用真实年度样本训练与回测；CNN / Transformer 缺专用样本</small><button type="button" onClick={()=>setTab('experiment')}>运行真实样本回测</button></article></div></section>
        <ArrowDown className="architecture-arrow" size={22}/>
        <section className="architecture-layer"><header><Layers3 size={20}/><b>应用层</b><span>决策支持 · 评估 · 核查 · 管理 · 证据</span></header><div className="architecture-apps"><button type="button" onClick={()=>onAssess('current')}><b>典型样区监测</b><span>滑坡敏感性 · 碳密度估算 · 退化压力</span><small>当前为研究筛查；实时预警待校准</small></button><button type="button" onClick={()=>onData('field')}><b>精细化管理</b><span>指定区域 · 异常修正 · 人工补充</span><small>现场统计可导入；自动巡检与形变反演待接入</small></button></div><p className="architecture-outcome">金沙江流域生态环境评估 → 可追溯成果与研究核查线索</p></section>
      </div>
      <p className="research-notice">当前闭环：选区域 → 核对来源 → 修正或添加真实资料 → 重算 → 查看地图和指标 → 保存证据。新增现场资料保留独立来源，未经审核与时空聚合不自动进入年度 EEI。</p>
    </>}
    {tab==='catalog' && <>
      <div className="algorithm-filter" aria-label="算法类别">{['全部','机器学习','深度学习'].map(value=><button type="button" key={value} aria-pressed={family===value} onClick={()=>setFamily(value)}>{value}</button>)}</div>
      <div className="algorithm-grid">{methods.filter(method=>family==='全部' || method.family===family).map(method=><article className="sheet-card algorithm-model-card" key={method.name}><header><span>{method.family}</span><b data-ready={method.state==='可运行回测'}>{method.state}</b></header><h4>{method.name}</h4><p>{method.purpose}</p><dl><div><dt>输入</dt><dd>{method.input}</dd></div><div><dt>验证</dt><dd>{method.validation}</dd></div></dl><a href={method.url} target="_blank" rel="noreferrer">原始论文 / 官方方法说明 ↗</a>{method.id ? <button type="button" onClick={()=>{reset();setModel(method.id as LearningModel);setTab('experiment')}}>使用真实样本回测</button>:<details><summary>查看样本准备要求</summary><p>{method.input}。当前年度站点 NDVI 不能替代该任务的训练数据。可在“现场资料”导入实测记录；影像像元标注与多源长序列训练管线尚未接入。</p><button type="button" onClick={()=>onData('field')}>打开现场资料</button></details>}</article>)}</div>
      <article className="sheet-card"><h3>生态过程计算能力</h3><div className="research-table"><table aria-label="生态过程模型输入条件"><thead><tr><th>模型</th><th>研究用途</th><th>所需数据与校准</th><th>当前状态</th></tr></thead><tbody>{processModels.map(([name,purpose,input,state])=><tr key={name}><th scope="row">{name}</th><td>{purpose}</td><td>{input}</td><td>{state}</td></tr>)}</tbody></table></div><button type="button" onClick={()=>setTab('process')}>打开可运行耦合实验</button><p>正式 EEI 中的经验代理保持原方法；新增过程实验独立保存参数与结果。</p></article>
    </>}
    {tab==='experiment' && <section className="sheet-card learning-experiment"><h3>以真实年度 NDVI 运行研究回测</h3>
      <p>用前三年 NDVI 预测下一年。末期留出使用最后约 20% 的目标年份；滚动验证在这些年份逐年重训；空间验证将整个水文子流域的站点留作测试，训练只用其他子流域的更早年份。各折独立拟合模型及标准化，不用经验 EEI 生成标签。</p>
      <div className="learning-controls">
        <label>研究范围<select aria-label="算法研究范围" value={zone} onChange={event=>{reset();setZone(event.target.value)}}>{researchScope!=='basin' && <option value="current">{scopeName ?? researchScope} · 当前范围</option>}<option value="all">全部项目站</option>{[...new Set(data?.stations.map(station=>station.zone))].map(zone=><option key={zone}>{zone}</option>)}</select></label>
        <label>算法<select aria-label="回测算法" value={model} onChange={event=>{reset();setModel(event.target.value as LearningModel)}}>{Object.entries(learningModelNames).map(([id,name])=><option key={id} value={id}>{name}{['svr','boost','lstm'].includes(id)?' · 实验版':''}</option>)}</select></label>
        <label>验证方式<select aria-label="回测验证方式" value={validation} onChange={event=>{reset();setValidation(event.target.value as LearningValidation)}}>{Object.entries(validationNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <button type="button" disabled={busy || !data?.ndviHistory || !preflight.plan} onClick={run}><Play size={15}/>{busy?'正在训练与回测…':'运行训练与回测'}</button>{busy && <button type="button" onClick={cancel}>取消本次计算</button>}
      </div>
      <p className="management-footnote">{windowLabel} · 训练和评价均限{zone==='current'?scopeName ?? researchScope:zone==='all'?'全部项目站':zone}，共 {stations.length} 站。排除非连续四年或缺测输入。目标为次年站点绿度，不能解释林格恢复期。固定种子 20261202，模型、范围或验证方式变化会清除旧结果。空间归属读取自水文边界，不以生态分区名称替代。</p>
      <div className="learning-preflight" role="status" aria-label="回测运行前检查">{preflight.error || `可运行 ${preflight.plan!.folds.length} 折；每折至少 ${Math.min(...preflight.plan!.folds.map(fold=>fold.train.length))} 条训练、${Math.min(...preflight.plan!.folds.map(fold=>fold.test.length))} 条测试样本。`}
        {groupError && <button type="button" onClick={()=>setGroupRetry(n=>n+1)}>重读子流域归属</button>}
        {preflight.plan && <details><summary>训练与评价范围、排除依据</summary>{preflight.plan.folds.map(fold=>{
          const ids=(rows:typeof fold.train)=>[...new Set(rows.map(r=>r.station))].map(id=>data?.stations.find(s=>s.id===id)?.name ?? id).join('、')
          const years=(rows:typeof fold.train)=>[...new Set(rows.map(r=>r.year))].join('、')
          return <p key={fold.id}>{fold.name} · 训练 {fold.train.length} 条（{years(fold.train)}），{ids(fold.train)}。评价 {fold.test.length} 条（{years(fold.test)}），{ids(fold.test)}。{fold.groupId?'训练排除整块留出子流域和测试年。':'训练排除评价年及以后。'}</p>
        })}</details>}
        {preflight.plan?.warnings.map(warning=><p key={warning}>{warning}</p>)}
      </div>
      {busy && <><progress aria-label="模型训练与回测进行中"/><p role="status">{progress}</p></>}{error && <p className="research-error" role="alert">{error}</p>}
      {!result && !busy && <div className="learning-empty"><BrainCircuit size={34}/><p>选择算法与验证方式，核对样本条件后运行。</p></div>}
      {result && <>
        <p>{learningModelNames[result.model]} · 运行 {runMeta?.id} · {runMeta?.at} · 范围 {runMeta?.scope==='all'?'全部项目站':runMeta?.scope} · 方法 {result.version}</p><div className="learning-run-meta"><CheckCircle2 size={17}/><b>{validationNames[result.validation]} · {result.folds.length} 折完成</b><span>训练 {result.trainCount} 条（跨折去重）· {result.trainStations.length} 站</span><span>测试 {result.testCount} 条 · {result.testStations.length} 站 · {result.testYears[0]}–{result.testYears.at(-1)}</span></div>
        <div className="learning-scores">{(['mae','rmse','r2'] as const).map(key=><article key={key}><span>{key==='r2'?'R²':key.toUpperCase()} · 全部测试记录</span><strong>{num(result.metrics[key])}</strong><small>前三年均值 {num(result.mean3[key])}</small><small>上一年保持基线 {num(result.baseline[key])}</small></article>)}</div>
        <p className="learning-baseline-summary" data-better={result.metrics.mae<=Math.min(result.mean3.mae,result.baseline.mae)}>{baselineComparison(result.metrics.mae,result.mean3.mae,'前三年均值')}。{baselineComparison(result.metrics.mae,result.baseline.mae)}。测试 {result.testStations.length} 站、{result.testCount} 条记录。</p>
        <p>MAE / RMSE 越小越好，R² 越大越好；R² 可为负，目标方差为零时留空。{result.validation==='subbasin'?'此处按已有水文子流域做空间与时间留出；测试输入仍使用留出站点已知的前三年观测，无法用于无站地区预测，尚无独立地面校准。':'年份验证仍包含已见站点，不能据此确认新区域的泛化能力。'} 各折先后使用新出现的历史记录，不将后期标签提前用于训练。</p>
        {worstFold && <p className="learning-worst">按模型 MAE 最差：{worstFold.name} · MAE {num(worstFold.metrics.mae)} · {baselineComparison(worstFold.metrics.mae,worstFold.baseline.mae)} · 测试 {worstFold.testStations.length} 站 / {worstFold.testCount} 条。</p>}
        <div className="research-table"><table aria-label="逐折模型验证"><thead><tr><th>验证折 / 留出子流域</th><th>训练目标年份 / 站数 / 样本</th><th>测试目标年份 / 站数 / 样本</th><th>模型 MAE</th><th>前三年均值 MAE</th><th>上一年保持 MAE / 差异</th></tr></thead><tbody>{result.folds.map(fold=><tr key={fold.id} data-worst={fold.id===result.worstFoldId}>
          <th scope="row">{fold.name}{fold.id===result.worstFoldId && <small>最差折（模型 MAE）</small>}</th><td>{fold.trainYears[0]}–{fold.trainYears.at(-1)} · {fold.trainStations.length} 站 / {fold.trainCount} 条<details><summary>训练站点</summary>{fold.trainStations.map(id=>data?.stations.find(station=>station.id===id)?.name ?? id).join('、')}</details></td>
          <td>{fold.testYears.join('、')} · {fold.testStations.length} 站 / {fold.testCount} 条<details><summary>测试站点</summary>{fold.testStations.map(id=>data?.stations.find(station=>station.id===id)?.name ?? id).join('、')}</details></td><td>{num(fold.metrics.mae)}</td><td>{num(fold.mean3.mae)}</td><td>{num(fold.baseline.mae)}<small>{baselineComparison(fold.metrics.mae,fold.baseline.mae)}</small></td>
        </tr>)}</tbody></table></div>
        {result.ranking&&<details><summary>留出样本选站回放 · 每年最多 {result.ranking.budget} 站</summary>
          <p>限有连续输入和次年记录的留出样本。选站年 NDVI 比上年下降至少 {result.ranking.drop} 的站，按预测次年相对原基期的降幅排序。表中列出次年仍达到降幅的站数 / 入选数。候选不足时全部纳入，无法区分排序优劣。样本少，未评价实地损失。</p>
          <div className="research-table"><table><thead><tr><th>选站年</th><th>候选</th><th>模型</th><th>前三年均值</th><th>上年保持</th></tr></thead>
            <tbody>{result.ranking.rounds.map(r=><tr key={r.year}><th>{r.year}</th><td>{r.candidates}</td>{([r.model,r.mean3,r.baseline]).map((method,i)=><td key={i}>{method.selected.length?method.hits+' / '+method.selected.length:'无入选'}</td>)}</tr>)}</tbody>
          </table></div>
        </details>}
        <div className="learning-plots"><PredictionPlot result={result} onPick={(station,year)=>{setTestStation(station);onTestSelect(station);setTestYear(year);setMapOpen(true)}}/>{worstFold && worstFold.loss.length>0 && <LossPlot loss={worstFold.loss} label={worstFold.name}/>}</div>
        <details><summary>测试集逐站逐年结果 · {result.predictions.length} 条</summary><div className="research-table"><table><thead><tr><th>验证折 / 站点</th><th>输入年份</th><th>测试年</th><th>档案 NDVI</th><th>模型输出 / 误差</th><th>前三年均值 / 误差</th><th>保持基线 / 误差</th></tr></thead><tbody>{result.predictions.map(row=><tr key={row.fold+row.station+row.year}><td>{row.fold} · <button type="button" onClick={()=>{setTestStation(row.station);onTestSelect(row.station);setTestYear(row.year);setMapOpen(true)}}>{data?.stations.find(station=>station.id===row.station)?.name ?? row.station}</button></td><td>{row.inputYears.join('、')}</td><td>{row.year}</td><td>{num(row.actual)}</td><td>{num(row.predicted)} / {num(row.error)}</td><td>{num(row.mean3)} / {num(row.mean3Error)}</td><td>{num(row.baseline)} / {num(row.baselineError)}</td></tr>)}</tbody></table></div></details>
        <button type="button" aria-expanded={mapOpen} onClick={()=>setMapOpen(!mapOpen)}>查看测试站点误差地图</button>
        {mapOpen && data && <section className="learning-map"><label>测试年份<select aria-label="回测地图年份" value={testYear} onChange={event=>{setTestYear(Number(event.target.value));setTestStation('')}}>{result.testYears.map(year=><option key={year}>{year}</option>)}</select></label>
          <p>预测 − 档案值为有符号误差，负值为低估。同年逐站详情与导出使用本次回测结果。</p>
          <label>测试站点<select aria-label="回测地图站点" value={activeTestStation ?? ''} onChange={event=>{setTestStation(event.target.value);onTestSelect(event.target.value)}}>{testRows.map(row=><option value={row.station} key={row.fold+row.station}>{data.stations.find(station=>station.id===row.station)?.name ?? row.station}</option>)}</select></label>
          <p role="status">测试站点与误差已同步到当前地图。金色表示低估，绿色表示高估或相等，可点选站点核对。</p>
          {testRows.filter(row=>row.station===activeTestStation).map(row=><p key={row.fold}>{data.stations.find(station=>station.id===row.station)?.name} · {row.year} · {row.fold} · 实际 {num(row.actual)} · 预测 {num(row.predicted)} · 误差 {num(row.error)} · 保持基线 {num(row.baseline)} <button type="button" onClick={()=>onLocate(row.station,row.year)}>在左侧地图定位年度依据</button></p>)}
        </section>}
        <div className="learning-exports"><button type="button" onClick={()=>downloadText('金沙江-NDVI-研究回测-'+result.model+'-'+result.validation+'.json',JSON.stringify({kind:'research-backtest',scope:runMeta?.scope,run:runMeta,source:'MODIS 站点年度 NDVI 档案',groupSource:result.validation==='subbasin'?'/api/ecology/options 水文边界几何归属':null,note:'独立研究实验；每折保留训练与测试输入；未完成地面校准，不进入 EEI。',inputs:runInputs,...result},null,2))}><Download size={15}/>导出输入、参数和全部折 JSON</button>
        <button type="button" onClick={()=>downloadText('金沙江-NDVI-逐折样本-'+result.model+'-'+result.validation+'.csv',learningResultsCsv(result),'text/csv;charset=UTF-8')}><Download size={15}/>导出逐折训练与测试 CSV</button></div>
      </>}
      <p className="research-notice">研究实验独立于正式评估，不输出灾害概率、不改变 EEI。五种算法均在浏览器计算线程中训练；SVR、梯度提升树与 LSTM 为固定参数实验实现，未做超参数调优。CNN / U-Net 与 Transformer 仍需专用标注 / 多源样本。</p>
    </section>}
    {tab==='process' && <ProcessCoupling data={data} onSelect={onTestSelect}/>}
  </section>
}

function PredictionPlot({result,onPick}:{result:LearningResult;onPick:(station:string,year:number)=>void}) {
  const all=result.predictions.flatMap(row=>[row.actual,row.predicted]),min=Math.min(...all),max=Math.max(...all),span=max-min || 1
  const x=(value:number)=>42+(value-min)/span*280,y=(value:number)=>190-(value-min)/span*150
  return <figure className="learning-plot"><figcaption>测试集 · 档案值与模型输出</figcaption><svg viewBox="0 0 370 235" role="img" aria-label="测试集实际 NDVI 与预测 NDVI 散点图，虚线为一致线"><path d="M42 25V190H330" fill="none" stroke="#71949f"/><path d="M42 190L322 40" stroke="#d6b581" strokeDasharray="5 5"/>{result.predictions.map(row=><circle key={row.fold+row.station+row.year} cx={x(row.actual)} cy={y(row.predicted)} role="button" tabIndex={0} aria-label={row.station+' '+row.year+'年误差 '+num(row.error)} onClick={()=>onPick(row.station,row.year)} onKeyDown={event=>{if(event.key==='Enter' || event.key===' '){event.preventDefault();onPick(row.station,row.year)}}} r="3.5" fill="#84d9c4" opacity=".7"><title>{row.station} · {row.year} · 档案 {num(row.actual)} · 输出 {num(row.predicted)}</title></circle>)}<text x="42" y="208">{num(min)}</text><text x="294" y="208">{num(max)}</text><text x="140" y="228">档案 NDVI →</text><text x="43" y="16">模型 NDVI</text></svg></figure>
}
function LossPlot({loss,label}:{loss:LearningResult['loss'];label:string}) {
  const max=Math.max(...loss.map(point=>point.mse),1e-10),epochs=loss.at(-1)?.epoch || 1,path=loss.map((point,index)=>(index?'L':'M')+(42+point.epoch/epochs*280)+','+(190-point.mse/max*150)).join(' ')
  return <figure className="learning-plot"><figcaption>模型训练损失 · {label}</figcaption><svg viewBox="0 0 370 235" role="img" aria-label={epochs+'轮训练的实际均方误差曲线'}><path d="M42 25V190H330" fill="none" stroke="#71949f"/><path d={path} fill="none" stroke="#90b9ff" strokeWidth="2.5"/><text x="42" y="16">MSE · {num(loss[0]?.mse)} → {num(loss.at(-1)?.mse)}</text><text x="42" y="208">1</text><text x="302" y="208">{epochs}</text><text x="145" y="228">训练轮次 →</text></svg><small>仅此折训练集的损失；测试集未参与权重更新。</small></figure>
}
