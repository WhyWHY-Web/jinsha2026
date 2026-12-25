import {studyRows,windowLabel} from '../server/study-window.ts'
import { useEffect,useMemo,useRef,useState } from 'react'
import { BrainCircuit,CheckCircle2,Download,Play } from 'lucide-react'
import type { Dashboard,Point } from './data'
import type { EcologyOptions } from './ecology-types'
import { learningModelNames,learningResultsCsv,planLearningValidation,type LearningGroup,type LearningModel,type LearningResult,type LearningPrediction,type LearningValidation } from './learning'
import { downloadText } from './assessment-export'
import './algorithms.css'

const num=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:5})
const validationNames={holdout:'末期年份留出',rolling:'滚动年份验证',subbasin:'整子流域与末期年份留出'}
function baselineComparison(mae:number,baseline:number,label='上一年保持') {
  const difference=baseline-mae
  return difference===0?'MAE 与'+label+'基线相同':`MAE 比${label}${difference>0?'降低':'增加'} ${num(Math.abs(difference))}${baseline>0?'（'+(Math.abs(difference)/baseline*100).toFixed(2)+'%）':'；基线误差为零，不计算相对百分比'}`
}

export function AlgorithmCenter({data,onPreview,onTestSelect,selectedStation,researchScope,eligible,scopeName}:{researchScope:string;eligible?:string[];scopeName?:string;data:Dashboard|null;onData?:unknown;onAssess?:unknown;onLocate?:unknown;onPreview:(rows:LearningPrediction[])=>void;onTestSelect:(id:string)=>void;selectedStation:string|null}) {
  const [zone,setZone]=useState(researchScope==='basin'?'all':'current')
  const model:LearningModel='forest'
  const [result,setResult]=useState<LearningResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [validation,setValidation]=useState<LearningValidation>('holdout'),[groups,setGroups]=useState<LearningGroup[]|null>(null)
  const [groupError,setGroupError]=useState(''),[groupRetry,setGroupRetry]=useState(0),[runInputs,setRunInputs]=useState<Record<string,Point[]>>({})
  const [progress,setProgress]=useState(''),[runMeta,setRunMeta]=useState<{id:string;at:string;scope:string}|null>(null)
  const [testStation,setTestStation]=useState(''),[testYear,setTestYear]=useState(0),[mapOpen,setMapOpen]=useState(false)
  const worker=useRef<Worker|null>(null)
  useEffect(()=>()=>worker.current?.terminate(),[])
  useEffect(()=>{
    if(validation!=='subbasin' || groups)return
    const controller=new AbortController();setGroupError('')
    fetch('/api/ecology/options',{signal:controller.signal}).then(response=>{
      if(!response.ok)throw new Error('水文子流域归属读取失败，请重试。')
      return response.json() as Promise<EcologyOptions>
    }).then(value=>{
      if(!Array.isArray(value.regions))throw new Error('水文子流域归属格式无效。')
      setGroups(value.regions.filter(region=>region.kind==='subbasin').map(region=>({id:region.id,name:region.name,kind:'subbasin',stationIds:region.stationIds ?? []})))
    }).catch(error=>{if(!controller.signal.aborted)setGroupError(error.message)})
    return ()=>controller.abort()
  },[validation,groups,groupRetry])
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
  useEffect(()=>{onPreview(mapOpen?testRows:[]);return()=>onPreview([])},[result,testYear,mapOpen])
  const activeTestStation=testRows.some(row=>row.station===selectedStation)?selectedStation:testRows.some(row=>row.station===testStation)?testStation:testRows[0]?.station
  useEffect(()=>{if(mapOpen && activeTestStation && activeTestStation!==selectedStation)onTestSelect(activeTestStation)},[result,testYear,mapOpen,selectedStation])
  const worstFold=result?.folds.find(fold=>fold.id===result.worstFoldId)
  return <section className="algorithm-center" aria-label="随机森林 NDVI 回测">
    <section className="sheet-card learning-experiment"><h3>以真实年度 NDVI 运行随机森林（RF）回测</h3>
      <p>用前三年 NDVI 预测下一年。末期留出使用最后约 20% 的目标年份；滚动验证在这些年份逐年重训；空间验证将整个水文子流域的站点留作测试，训练只用其他子流域的更早年份。各折独立拟合模型，不用经验 EEI 生成标签。</p>
      <div className="learning-controls">
        <label>研究范围<select aria-label="算法研究范围" value={zone} onChange={event=>{reset();setZone(event.target.value)}}>{researchScope!=='basin' && <option value="current">{scopeName ?? researchScope} · 当前范围</option>}<option value="all">全部项目站</option>{[...new Set(data?.stations.map(station=>station.zone))].map(zone=><option key={zone}>{zone}</option>)}</select></label>
        <span className="learning-fixed-model">算法：<strong>{learningModelNames[model]}</strong></span>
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
          {testRows.filter(row=>row.station===activeTestStation).map(row=><p key={row.fold}>{data.stations.find(station=>station.id===row.station)?.name} · {row.year} · {row.fold} · 实际 {num(row.actual)} · 预测 {num(row.predicted)} · 误差 {num(row.error)} · 保持基线 {num(row.baseline)}</p>)}
        </section>}
        <div className="learning-exports"><button type="button" onClick={()=>downloadText('金沙江-NDVI-研究回测-'+result.model+'-'+result.validation+'.json',JSON.stringify({kind:'research-backtest',scope:runMeta?.scope,run:runMeta,source:'MODIS 站点年度 NDVI 档案',groupSource:result.validation==='subbasin'?'/api/ecology/options 水文边界几何归属':null,note:'独立研究实验；每折保留训练与测试输入；未完成地面校准，不进入 EEI。',inputs:runInputs,...result},null,2))}><Download size={15}/>导出输入、参数和全部折 JSON</button>
        <button type="button" onClick={()=>downloadText('金沙江-NDVI-逐折样本-'+result.model+'-'+result.validation+'.csv',learningResultsCsv(result),'text/csv;charset=UTF-8')}><Download size={15}/>导出逐折训练与测试 CSV</button></div>
      </>}
      <p className="research-notice">研究实验独立于正式筛查，不输出灾害概率、不改变 EEI。随机森林在浏览器独立计算线程中训练。</p>
    </section>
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
