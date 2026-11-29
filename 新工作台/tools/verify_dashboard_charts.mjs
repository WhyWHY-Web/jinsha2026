import assert from 'node:assert/strict'
import { init } from 'echarts'
import { coverComposition,dashboardCharts,radarValues } from '../src/dashboard-charts.ts'

const station={id:'a',name:'测试甲',zone:'上游',cover:{林地:.25,草地:.75}}
const other={...station,id:'b',name:'测试乙',cover:{林地:20,草地:80}}
const missing={...station,id:'c',name:'缺测站',zone:'下游',cover:null}
const invalid={...station,id:'invalid',cover:{林地:8,草地:10}}
const values={eei:150,risk:0,fvc:0,habitat:.8,biodiversity:.7,climate:.6,resilience:.5,disturbance:.25,slide:35,deg:10,lsi:12}
assert.deepEqual(radarValues(values),[0,.8,.7,.6,.5,.75])
assert.equal(radarValues({...values,fvc:null}),null,'缺测维度不能填零后画完整雷达')
assert.equal(radarValues({...values,fvc:2}),null,'超出模型指数范围不能截断伪装成满分')
assert.equal(radarValues(null),null)
const cover=coverComposition([station,other,missing,invalid],null)
assert.equal(cover.find(row=>row.name==='林地').value,.225,'土地覆盖统一比例单位，缺测和无效背景不参与均值')
assert.equal(cover.reduce((sum,row)=>sum+row.value,0),1)
assert.deepEqual(coverComposition([station],missing),[])
const data={stations:[station,other,missing],ndvi:[{year:2024,value:0},{year:2025,value:null}],climate:[{year:2024,precip:1000,temp:0},{year:2025,precip:900,temp:null}]}
const report={stations:[{...station,metrics:values,riskLevel:'低'},{...other,metrics:{...values,eei:100,risk:60},riskLevel:'高'}],summary:{count:2,means:values,grades:{A:1,B:0,C:1,D:0}}}
const charts=dashboardCharts(data,report,station,2025,'全部',{a:0,b:.5,c:null})
assert.equal(charts.zones.find(row=>row.zone==='上游').value,125,'EEI 图保留大于100的实际均值')
assert.equal(charts.zones.find(row=>row.zone==='下游').value,null,'无站可计算分区不画成0分')
assert.deepEqual(charts.distribution.map(row=>row.value),[1,0,1,1])
assert.equal(charts.ndvi.series[0].data[0],0)
assert.equal(charts.stationNdvi.series[0].data[0].value,0)
assert.equal(charts.stationNdvi.series[0].data[2].value,null)
assert.equal(charts.radar.series[0].data[1].name,station.name)
assert.equal(dashboardCharts(data,report,null,2025,'高').top.length,1)
const missingCharts=dashboardCharts(data,report,missing,2025)
assert.deepEqual(missingCharts.driverValues.map(row=>row.value),[null,null,null])
assert.deepEqual(missingCharts.radarSeries,[])
for(const name of ['risk','zone','radar','riskBars','ndvi','stationNdvi','climate','land','drivers','eeiPie']) {
  const chart=init(null,null,{renderer:'svg',ssr:true,width:600,height:320})
  try {
    chart.setOption({...charts[name],animation:false})
    const svg=chart.renderToSVGString()
    assert.ok(svg.includes('<svg'),name+' should render')
    assert.ok(!svg.includes('NaN'),name+' should not have invalid geometry')
  } finally {chart.dispose()}
}
console.log('Verified 10 ECharts options via SSR: original metric scales, missing/zero data, cover proportions, selected-station radar and ranking filters.')
