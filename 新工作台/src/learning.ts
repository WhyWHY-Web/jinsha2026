import type { Point } from './data'

export type LearningModel='forest'|'mlp'
export type LearningSample={station:string;year:number;x:number[];y:number}
export type LearningMetrics={mae:number;rmse:number;r2:number|null}
export type LearningResult={
  version:string;model:LearningModel;seed:number;trainYears:number[];testYears:number[];trainCount:number;testCount:number;
  metrics:LearningMetrics;baseline:LearningMetrics;loss:{epoch:number;mse:number}[];
  predictions:{station:string;year:number;actual:number;predicted:number;baseline:number}[];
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

export function runLearningExperiment(history:Record<string,Point[]>,model:LearningModel):LearningResult {
  if(!['forest','mlp'].includes(model))throw new Error('请选择随机森林或双隐层神经网络')
  const samples=buildLearningSamples(history),years=[...new Set(samples.map(row=>row.year))].sort((a,b)=>a-b)
  if(years.length<6 || samples.length<40)throw new Error('需要至少 6 个目标年份、40 条连续三年输入样本；请扩大研究范围。')
  const testYears=years.slice(-Math.max(1,Math.ceil(years.length*.2))),cutoff=testYears[0]
  const train=samples.filter(row=>row.year<cutoff),test=samples.filter(row=>row.year>=cutoff)
  if(train.length<24 || test.length<8)throw new Error('训练至少 24 条、测试至少 8 条有效样本；请扩大研究范围。')
  const seed=20261202,random=randomSequence(seed),loss:LearningResult['loss']=[]
  const predict=model==='forest'?fitForest(train,random):fitNetwork(train,random,loss)
  const predictions=test.map(row=>({station:row.station,year:row.year,actual:row.y,predicted:predict(row.x),baseline:row.x[2]}))
  const actual=predictions.map(row=>row.actual)
  return {version:'jinsha-ndvi-backtest-v1',model,seed,trainYears:years.filter(year=>year<cutoff),testYears,trainCount:train.length,testCount:test.length,
    metrics:learningMetrics(actual,predictions.map(row=>row.predicted)),baseline:learningMetrics(actual,predictions.map(row=>row.baseline)),loss,predictions}
}
