import type { Point } from './data'
import { csvField } from './assessment-export.ts'

export type LearningModel='forest'|'mlp'
export type LearningSample={station:string;year:number;x:number[];y:number}
export type LearningMetrics={mae:number;rmse:number;r2:number|null}
export type LearningValidation='holdout'|'rolling'|'subbasin'
export type LearningGroup={id:string;name:string;kind:'subbasin';stationIds:string[]}
export type LearningOptions={validation?:LearningValidation;groups?:LearningGroup[]}
export type LearningPrediction={station:string;year:number;x:number[];inputYears:number[];actual:number;predicted:number;baseline:number;error:number;absoluteError:number;baselineError:number;baselineAbsoluteError:number;fold:string}
export type LearningPartition={id:string;name:string;groupId?:string;train:LearningSample[];test:LearningSample[]}
export type LearningFold={
  id:string;name:string;groupId?:string;trainYears:number[];testYears:number[];trainStations:string[];testStations:string[];
  trainCount:number;testCount:number;trainSamples:LearningSample[];predictions:LearningPrediction[];
  metrics:LearningMetrics;baseline:LearningMetrics;loss:{epoch:number;mse:number}[];
}
export type LearningResult={
  version:string;model:LearningModel;seed:number;trainYears:number[];testYears:number[];trainCount:number;testCount:number;
  metrics:LearningMetrics;baseline:LearningMetrics;loss:{epoch:number;mse:number}[];
  predictions:LearningPrediction[];validation:LearningValidation;folds:LearningFold[];warnings:string[];
  trainStations:string[];testStations:string[];worstFoldId:string;
}
const avg=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length
function randomSequence(seed:number) {return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}}

export function buildLearningSamples(history:Record<string,Point[]>) {
  const samples:LearningSample[]=[]
  for(const [station,points] of Object.entries(history)) {
    const valid=new Map(points.filter(point=>Number.isInteger(point.year) && typeof point.value==='number' && Number.isFinite(point.value) && point.value>=-1 && point.value<=1).map(point=>[point.year,point.value as number]))
    for(const year of [...valid.keys()].sort((a,b)=>a-b)) {
      const x=[year-3,year-2,year-1].map(at=>valid.get(at))
      if(x.every((value):value is number=>value!==undefined))samples.push({station,year,x,y:valid.get(year)!})
    }
  }
  return samples.sort((a,b)=>a.year-b.year || a.station.localeCompare(b.station))
}
export function learningMetrics(actual:number[],predicted:number[]):LearningMetrics {
  if(!actual.length || actual.length!==predicted.length || [...actual,...predicted].some(value=>!Number.isFinite(value)))throw new Error('回测数值无效')
  const errors=actual.map((value,index)=>value-predicted[index]),mean=avg(actual)
  const squared=errors.reduce((sum,value)=>sum+value*value,0),total=actual.reduce((sum,value)=>sum+(value-mean)**2,0)
  return {mae:avg(errors.map(Math.abs)),rmse:Math.sqrt(squared/actual.length),r2:total>1e-12?1-squared/total:null}
}
type Tree={value:number;feature?:number;threshold?:number;left?:Tree;right?:Tree}
function fitForest(train:LearningSample[],random:()=>number) {
  function build(rows:LearningSample[],depth:number):Tree {
    const node:Tree={value:avg(rows.map(row=>row.y))}
    if(depth>=5 || rows.length<8)return node
    const first=Math.floor(random()*3),features=[first,(first+1+Math.floor(random()*2))%3]
    let best:{feature:number;threshold:number;left:LearningSample[];right:LearningSample[];score:number}|undefined
    for(const feature of features) {
      const values=[...new Set(rows.map(row=>row.x[feature]))].sort((a,b)=>a-b)
      const indices=[...new Set(Array.from({length:Math.min(12,values.length-1)},(_,index)=>Math.floor((index+1)*values.length/(Math.min(12,values.length-1)+1))))]
      for(const index of indices) {
        if(index<1 || index>=values.length)continue
        const threshold=(values[index-1]+values[index])/2,left=rows.filter(row=>row.x[feature]<=threshold),right=rows.filter(row=>row.x[feature]>threshold)
        if(left.length<3 || right.length<3)continue
        const score=[left,right].reduce((sum,part)=>{const mean=avg(part.map(row=>row.y));return sum+part.reduce((total,row)=>total+(row.y-mean)**2,0)},0)
        if(!best || score<best.score)best={feature,threshold,left,right,score}
      }
    }
    if(best)Object.assign(node,{feature:best.feature,threshold:best.threshold,left:build(best.left,depth+1),right:build(best.right,depth+1)})
    return node
  }
  const trees=Array.from({length:24},()=>build(Array.from({length:train.length},()=>train[Math.floor(random()*train.length)]),0))
  function predict(tree:Tree,x:number[]):number {return tree.feature===undefined?tree.value:predict(x[tree.feature]<=tree.threshold!?tree.left!:tree.right!,x)}
  return (x:number[])=>avg(trees.map(tree=>predict(tree,x)))
}

function fitNetwork(train:LearningSample[],random:()=>number,loss:LearningResult['loss']) {
  // Fit scaling on training years only; the test years never affect optimization.
  const means=[0,1,2].map(index=>avg(train.map(row=>row.x[index])))
  const scales=means.map((mean,index)=>Math.sqrt(avg(train.map(row=>(row.x[index]-mean)**2))) || 1)
  const targetMean=avg(train.map(row=>row.y)),targetScale=Math.sqrt(avg(train.map(row=>(row.y-targetMean)**2))) || 1
  const sizes=[3,12,6,1]
  const weights=sizes.slice(1).map((size,layer)=>Array.from({length:size},()=>Array.from({length:sizes[layer]+1},()=> (random()-.5)*Math.sqrt(6/(sizes[layer]+size)))))
  const normalize=(x:number[])=>x.map((value,index)=>(value-means[index])/scales[index])
  function forward(x:number[]) {
    const values=[normalize(x)]
    for(let layer=0;layer<weights.length;layer++)values.push(weights[layer].map(row=>{
      const value=row.slice(0,-1).reduce((sum,weight,index)=>sum+weight*values[layer][index],row.at(-1)!)
      return layer===weights.length-1?value:Math.tanh(value)
    }))
    return values
  }
  const order=train.map((_,index)=>index)
  for(let epoch=1;epoch<=240;epoch++) {
    for(let index=order.length-1;index>0;index--){const swap=Math.floor(random()*(index+1));[order[index],order[swap]]=[order[swap],order[index]]}
    for(const index of order) {
      const sample=train[index],values=forward(sample.x)
      const deltas:number[][]=Array.from({length:3},()=>[])
      deltas[2]=[values[3][0]-(sample.y-targetMean)/targetScale]
      for(let layer=1;layer>=0;layer--)deltas[layer]=values[layer+1].map((value,neuron)=>
        (1-value*value)*weights[layer+1].reduce((sum,row,next)=>sum+row[neuron]*deltas[layer+1][next],0))
      for(let layer=0;layer<3;layer++)for(let neuron=0;neuron<weights[layer].length;neuron++)for(let feature=0;feature<weights[layer][neuron].length;feature++) {
        const gradient=deltas[layer][neuron]*(feature===values[layer].length?1:values[layer][feature])
        weights[layer][neuron][feature]-=.008*Math.max(-5,Math.min(5,gradient))
      }
    }
    if(epoch===1 || epoch%20===0)loss.push({epoch,mse:avg(train.map(row=>((forward(row.x)[3][0]*targetScale+targetMean)-row.y)**2))})
  }
  return (x:number[])=>forward(x)[3][0]*targetScale+targetMean
}

export function planLearningValidation(history:Record<string,Point[]>,options:LearningOptions={}) {
  const validation=options.validation ?? 'holdout'
  if(!['holdout','rolling','subbasin'].includes(validation))throw new Error('请选择有效的回测验证方式')
  const samples=buildLearningSamples(history),years=[...new Set(samples.map(row=>row.year))].sort((a,b)=>a-b)
  if(years.length<6 || samples.length<40)throw new Error('需要至少 6 个目标年份、40 条连续三年输入样本；请扩大研究范围。')
  const testYears=years.slice(-Math.max(1,Math.ceil(years.length*.2))),cutoff=testYears[0]
  let folds:LearningPartition[]
  if(validation==='holdout')folds=[{id:'holdout',name:'末期年份留出',train:samples.filter(row=>row.year<cutoff),test:samples.filter(row=>row.year>=cutoff)}]
  else if(validation==='rolling')folds=testYears.map(year=>({id:'year:'+year,name:String(year)+' 年滚动验证',train:samples.filter(row=>row.year<year),test:samples.filter(row=>row.year===year)}))
  else {
    const selected=new Set(samples.map(row=>row.station)),membership=new Map<string,string>()
    const groups=(options.groups ?? []).filter(group=>group.stationIds.some(id=>selected.has(id)))
    if(groups.some(group=>group.kind!=='subbasin' || !/^subbasin:\d+$/.test(group.id)))throw new Error('空间验证必须使用水文子流域几何归属，不能以生态分区替代。')
    for(const group of groups)for(const id of new Set(group.stationIds.filter(id=>selected.has(id)))) {
      if(membership.has(id))throw new Error('站点 '+id+' 属于多个子流域边界，需核实唯一归属后再做空间验证。')
      membership.set(id,group.id)
    }
    const unassigned=[...selected].filter(id=>!membership.has(id))
    if(unassigned.length)throw new Error('缺少水文子流域归属：'+unassigned.join('、')+'；无法验证整子流域留出。')
    if(groups.length<2)throw new Error('整子流域留出至少需要两个有样本的水文子流域，请扩大研究范围。')
    folds=groups.map(group=>({id:group.id,name:group.name,groupId:group.id,
      train:samples.filter(row=>membership.get(row.station)!==group.id && row.year<cutoff),
      test:samples.filter(row=>membership.get(row.station)===group.id && row.year>=cutoff)}))
  }
  for(const fold of folds)if(fold.train.length<24 || fold.test.length<(validation==='holdout'?8:1))throw new Error(fold.name+'：训练至少 24 条、测试至少 '+(validation==='holdout'?8:1)+' 条有效样本；请扩大研究范围。')
  const unused=Object.keys(history).filter(id=>!samples.some(row=>row.station===id))
  const warnings=[...(unused.length?['以下站点没有连续四年有效 NDVI，未纳入训练与测试：'+unused.join('、')+'。']:[]),
    ...folds.filter(fold=>fold.test.length<8).map(fold=>fold.name+'仅 '+fold.test.length+' 条测试样本，误差不稳定，不能据此确认区域泛化。')]
  return {validation,folds,warnings}
}

const sampleYears=(rows:{year:number}[])=>[...new Set(rows.map(row=>row.year))].sort((a,b)=>a-b)
const sampleStations=(rows:{station:string}[])=>[...new Set(rows.map(row=>row.station))].sort()
export function runLearningExperiment(history:Record<string,Point[]>,model:LearningModel,options:LearningOptions={},onProgress?:(stage:string)=>void):LearningResult {
  if(!['forest','mlp'].includes(model))throw new Error('请选择随机森林或双隐层神经网络')
  const plan=planLearningValidation(history,options),seed=20261202
  const folds:LearningFold[]=plan.folds.map((fold,index)=>{
    onProgress?.(`训练与验证 ${index+1}/${plan.folds.length} · ${fold.name}`)
    const random=randomSequence(seed),loss:LearningResult['loss']=[]
    const predict=model==='forest'?fitForest(fold.train,random):fitNetwork(fold.train,random,loss)
    const predictions=fold.test.map(row=>{
      const predicted=predict(row.x),baseline=row.x[2],error=predicted-row.y,baselineError=baseline-row.y
      return {station:row.station,year:row.year,x:[...row.x],inputYears:[row.year-3,row.year-2,row.year-1],actual:row.y,predicted,baseline,error,absoluteError:Math.abs(error),baselineError,baselineAbsoluteError:Math.abs(baselineError),fold:fold.id}
    })
    const actual=predictions.map(row=>row.actual)
    return {id:fold.id,name:fold.name,...(fold.groupId?{groupId:fold.groupId}:{}),trainYears:sampleYears(fold.train),testYears:sampleYears(fold.test),
      trainStations:sampleStations(fold.train),testStations:sampleStations(fold.test),trainCount:fold.train.length,testCount:fold.test.length,
      trainSamples:fold.train.map(row=>({...row,x:[...row.x]})),predictions,metrics:learningMetrics(actual,predictions.map(row=>row.predicted)),baseline:learningMetrics(actual,predictions.map(row=>row.baseline)),loss}
  })
  const predictions=folds.flatMap(fold=>fold.predictions),train=[...new Map(plan.folds.flatMap(fold=>fold.train).map(row=>[row.station+'|'+row.year,row])).values()]
  const actual=predictions.map(row=>row.actual)
  return {version:'jinsha-ndvi-backtest-v2',model,seed,validation:plan.validation,folds,warnings:plan.warnings,
    trainYears:sampleYears(train),testYears:sampleYears(predictions),trainCount:train.length,testCount:predictions.length,
    trainStations:sampleStations(train),testStations:sampleStations(predictions),worstFoldId:[...folds].sort((a,b)=>b.metrics.mae-a.metrics.mae)[0].id,
    metrics:learningMetrics(actual,predictions.map(row=>row.predicted)),baseline:learningMetrics(actual,predictions.map(row=>row.baseline)),loss:folds.length===1?folds[0].loss:[],predictions}
}

export function learningResultsCsv(result:LearningResult) {
  const header=['validation','fold','group_id','role','station','target_year','input_year_1','input_year_2','input_year_3','ndvi_t_minus_3','ndvi_t_minus_2','ndvi_t_minus_1','actual_ndvi','predicted_ndvi','previous_year_baseline','error_predicted_minus_actual','absolute_error','baseline_error','baseline_absolute_error','train_stations','test_stations','train_target_years','test_target_years','fold_model_mae','fold_baseline_mae','model','seed','method_version']
  const rows=result.folds.flatMap(fold=>{
    const tail=[fold.trainStations.join('|'),fold.testStations.join('|'),fold.trainYears.join('|'),fold.testYears.join('|'),fold.metrics.mae,fold.baseline.mae,result.model,result.seed,result.version]
    return [...fold.trainSamples.map(row=>[result.validation,fold.id,fold.groupId ?? '', 'train',row.station,row.year,row.year-3,row.year-2,row.year-1,...row.x,row.y,'','','','','','',...tail]),
      ...fold.predictions.map(row=>[result.validation,fold.id,fold.groupId ?? '', 'test',row.station,row.year,...row.inputYears,...row.x,row.actual,row.predicted,row.baseline,row.error,row.absoluteError,row.baselineError,row.baselineAbsoluteError,...tail])]
  })
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}
