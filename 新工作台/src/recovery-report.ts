import type {Sensitivity,Totals} from '../server/recovery-types.ts'
import {parseFilter,filterQuery,limitations,qaNames,rainRules,summarize,selectCells,faces} from '../server/recovery-common.ts'
import {briefStatusNames as statusNames} from '../server/brief-facts.ts'
import {referenceLabel,windowLabel} from '../server/study-window.ts'
import {eventText,display,deltaLabel,filterLabel,stageNote,path,readRecovery,type Context} from './recovery-data.ts'
import {writeStudyView} from './recovery-view.ts'
export function studyLink(cx:Context){
  const u=new URL(window.location.pathname,window.location.origin)
  u.searchParams.set('board','study')
  writeStudyView(u.searchParams,{...cx.view,review:undefined})
  return u.toString()
}
export function methods(cx:Context){
  const {info}=cx,{spec}=info
  return [
    '研究范围为 '+windowLabel+' 年。'+referenceLabel+' 年 LC_Type1 为 1–5、QC=0 且 LW=2 的格子，须有 4 个完整植被子格和至少 135 个高程计算格。'+(spec.mask==='stable'?'本次另要求全期稳定林地，仅用于事后对照。':'主试验按事件发生前确定候选。'),
    'P3 为截至当月的三个月累计降水，首两个月无前值。'+rainRules[spec.rain]+'，采用'+(spec.rain==='prior'?'此前至少 4 个有效年':'除当年外至少 8 个有效年')+'同月经验分位数，达到或低于参考线计触发，下一有效月回到线以上确认退出。短记录百分位仅描述研究期内相对偏干。',
    spec.index+' 子格原值乘 0.0001，'+qaNames[spec.qa]+'，取中位数。排除非陆地、无效合成日、高气溶胶、云、雪冰及阴影。按同一格同历序至少 4 年的中位数作基线。偏差为观测减去基线。',
    '事件内至少 60% 完整合成期可判且存在相邻有效期，连续两期偏差 ≤ −'+spec.drop+' 计持续下降。'+(spec.lag?'本次将响应窗向后平移一个完整合成期。':'跨事件边界的合成期不计。')+'随访 8 期，连续两期偏差 ≥ −'+spec.tolerance+' 时以第二期确认，缺测打断连续。',
    '再旱与地类改变终止原随访，完整随访未达与窗口结束分开记录。假设缺口全部达标所得上限仅反映缺测敏感性。绿度回升不能直接推断树木存活、碳汇或群落恢复，也不能据此归因于干旱。',
    '地形按 UTM 分区投影到 35 m 计算格，Horn 梯度求坡度方向。坡度 < 5° 归缓坡，方向一致度 < 0.5 归混合。黏粒按 5、10、15 cm 加权取 0–30 cm 平均，最近点超过 1.4 km 不纳入土壤分组。',
    '至少 5 个雨格含可判林格时，按雨格整块有放回抽样 1,000 次，保留格内全部可判林格。列出事件中位偏差的第 2.5 和 97.5 百分位。该范围只描述现有样本的敏感性，不能推广到全流域。',
  ]
}
export async function pdfReport(cx:Context){
  const {jsPDF}=await import('jspdf')
  const {info,totals:t,visible,view}=cx
  const check=await readRecovery<{selection:string;alternatives:Sensitivity[]}>(path(info.runId)+'validation?'+filterQuery(view.filter))
  if(check.selection!==cx.selection)throw Error('试验或筛选指纹已变更，请重新载入。')
  const pdf=new jsPDF({orientation:'portrait',unit:'pt',format:'a4'})
  const w=pdf.internal.pageSize.getWidth(),h=pdf.internal.pageSize.getHeight()
  pdf.setProperties({title:'森林恢复研究 · '+info.name+' · '+eventText(info.event),subject:windowLabel+' · '+info.runId,creator:'金沙江流域森林生态智能评估'})
  const surface=document.createElement('canvas')
  surface.width=1240;surface.height=1754
  const pen=surface.getContext('2d')!
  const write=(text:string,x:number,y:number,size=25,bold=false,ink='#14372f',max=1080)=>{
    pen.fillStyle=ink;pen.font=(bold?'bold ':'')+size+'px "Microsoft YaHei", sans-serif';pen.fillText(text,x,y,max)
  }
  function line(y:number){
    pen.fillStyle='#cadbd3';pen.fillRect(80,y,1080,2)
  }
  function para(text:string,y:number,size=25){
    let current=''
    pen.font=size+'px "Microsoft YaHei", sans-serif'
    for(const char of text){
      if(pen.measureText(current+char).width>1075){write(current,80,y,size);current='';y+=size+13}
      current+=char
    }
    write(current,80,y,size)
    return y+size+13
  }
  function start(title:string,index:number){
    pen.fillStyle='white';pen.fillRect(0,0,1240,1754)
    pen.fillStyle='#103e36';pen.fillRect(0,0,1240,114)
    write('金沙江流域森林生态智能评估     /     研究简报',80,64,28,true,'#ffffff')
    write('部分 AI 生成 · 规则统计与原始观测复算',80,96,18,false,'#cbe8dd')
    write(windowLabel,975,72,25,false,'#d5eee5')
    write(title,80,204,46,true)
    write(info.name+'     '+eventText(info.event)+'     '+info.spec.index+'     '+rainRules[info.spec.rain],80,266,26)
    line(1620);write('点击打开原试验   ·   '+info.runId,80,1674,23,false,'#176555')
    write(index+' / 3',1068,1674,24)
  }
  function add(){
    pdf.addImage(surface.toDataURL('image/jpeg',.97),'JPEG',0,0,w,h)
    pdf.link(75*w/1240,1630*h/1754,1080*w/1240,66*h/1754,{url:studyLink(cx)})
  }
  start('偏干之后，哪些林地恢复得更慢？',1)
  write(stageNote(t),80,346,32,true,'#8a3b1a')
  const filter=filterLabel(view.filter)
  write('筛选  '+(filter||'全部纳入格')+'     ·     '+t.rain+' 个雨量格     '+t.soils+' 个土点',80,399,23)
  const counts=[['纳入',t.included],['可判',t.judged],['持续下降',t.declined],['确认回升',t.confirmed]] as const
  counts.forEach(([k,n],i)=>{const x=80+i*272
    write(k,x,478,25);write(n+' 格',x,539,40,true,'#096655')
  })
  line(580);write('累计确认数与缺测上限',80,638,28,true)
  t.curve.forEach((p,i)=>{
    const y=701+i*56
    write('第 '+p.step+' 期',80,y)
    if(t.declined>=5){
      const k=548/t.declined
      pen.fillStyle='#e9efed';pen.fillRect(215,y-21,548,23)
      pen.fillStyle='#c9bedb';pen.fillRect(215,y-21,p.possible*k,23)
      pen.fillStyle='#235e91';pen.fillRect(215,y-21,p.confirmed*k,23)
    }
    if(t.declined<5)write(t.declined?'样本不足 5 个，只列原数':'没有持续下降格',215,y,23,false,'#526d63')
    write(t.declined?p.confirmed+' / '+t.declined+' 格，至多 '+p.possible+' 格':'无法估计',805,y,24)
  })
  write('确认以持续下降格为分母。紫色补至缺测全部达标的上限，少于 5 个下降格仅列原数。',80,870,21)
  line(905);write('按海拔和坡向分组',80,970,29,true)
  const boundary=view.filter.boundary??2500
  const labels=['海拔',...faces]
  labels.forEach((v,i)=>write(v,80+182*i,1030,24,true))
  for(const [i,altitude] of (['low','high'] as const).entries()){
    const y=1094+i*65
    write((i?'≥ ':'< ')+boundary+' m',80,y,25)
    faces.forEach((face,j)=>{
      const g=summarize(selectCells(visible,{face,altitude,boundary}))
      const excluded=(view.filter.altitude&&view.filter.altitude!==altitude)||(view.filter.face&&view.filter.face!==face)
      write(excluded?'筛选外':g.included?g.included+' / '+g.declined+' / '+g.confirmed:'0 格',262+j*182,y,23,false,excluded?'#5a7269':'#14372f')
    })
  }
  write('每项依次为纳入、持续下降、确认回升格数。无样本的组合无法估计。',80,1213,22)
  line(1250);write('证据限制',80,1304,28,true)
  let y=para(limitations(t).join(''),1360)
  para('全部结局  '+Object.entries(statusNames).map(([k,v])=>v+' '+t.statuses[k as keyof typeof statusNames]).join('，'),y+21,23)
  add()
  pdf.addPage();start('抗性、回升与替代判据',2)
  function record(label:string,totals:Totals|null,y:number){
    write(label,80,y,24,false,'#17473d',345)
    if(!totals){write('无匹配暴露',465,y,24);return}
    const data=[totals.included,totals.judged,totals.declined,totals.confirmed,totals.curve[2].possible]
    data.forEach((n,j)=>write(String(n),460+94*j,y,24))
    write(totals.judged>=5?deltaLabel(totals.impact):'—',958,y,24)
  }
  const head=(label:string,y:number)=>{
    pen.fillStyle='#edf4ef';pen.fillRect(72,y-38,1096,56)
    write(label,80,y,24,true)
    ;['纳入','可判','下降','确认','上限','事件偏差中位数'].forEach((s,j)=>write(s,j===5?958:460+94*j,y,22,true))
  }
  head('表层黏粒背景',350)
  record('当前筛选',t,420)
  const strata=[['clayLow','黏粒 < 25%'],['clayHigh','黏粒 ≥ 25%'],['unknown','未匹配土点']] as const
  for(const [i,[soil,title]] of strata.entries()){
    if(view.filter.soil&&view.filter.soil!==soil){write(title+'     ·     筛选外',80,483+i*63,24,false,'#526d63');continue}
    record(title,summarize(selectCells(visible,{soil})),483+i*63)
  }
  y=para('单位为林格。上限假设随访缺测均达回升线。事件偏差越负，表示绿度受抑越明显。少于 5 个可判格时隐藏偏差中位数。',673,23)
  head('替代判据',y+55)
  const tests=['同格非偏干同期','下降线 −0.02','下降线 −0.04','4 格优质','含边缘质量','EVI','NDVI','延迟 1 期','仅事前参照']
  const alternatives=tests.map(title=>check.alternatives.find(r=>r.title===title)).filter(r=>!!r).slice(0,7)
  for(const [i,r] of alternatives.entries())record(r.title,r.totals,y+122+i*56)
  y=1360
  line(y-43)
  y=para('每项均固定当前筛选中的林格，再与相应暴露求交。同格非偏干同期按雨格选择同月高于触发线且随访完整的最近年份，不能排除跨年干扰。',y,23)
  para('不同判据重复使用同一批林格，不累加样本数。详细雨格删减与整场留出见历史验证。',y+12,23)
  add()
  pdf.addPage();start('研究方法与来源',3)
  y=333
  for(const [i,line] of methods(cx).entries())y=para((i+1)+'  '+line,y,24)+19
  line(y-10)
  y=para(info.provenance.license,y+37,22)
  write('原生格长  '+display(info.provenance.grid[4],2)+' m / '+display(info.provenance.viGrid[4],2)+' m     ·     EPSG:'+info.provenance.site.utm,80,y+14,23)
  write('数据 SHA-256  '+info.spec.version,80,y+60,21)
  write('算法 SHA-256  '+info.algorithm,80,y+101,21)
  write('高程 SHA-256  '+info.provenance.dem,80,y+142,21)
  write('土壤 SHA-256  '+info.provenance.soil,80,y+183,21)
  line(y+223)
  let z=para('筛选指纹  '+cx.selection,y+273,21)
  for(const key of ['groupA','groupB'] as const){
    if(view[key]==null)continue
    const f=parseFilter(new URLSearchParams(view[key]))
    const g=summarize(selectCells(cx.rows,f))
    write('固定组 '+key.at(-1)+'   '+filterLabel(f)+'   ·   纳入 '+g.included+' 格，下降 '+g.declined+' 格，确认 '+g.confirmed+' 格',80,z+14,21)
    z+=36
  }
  add()
  pdf.save('金沙江森林恢复-'+info.name+'-'+info.runId.slice(0,10)+'.pdf')
}
