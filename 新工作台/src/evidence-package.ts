import {strToU8,zipSync} from 'fflate'
import {assessmentComparisonCsv,assessmentComparisonNote,assessmentCsv,assessmentMeans,csvField} from './assessment-export.ts'
import {pairedInputs,reviewCsv,stationPairs} from './station-comparison.ts'
import {verifySaved,type SavedRun} from './saved-runs.ts'
import type {AssessmentReport} from './ecology-types'

function pairedObservations(report:AssessmentReport){
  const header=['运行 ID','运行 SHA-256','对照年','本期年','站号','站名','指标','单位','对照值','本期值','差值','站点有复核提示']
  const rows=pairedInputs.flatMap(metric=>stationPairs(report,metric.id).map(pair=>[
    report.run.id,report.run.sha256,report.comparison?.year,report.year,pair.id,pair.name,
    metric.name,metric.unit,pair.before,pair.after,pair.change,pair.flagged?'是':'否'
  ]))
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvField).join(',')).join('\r\n')
}

function assessmentNotes(report:AssessmentReport){
  const {summary,scope,comparison,quality,run}=report
  const review=quality.review
  const values=assessmentMeans(report)
  const lines=[
    '研究范围　'+scope.name+' · '+(report.year??'台账基准')+' · '+report.scenario.name,
    '本期有效　'+summary.count+' / '+summary.eligible+' 站。'+assessmentComparisonNote(report)+'。',
    '计算口径　'+summary.spatialSupport+'。'+report.method+'。运行 ID '+run.id,
    'EEI 为项目经验分。NDVI 不参与 EEI 计算。站点等权结果不能推算流域总量或证明因果关系。',
    '指标摘要　'+(comparison?'共同样本本期均值及本期减对照期的差值':'本期样本均值'),
    ...report.metricDefinitions.map(m=>{
      const delta=comparison?.delta?.[m.id]
      return m.name+'　'+(values?.[m.id]??'缺测')+' '+m.unit+(delta==null?'':'　变化 '+(delta>0?'+':'')+delta+' '+m.unit)
    }),
  ]
  if(review){
    lines.push('',review.note,'核查规则　'+review.rules.version+'。共 '+review.flagged+' 站触发，排除 '+review.excluded.length+' 站。')
    if(review.rainSha256)lines.push('CHIRPS 来源 SHA-256　'+review.rainSha256)
    for(const row of review.records)if(row.flags.length)lines.push(row.name+'　'+row.flags.map(f=>f.message).join('。'))
    for(const row of review.excluded)lines.push('排除 '+row.name+'　'+row.reason)
  }
  if(run.hashVersion!==2)lines.push('旧版校验只覆盖报告内容。请在复算前另行核对分析参数。')
  if(comparison?.stations?.length){
    lines.push('paired-inputs.csv 仅列两期都有值的记录。气温和降水为该情景计算输入，原值及修订见快照。')
    for(const metric of pairedInputs){
      const pairs=stationPairs(report,metric.id)
      const up=pairs.filter(pair=>pair.change>0).length,down=pairs.filter(pair=>pair.change<0).length
      lines.push(metric.name+'　共同值 '+pairs.length+' 站，上升 '+up+' 站，下降 '+down+' 站，持平 '+(pairs.length-up-down)+' 站。')
    }
  }else if(comparison)lines.push('快照未提供共同站点明细，未生成两期明细表。')
  return lines
}

function snapshotNotes(run:SavedRun){
  switch(run.kind){
    case 'assessment':return assessmentNotes(run.report)
    case 'recovery':return [run.packet.info.name+'　'+run.packet.info.event.start+' 至 '+run.packet.info.event.end,
      '入组 '+run.packet.totals.included+' 格，结论仅适用于保存的样区、事件及筛选条件。']
    case 'rsei':return ['统计区域　'+run.areaId+'。截至 '+run.pair.endYear+' 年。请核对两期共同有效覆盖。']
    case 'forecast':return ['预报批次　'+run.snapshot.validFrom,'分析范围　'+(run.selection.scopeName??run.selection.scope),
      run.analysis?.windowNote??'以证据快照中记录的有效时段为准。','保存的气象预报不能用作实测记录。']
  }
}

// Build every derivative from the checked snapshot. Live page state may have changed.
export async function buildEvidencePackage(run:SavedRun){
  if(!await verifySaved(run))throw new Error('原始快照无法通过完整性校验，未生成证据包。')
  const files:Record<string,Uint8Array<ArrayBuffer>>={}
  const add=(name:string,body:string)=>{files[name]=new Uint8Array(strToU8(body))}
  add('evidence.json',JSON.stringify(run,null,2))
  if(run.kind==='assessment'){
    const report=run.report
    add('stations.csv',assessmentCsv(report))
    if(report.comparison?.stations?.length){
      add('comparison.csv',assessmentComparisonCsv(report))
      add('paired-inputs.csv',pairedObservations(report))
    }
    if(report.quality.review)add('review.csv',reviewCsv(report))
  }
  add('summary.txt',[
    '金沙江流域生态研究 · 复核说明',run.title,'保存于　'+run.savedAt,'快照 SHA-256　'+run.id,'',
    ...snapshotNotes(run),'','复核步骤',
    '1. 在成果中心选择“导入证据 JSON”，打开解压后的 evidence.json，核对快照校验结果和研究范围。',
    '2. 如需复算，请按原条件打开，核对运行号与资料版本。资料或修订改变可能产生不同结果。',
    '3. manifest.json 记录包内各文件原始字节的 SHA-256。文件摘要与快照摘要的计算范围不同。',
    '校验可发现内容改变，无法证明来源真实或替代现场核查。分享前请确认站点位置与修订信息允许披露。'
  ].join('\r\n'))
  const entries=await Promise.all(Object.entries(files).map(async ([name,bytes])=>{
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    return {name,bytes:bytes.byteLength,sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')}
  }))
  add('manifest.json',JSON.stringify({schema:'jinsha-package-v1',snapshotSha256:run.id,kind:run.kind,files:entries},null,2))
  return new Uint8Array(zipSync(files,{level:5}))
}

export async function downloadEvidencePackage(run:SavedRun){
  const bytes=await buildEvidencePackage(run)
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}))
  const anchor=document.createElement('a')
  anchor.href=url
  anchor.download='金沙江-证据包-'+run.id.slice(0,12)+'.zip'
  anchor.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),5000)
}
