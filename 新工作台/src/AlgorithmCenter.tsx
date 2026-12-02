import { useEffect,useRef,useState } from 'react'
import { ArrowDown,BrainCircuit,CheckCircle2,Download,Layers3,Play,Satellite,Workflow } from 'lucide-react'
import type { Dashboard } from './data'
import type { AgentAction } from './ecology-types'
import type { LearningModel,LearningResult } from './learning'
import { downloadText } from './assessment-export'
import './algorithms.css'

const methods=[
  {name:'随机森林 RF',family:'机器学习',state:'可运行回测',purpose:'从连续三年 NDVI 学习下一年的非线性关系，与保持基线比较。',input:'年度站点 NDVI；实验使用 24 棵树、最大深度 5。',validation:'按目标年份隔离训练 / 测试；MAE、RMSE、R²。',url:'https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.RandomForestRegressor.html'},
  {name:'双隐层神经网络 MLP',family:'深度学习',state:'可运行回测',purpose:'使用 3 → 12 → 6 → 1 网络拟合 NDVI 时序，展示真实训练损失。',input:'连续三年 NDVI；标准化参数只在训练集拟合。',validation:'固定种子、240 轮训练；测试集全程不参与调参。',url:'https://scikit-learn.org/stable/modules/neural_networks_supervised.html'},
  {name:'支持向量机 SVM / SVR',family:'机器学习',state:'待训练验证',purpose:'小样本站点分类或连续生态指标回归。',input:'气候、地形、覆盖特征与独立实测标签。',validation:'空间分块验证、类别平衡与参数搜索。',url:'https://scikit-learn.org/stable/modules/svm.html'},
  {name:'梯度提升 XGBoost',family:'机器学习',state:'待训练验证',purpose:'多因子非线性回归与变量贡献研究。',input:'对齐时空尺度的站点特征及目标标签。',validation:'时间外推 / 空间外推评估，防止标签泄漏。',url:'https://xgboost.readthedocs.io/en/stable/'},
  {name:'CNN / U-Net',family:'深度学习',state:'待标注影像',purpose:'森林覆盖、退化斑块与遥感地物语义分割。',input:'已校准多光谱影像、云掩膜与像元标注。',validation:'按区域隔离影像块，以 IoU / F1 核查分割。',url:'https://arxiv.org/abs/1505.04597'},
  {name:'LSTM / ConvLSTM',family:'深度学习',state:'待时序样本',purpose:'植被与生态驱动的连续时序建模。',input:'规则时间间隔的多变量序列及缺测标记。',validation:'滚动时间窗回测，与持续性基线比较。',url:'https://arxiv.org/abs/1506.04214'},
  {name:'Transformer',family:'深度学习',state:'待多源样本',purpose:'研究长时间依赖与多源特征融合。',input:'统一时空编码的遥感、气象与地面样本。',validation:'独立区域与时间验证，报告误差与外推限制。',url:'https://arxiv.org/abs/1706.03762'},
]
const processModels=[['SWAT / SCS-CN','水文响应与产流','降水、土壤、土地利用、流域划分及径流校准'],['InVEST','碳储量与生态系统服务','覆盖类别、碳库参数、地面样本与目标服务模型'],['RUSLE','土壤侵蚀 / 保持','降雨侵蚀力、土壤可蚀性、坡长坡度与管理因子'],['Biome-BGC / Diffusion','生态过程 / 扩散机制研究','物种、生理、边界条件与过程观测；须明确方程和参数']]
const num=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:4})

export function AlgorithmCenter({data,onData,onAssess}:{data:Dashboard|null;onData:(tab:NonNullable<AgentAction['tab']>)=>void;onAssess:()=>void}) {
  const [tab,setTab]=useState<'architecture'|'catalog'|'experiment'>('architecture')
  const [family,setFamily]=useState('全部'),[zone,setZone]=useState('all'),[model,setModel]=useState<LearningModel>('forest')
  const [result,setResult]=useState<LearningResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const worker=useRef<Worker|null>(null)
  useEffect(()=>()=>worker.current?.terminate(),[])
  const stations=data?.stations.filter(station=>zone==='all' || station.zone===zone) ?? []
  const history=Object.fromEntries(stations.map(station=>[station.id,data?.ndviHistory?.[station.id] ?? []]))
  function reset(){worker.current?.terminate();worker.current=null;setBusy(false);setResult(null);setError('')}
  function run() {
    reset();setBusy(true)
    const current=new Worker(new URL('./learning.worker.ts',import.meta.url),{type:'module'});worker.current=current
    current.onmessage=(event:MessageEvent<{result?:LearningResult;error?:string}>)=>{if(current!==worker.current)return;setResult(event.data.result ?? null);setError(event.data.error ?? '');setBusy(false);current.terminate();worker.current=null}
    current.onerror=()=>{if(current!==worker.current)return;setError('研究计算未完成，请重试。');setBusy(false);current.terminate();worker.current=null}
    current.postMessage({history,model})
  }
  return <section className="algorithm-center" aria-label="算法与模型中心">
    <header className="algorithm-heading"><div><span className="eyebrow">ECOLOGICAL MODEL LAB</span><h3><BrainCircuit size={24}/>算法与生态模型</h3><p>让多源资料、生态过程和学习算法共同服务于可复核的研究。</p></div><span className="algorithm-badge">正式评估与研究实验分区展示</span></header>
    <nav className="algorithm-tabs" aria-label="算法中心内容">{([['architecture','数据—模型—应用'],['catalog','机器学习 / 深度学习'],['experiment','真实 NDVI 回测']] as const).map(([id,name])=><button type="button" aria-pressed={tab===id} key={id} onClick={()=>setTab(id)}>{name}</button>)}</nav>
    {tab==='architecture' && <>
      <div className="ecology-architecture" aria-label="生态评估体系架构">
        <section className="architecture-layer"><header><Satellite size={20}/><b>数据层</b><span>空 · 天 · 地多源观测</span></header><div className="architecture-sources"><button type="button" onClick={()=>onData('methods')}>Landsat<small>RSEI 研究档案</small></button><button type="button" onClick={()=>onData('remote')}>Sentinel-2<small>真实 NDVI 处理</small></button><button type="button" onClick={()=>onData('observations')}>气象 / 土壤<small>公开观测与栅格资料</small></button><button type="button" onClick={()=>onData('field')}>地面 / 无人机<small>手动或 CSV 导入</small></button><div>Meta 1 m 树冠高度<small>待接入与许可核验</small></div></div></section>
        <ArrowDown className="architecture-arrow" size={22}/>
        <section className="architecture-layer architecture-model"><header><BrainCircuit size={20}/><b>模型层</b><span>对齐时空尺度 → 质量核查 → 模型验证</span></header><div className="architecture-models"><article><h4>耦合生态过程</h4><p>SWAT · SCS-CN · InVEST · RUSLE · Biome-BGC · Diffusion</p><small>后续耦合路线，尚未执行这些模型</small><button type="button" onClick={()=>setTab('catalog')}>查看输入与校准条件</button></article><article className="architecture-core"><Workflow size={29}/><h4>生态动态评估与数字孪生工作流</h4><p>当前：经验 EEI + 独立遥感证据 + 人工修正闭环</p><small>每次运行保留范围、输入、方法与结果哈希</small><button type="button" onClick={onAssess}>打开生态评估</button></article><article><h4>机器学习 / 深度学习</h4><p>RF · SVM · XGBoost · MLP · CNN · LSTM · Transformer</p><small>RF / MLP 可运行研究回测，其余待训练验证</small><button type="button" onClick={()=>setTab('experiment')}>运行真实样本回测</button></article></div></section>
        <ArrowDown className="architecture-arrow" size={22}/>
        <section className="architecture-layer"><header><Layers3 size={20}/><b>应用层</b><span>评估 · 核查 · 管理 · 证据</span></header><div className="architecture-apps"><button type="button" onClick={onAssess}><b>典型样区监测</b><span>滑坡敏感性 · 碳密度估算 · 退化压力</span><small>当前为研究筛查；实时预警待校准</small></button><button type="button" onClick={()=>onData('field')}><b>精细化管理</b><span>指定区域 · 异常修正 · 人工补充</span><small>现场统计可导入；自动巡检与形变反演待接入</small></button></div><p className="architecture-outcome">金沙江流域生态环境评估 → 可追溯成果与研究核查线索</p></section>
      </div>
      <p className="research-notice">当前闭环：选区域 → 核对来源 → 修正或添加真实资料 → 重算 → 查看地图和指标 → 保存证据。新增现场资料保留独立来源，未经审核与时空聚合不自动进入年度 EEI。</p>
    </>}
    {tab==='catalog' && <>
      <div className="algorithm-filter" aria-label="算法类别">{['全部','机器学习','深度学习'].map(value=><button type="button" key={value} aria-pressed={family===value} onClick={()=>setFamily(value)}>{value}</button>)}</div>
      <div className="algorithm-grid">{methods.filter(method=>family==='全部' || method.family===family).map(method=><article className="sheet-card algorithm-model-card" key={method.name}><header><span>{method.family}</span><b data-ready={method.state==='可运行回测'}>{method.state}</b></header><h4>{method.name}</h4><p>{method.purpose}</p><dl><div><dt>输入</dt><dd>{method.input}</dd></div><div><dt>验证</dt><dd>{method.validation}</dd></div></dl><a href={method.url} target="_blank" rel="noreferrer">原始论文 / 官方方法说明 ↗</a>{method.state==='可运行回测' && <button type="button" onClick={()=>{reset();setModel(method.name.startsWith('随机')?'forest':'mlp');setTab('experiment')}}>使用真实样本回测</button>}</article>)}</div>
      <article className="sheet-card"><h3>生态过程模型的后续耦合</h3><div className="research-table"><table aria-label="生态过程模型输入条件"><thead><tr><th>模型</th><th>研究用途</th><th>所需数据与校准</th><th>当前状态</th></tr></thead><tbody>{processModels.map(([name,purpose,input])=><tr key={name}><th scope="row">{name}</th><td>{purpose}</td><td>{input}</td><td>未接入运行</td></tr>)}</tbody></table></div><p>当前水源涵养、碳密度与土壤保持是既有经验代理。正式接入过程模型后再提供独立版本和验证结果。<a href="https://naturalcapitalalliance.stanford.edu/software/invest" target="_blank" rel="noreferrer">InVEST 官方说明 ↗</a></p></article>
    </>}
    {tab==='experiment' && <section className="sheet-card learning-experiment"><h3>以真实年度 NDVI 运行研究回测</h3><p>用前三年 NDVI 预测下一年；最后约 20% 的目标年份整体留作测试，早期年份训练。模型重新训练后展示实际误差，未用经验 EEI 生成训练标签。</p><div className="learning-controls"><label>研究范围<select aria-label="算法研究范围" value={zone} onChange={event=>{reset();setZone(event.target.value)}}><option value="all">全部项目站</option>{[...new Set(data?.stations.map(station=>station.zone))].map(zone=><option key={zone}>{zone}</option>)}</select></label><label>算法<select aria-label="回测算法" value={model} onChange={event=>{reset();setModel(event.target.value as LearningModel)}}><option value="forest">随机森林 · 24 棵树</option><option value="mlp">双隐层神经网络 · 3→12→6→1</option></select></label><button type="button" disabled={busy || !data?.ndviHistory} onClick={run}><Play size={15}/>{busy?'正在训练与回测…':'运行训练与回测'}</button></div><p className="management-footnote">当前 {stations.length} 个站点。仅连续四年有效 NDVI 构成样本；缺测不填零。固定种子 20261202，模型切换和范围变化会清除旧结果。</p>
      {busy && <progress aria-label="模型训练与回测进行中"/>}{error && <p className="research-error" role="alert">{error}</p>}
      {!result && !busy && <div className="learning-empty"><BrainCircuit size={34}/><p>选择算法并运行，结果来自本次真实计算。</p></div>}
      {result && <><div className="learning-run-meta"><CheckCircle2 size={17}/><b>本次回测已完成</b><span>训练 {result.trainYears[0]}–{result.trainYears.at(-1)} · {result.trainCount} 条</span><span>测试 {result.testYears[0]}–{result.testYears.at(-1)} · {result.testCount} 条</span></div><div className="learning-scores">{(['mae','rmse','r2'] as const).map(key=><article key={key}><span>{key==='r2'?'R²':key.toUpperCase()}</span><strong>{num(result.metrics[key])}</strong><small>上一年保持基线 {num(result.baseline[key])}</small></article>)}</div><p>MAE / RMSE 越小越好，R² 越大越好；R² 可为负，目标方差为零时留空。测试仍包含已见站点，结果不能代表新区域的泛化能力。</p><div className="learning-plots"><PredictionPlot result={result}/>{result.loss.length>0 && <LossPlot result={result}/>}</div><details><summary>测试集逐站逐年结果 · {result.predictions.length} 条</summary><div className="research-table"><table><thead><tr><th>站点</th><th>测试年</th><th>档案 NDVI</th><th>模型输出</th><th>保持基线</th></tr></thead><tbody>{result.predictions.map(row=><tr key={row.station+row.year}><td>{data?.stations.find(station=>station.id===row.station)?.name ?? row.station}</td><td>{row.year}</td><td>{num(row.actual)}</td><td>{num(row.predicted)}</td><td>{num(row.baseline)}</td></tr>)}</tbody></table></div></details><button type="button" onClick={()=>downloadText('金沙江-NDVI-研究回测-'+result.model+'.json',JSON.stringify({kind:'research-backtest',scope:zone,source:'MODIS 站点年度 NDVI 档案',note:'独立研究实验，不进入 EEI，不是已校准生态预测。',inputs:history,...result},null,2))}><Download size={15}/>导出输入、参数和回测结果</button></>}
      <p className="research-notice">研究实验独立于正式评估。不输出未来灾害概率，不改变现有生态指标；CNN、LSTM 等需要新的影像标注或时序样本后才能训练。</p>
    </section>}
  </section>
}

function PredictionPlot({result}:{result:LearningResult}) {
  const all=result.predictions.flatMap(row=>[row.actual,row.predicted]),min=Math.min(...all),max=Math.max(...all),span=max-min || 1
  const x=(value:number)=>42+(value-min)/span*280,y=(value:number)=>190-(value-min)/span*150
  return <figure className="learning-plot"><figcaption>测试集 · 档案值与模型输出</figcaption><svg viewBox="0 0 370 235" role="img" aria-label="测试集实际 NDVI 与预测 NDVI 散点图，虚线为一致线"><path d="M42 25V190H330" fill="none" stroke="#71949f"/><path d="M42 190L322 40" stroke="#d6b581" strokeDasharray="5 5"/>{result.predictions.map(row=><circle key={row.station+row.year} cx={x(row.actual)} cy={y(row.predicted)} r="3.5" fill="#84d9c4" opacity=".7"><title>{row.station} · {row.year} · 档案 {num(row.actual)} · 输出 {num(row.predicted)}</title></circle>)}<text x="42" y="208">{num(min)}</text><text x="294" y="208">{num(max)}</text><text x="140" y="228">档案 NDVI →</text><text x="43" y="16">模型 NDVI</text></svg></figure>
}
function LossPlot({result}:{result:LearningResult}) {
  const max=Math.max(...result.loss.map(point=>point.mse),1e-10),path=result.loss.map((point,index)=>(index?'L':'M')+(42+point.epoch/240*280)+','+(190-point.mse/max*150)).join(' ')
  return <figure className="learning-plot"><figcaption>神经网络 · 训练集均方误差</figcaption><svg viewBox="0 0 370 235" role="img" aria-label="240轮训练的实际均方误差曲线"><path d="M42 25V190H330" fill="none" stroke="#71949f"/><path d={path} fill="none" stroke="#90b9ff" strokeWidth="2.5"/><text x="42" y="16">MSE · {num(result.loss[0]?.mse)} → {num(result.loss.at(-1)?.mse)}</text><text x="42" y="208">1</text><text x="302" y="208">240</text><text x="145" y="228">训练轮次 →</text></svg><small>测试集未参与权重更新。</small></figure>
}
