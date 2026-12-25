import {strToU8,zipSync} from 'fflate'
import type {Context} from '../recovery-data.ts'
import {csv} from '../RecoveryTable'
import {data,gaps,gridGeoJSON,qualityReason,roles,sceneUrl,sectors,sites,sources,ticket,verifyScope} from './study.ts'
import guide from './guide.pdf?url'
import {pictures} from './pictures.ts'

async function asset(url:string,magic:string){
  const r=await fetch(url)
  if(!r.ok)throw Error('资源不可用')
  const bytes=new Uint8Array(await r.arrayBuffer())
  if(String.fromCharCode(...bytes.subarray(0,magic.length))!==magic)throw Error('资源格式有误')
  return bytes
}

// Only the frozen study, never the browser form or the current meeting ledger.
export async function downloadPack({info,visible:cells}:Context){
  if(!verifyScope(info,cells))throw Error('样区版本不符')
  const files:Record<string,Uint8Array>={}
  function sheet(name:string,head:string[],rows:unknown[][]){
    files[name+'.csv']=strToU8(csv([head,...rows]))
  }
  const guideFile=await asset(guide,'%PDF-')
  files['00-巡林预查手册.pdf']=guideFile
  files['01-九格核界底图.geojson']=strToU8(JSON.stringify(gridGeoJSON(cells),null,2))
  sheet('02-九格清单',['研究格','事件期NDVI中位偏差','有效期数','完整事件期数','首次连续两期达线的确认期','结局','末次有效随访期','随访缺测期数','海拔中位数m','坡度°','坡向组','雨格','土点','土点距离m','黏粒%','观察范围'],
    cells.map(c=>[c.id,c.impact,c.valid,c.total,c.confirm,c.confirm?'首次达线':'未定',c.lastValid,c.missing,c.z,c.slope,c.face,c.rainId,c.soilId,c.soilM,c.clay,sites.filter(s=>s.grid===c.id).map(s=>s.id).join(' ')]))
  sheet('03-十六个缺口',['研究格','随访期','起日','止日','MODIS缺测原因','候选记录数','最佳单景日期','有效陆地像元','格内像元','占比','补看等级','影像编号','原结局'],
    gaps.flatMap(g=>g.periods.map(p=>[g.id,p.step,p.start,p.end,qualityReason(g.id,p.step),p.scenes.length,p.scene?.date,p.valid,p.total,p.percent,p.tier,p.scene?.id,'未定'])))
  sheet('04-逐景覆盖',['研究格','随访期','日期','影像编号','SCL4或5像元数','格内像元数','是否采用','原景目录'],
    gaps.flatMap(g=>g.periods.flatMap(p=>p.scenes.map(s=>[g.id,p.step,s.date,s.id,s.counts[g.id],p.total,s===p.scene?'是':'否',sceneUrl(s.id)]))))
  sheet('05-同季影像',['观察范围','分区','日期','格内20m像元','四景共同有效','低值个数','低值占共同有效比例','NDVI中位数','影像编号','原景目录'],
    data.sectors.flatMap((s,i)=>data.dates.map((date,j)=>[sites[i].id,sectors[i],date,s.total,s.valid,s.low[j],s.low[j]/s.valid,s.medians[j],data.scenes[j],sceneUrl(data.scenes[j])])))
  sheet('06-降水背景',['CHIRPS格','末月','当月与前两月降水和mm','剔除本年同月P20mm','有效参照年数','不高于P20'],
    data.months.map(m=>[20,m.month,m.p3,m.p20,m.n,m.p3<=m.p20?'是':'否']))
  sheet('07-原始逐期判读',['研究格','阶段','随访序号','期初','期末','有效子格数','NDVI','同季参照','偏差'],
    cells.flatMap(c=>info.frames.map((f,i)=>[c.id,f.phase,f.step,f.start,f.end,c.validity[i],c.level[i],c.base[i],c.delta[i]])))
  sheet('08-四岗交接',['岗位代号','角色','建议时间','动作及交付','实际日期','交付编号','缺项与复核日','接收岗位','回执编号'],
    roles.map(row=>[...row,'','','','','']))
  sheet('09-三处回填空表',['任务','观察范围','研究格','对象','重点','观察状态','现场日期','定位档案号','坡位与坡向','树种与物候','地表覆盖','树冠状况','排水与冲刷','远景号','近景号','观察事实或未到原因','复核意见','下一步与期限'],
    sites.map(s=>[ticket,s.id,s.grid,s.label,s.check,'待核查',...Array(12).fill('')]))
  files['10-复算索引.json']=strToU8(JSON.stringify({run:info.runId,spec:info.spec,sources,...data},null,2))
  sheet('11-两格年初同季偏差',['研究格','年份','起日','止日','第1期','第2期','第3期','第4期','第5期','五期NDVI偏差中位数'],
    data.early.map(r=>[r.grid,r.year,r.start,r.end,...r.delta,r.median]))
  await Promise.all(pictures.map(async(url,i)=>{
    const name='影像/'+data.dates[i]
    files[name+'.webp']=await asset(url,'RIFF')
    files[name+'.wld']=strToU8(['10','0','0','-10',data.extent[0]+5,data.extent[3]-5].join('\r\n')+'\r\n')
  }))
  files['先读我.txt']=strToU8('\uFEFF'+[
    ticket+'  石鼓南侧历史案例  |  供研究组内部复核留痕，尚待核界和许可',
    '先读 00 第 1 页决定查什么，核对第 2 页，获准后打印第 3、4 页。仅供巡林前讨论，不能直接作执法或灾损依据。',
    '01 的研究格使用 WGS84 经纬度，经度在前。B02 在授权端与现行小班、责任区核界，另定安全观察位。不得拿格心导航。',
    '02 至 07 是固定研究结果。空值为缺失或不适用。首次达线指随访连续两期绿度偏差达线，不代表生态恢复。03 和 04 只评价单景可见性，零表示有候选景但无有效陆地覆盖。',
    '05 只计四景同位置 NDVI ≤ 0.30。另作两景复核时，北部共同有效 241 个，低值由 0 增至 44。两套分母不可混用。',
    '06 逐月剔除本年，2015—2025 年相邻三个月合计有重叠。07 阶段依次为 before 事前、event 事件内、cross 跨界、after 随访。',
    '08、09 可复制回填，使用项目内编号。坐标、照片、姓名与回执原件保存在授权档案。网页内部记录单独导出，固定包不含任何本机记录。',
    '10 含窗口、像元索引、原景编号、字节块起点/长度与 SHA-256。11 是每年前五个 MODIS 合成期的偏差，仅比较年初。影像为统一拉伸的真彩色预览，需手动指定 EPSG:32647，10 m/像元，不能用预览图复算 NDVI。',
    'Contains modified Copernicus Sentinel data (2019, 2021, 2022, 2025). Earth Search / Element 84.',
    '工作台运行号 '+info.runId,'云南省巡林制度 '+sources.yunnan,
  ].join('\r\n'))
  const zip=zipSync(files,{level:5})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([new Uint8Array(zip)],{type:'application/zip'}))
  a.download=ticket+'-九格巡林核查包.zip'
  document.body.append(a);a.click();a.remove()
  window.setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
