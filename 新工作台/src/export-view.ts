import type { AssessmentReport } from './ecology-types'
import { assessmentMeans } from './assessment-export'
import { isDarkTheme } from './theme'
export type ExportRow = [string,string,string]
export type ExportView = {
  element:HTMLElement; topic:string; station:string; year:number | string; metric:string;
  rows:ExportRow[]; method:string; source:string; url:string
  run?:AssessmentReport
}

const safeName = (value:string) => value.replace(/[\\/:*?"<>|\s]+/g,'_').slice(0,48)

function download(blob:Blob, filename:string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  window.setTimeout(()=>URL.revokeObjectURL(link.href),60_000)
}

async function screenshot(element:HTMLElement) {
  const {default:html2canvas} = await import('html2canvas')
  return html2canvas(element,{backgroundColor:isDarkTheme()?'#0c1216':'#f5f6f4',useCORS:true,scale:Math.min(2,window.devicePixelRatio || 1),logging:false,
    onclone:document=>{
      const style = document.createElement('style')
      // html2canvas cannot parse CSS relative colors used by the map pin glow and can paint collapsed <details> bodies overlapping.
      style.textContent = '.pin-shape { box-shadow: 0 0 0 3px rgba(24,106,88,.22) !important; } details:not([open]) > :not(summary) { display: none !important; }'
      document.head.append(style)
      for (const input of document.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
        const track = document.createElement('div')
        const percent = Math.max(0,Math.min(100,(Number(input.value)-Number(input.min || 0))/Math.max(1,Number(input.max || 100)-Number(input.min || 0))*100))
        track.style.cssText = `width:${input.getBoundingClientRect().width}px;height:8px;margin:7px 0;border-radius:5px;background:linear-gradient(to right,#186a58 ${percent}%,#ccd4ce ${percent}%);`
        input.replaceWith(track)
      }
      document.querySelector('.export-message')?.remove()
    }})
}

const filename = (view:ExportView, extension:string) =>
  `金沙江流域森林生态智能评估_${new Date().toLocaleDateString('en-CA')}_${safeName(view.station)}.${extension}`

export async function exportPng(view:ExportView) {
  const canvas = await screenshot(view.element)
  const blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(result=>result ? resolve(result) : reject(new Error('无法生成 PNG 图片')),'image/png'))
  download(blob,filename(view,'png'))
}

const PAGE_W = 1600
const PAGE_H = 1131
const CONTENT_TOP = 265
const FOOTER_TOP = 1015

function page() {
  const canvas = document.createElement('canvas')
  canvas.width = PAGE_W; canvas.height = PAGE_H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,PAGE_W,PAGE_H)
  ctx.fillStyle = '#186a58'; ctx.fillRect(82,77,1436,5)
  return {canvas,ctx}
}

function title(ctx:CanvasRenderingContext2D, text:string, subtitle:string) {
  ctx.fillStyle = '#172326'; ctx.font = 'bold 46px "Microsoft YaHei", sans-serif'; ctx.fillText(text,90,158)
  ctx.fillStyle = '#5a696e'; ctx.font = '24px "Microsoft YaHei", sans-serif'; ctx.fillText(subtitle,92,206)
}

function measureWrappedLines(ctx:CanvasRenderingContext2D, text:string, width:number) {
  const lines: string[] = []
  for (const para of String(text || '').split('\n')) {
    let line = ''
    for (const char of para) {
      if (ctx.measureText(line+char).width > width && line) {
        lines.push(line)
        line = char
      } else {
        line += char
      }
    }
    if (line || !lines.length) lines.push(line)
  }
  return lines
}

function wrap(ctx:CanvasRenderingContext2D, text:string, x:number, y:number, width:number, lineHeight:number) {
  for (const line of measureWrappedLines(ctx,text,width)) {
    ctx.fillText(line,x,y)
    y += lineHeight
  }
  return y
}

function footer(ctx:CanvasRenderingContext2D, number:number, url:string) {
  ctx.fillStyle = '#d7e0dc'; ctx.fillRect(90,1035,1420,1.5)
  ctx.fillStyle = '#5a696e'; ctx.font = '19px "Microsoft YaHei", sans-serif'
  ctx.fillText('金沙江流域森林生态智能评估 · 视图简报 · 读数取自研究档案',90,1068)
  ctx.textAlign = 'right'; ctx.fillText(String(number).padStart(2,'0'),1505,1068); ctx.textAlign='left'
  const address=new URL(url)
  ctx.font = '16px sans-serif'; ctx.fillText('完整视图链接：'+address.origin+address.pathname+'（分析条件完整保留）',90,1098,1330)
}

export async function exportPdf(view:ExportView) {
  const period = typeof view.year === 'number' ? `${view.year} 年` : view.year
  const [shot,{jsPDF}] = await Promise.all([screenshot(view.element),import('jspdf')])
  const pdf = new jsPDF({orientation:'landscape',unit:'px',format:[PAGE_W,PAGE_H],hotfixes:['px_scaling']})
  const pages: HTMLCanvasElement[] = []
  const pushPage = (canvas:HTMLCanvasElement) => { pages.push(canvas) }

  {
    const {canvas,ctx} = page()
    ctx.fillStyle = '#186a58'; ctx.font='bold 36px "Microsoft YaHei", sans-serif'; ctx.fillText('金沙江流域森林生态智能评估',92,330)
    ctx.fillStyle = '#172326'; ctx.font='bold 78px "Microsoft YaHei", sans-serif'; wrap(ctx,view.topic+' · 视图简报',88,470,1380,98)
    ctx.fillStyle = '#5a696e'; ctx.font='32px "Microsoft YaHei", sans-serif'; wrap(ctx,`${view.station}  |  ${period}  |  ${view.metric}`,92,650,1380,44)
    ctx.font='24px "Microsoft YaHei", sans-serif'; ctx.fillText(new Date().toLocaleString('zh-CN')+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone,92,735)
    footer(ctx,1,view.url); pushPage(canvas)
  }

  {
    const {canvas,ctx} = page(); title(ctx,'当前视图','专题地图与面板截图')
    const area = {x:90,y:245,w:1420,h:750}
    const scale = Math.min(area.w/shot.width,area.h/shot.height)
    const w=shot.width*scale, h=shot.height*scale
    ctx.drawImage(shot,area.x+(area.w-w)/2,area.y+(area.h-h)/2,w,h)
    footer(ctx,2,view.url); pushPage(canvas)
  }

  {
    const col1X = 110, col1W = 355
    const col2X = 485, col2W = 420
    const col3X = 925, col3W = 565
    const fontStr = '21px "Microsoft YaHei", sans-serif'
    const lineH = 29
    let {canvas,ctx} = page()
    const drawTableHead = (c:CanvasRenderingContext2D, continued:boolean) => {
      title(c, continued ? '指标表（续）' : '指标表', `${view.topic} · ${view.station} · ${period}`)
      c.fillStyle='#f0f3f0'; c.fillRect(90,CONTENT_TOP - 15,1420,52)
      c.fillStyle='#186a58'; c.font='bold 24px "Microsoft YaHei", sans-serif'
      c.fillText('指标',col1X,CONTENT_TOP + 20)
      c.fillText('值',col2X,CONTENT_TOP + 20)
      c.fillText('单位 / 说明',col3X,CONTENT_TOP + 20)
      c.font = fontStr
    }
    drawTableHead(ctx,false)
    let y = CONTENT_TOP + 42
    let rowIdx = 0
    for (const [name,value,unit] of view.rows) {
      ctx.font = fontStr
      const l1 = measureWrappedLines(ctx,name,col1W)
      const l2 = measureWrappedLines(ctx,value,col2W)
      const l3 = measureWrappedLines(ctx,unit,col3W)
      const maxLines = Math.max(l1.length,l2.length,l3.length,1)
      const rowH = Math.max(42, maxLines * lineH + 16)
      if (y + rowH > FOOTER_TOP) {
        footer(ctx,pages.length + 1,view.url)
        pushPage(canvas)
        ;({canvas,ctx} = page())
        drawTableHead(ctx,true)
        y = CONTENT_TOP + 42
        rowIdx = 0
      }
      ctx.fillStyle = rowIdx % 2 ? '#f8f9f8' : '#ffffff'
      ctx.fillRect(90,y,1420,rowH - 1)
      ctx.fillStyle = '#172326'
      ctx.font = fontStr
      l1.forEach((line,i)=>ctx.fillText(line,col1X,y + 28 + i * lineH))
      l2.forEach((line,i)=>ctx.fillText(line,col2X,y + 28 + i * lineH))
      l3.forEach((line,i)=>ctx.fillText(line,col3X,y + 28 + i * lineH))
      y += rowH
      rowIdx++
    }
    footer(ctx,pages.length + 1,view.url)
    pushPage(canvas)
  }

  {
    let {canvas,ctx} = page()
    title(ctx,'数据口径与来源','使用本简报时请同时核对原始档案和当前筛选条件')
    let y = 290
    const blocks: [string,string][] = [
      ['专题与筛选',`${view.topic}；${view.station}；${period}；${view.metric}`],
      ['处理口径',view.method],
      ['数据来源',view.source],
      ['生成时间',new Date().toLocaleString('zh-CN')+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone],
    ]
    for (const [label,value] of blocks) {
      ctx.font = '25px "Microsoft YaHei", sans-serif'
      const wrapped = measureWrappedLines(ctx,value,1380)
      const needed = 44 + wrapped.length * 38 + 26
      if (y + needed > FOOTER_TOP) {
        footer(ctx,pages.length + 1,view.url)
        pushPage(canvas)
        ;({canvas,ctx} = page())
        title(ctx,'数据口径与来源（续）','使用本简报时请同时核对原始档案和当前筛选条件')
        y = 290
      }
      ctx.fillStyle = '#186a58'; ctx.font = 'bold 26px "Microsoft YaHei", sans-serif'
      ctx.fillText(label,92,y)
      ctx.fillStyle = '#172326'; ctx.font = '25px "Microsoft YaHei", sans-serif'
      y = wrap(ctx,value,92,y + 42,1380,38) + 28
    }
    footer(ctx,pages.length + 1,view.url); pushPage(canvas)
  }

  if (view.run) {
    const run = view.run
    const means = assessmentMeans(run)
    const recordLines = [
      `运行编号：${run.run.id}`,
      `摘要校验（SHA-256）：${run.run.sha256}`,
      `评估模型：${run.method}`,
      `空间范围：${run.scope.id}　范围框（W,S,E,N）：${run.run.parameters.bbox?.join(', ') ?? '不适用'}`,
      `研究年份：${run.year ?? '多年台账基准'}　对照年份：${run.comparison?.year ?? '无'}　评估情景：${run.scenario.id}`,
      `完整性范围：${run.run.hashVersion===2 ? 'v2（含报告结果与规范化参数）' : '旧版（仅含报告内容）'}`,
      ...(run.comparison ? [`配对有效站：${run.comparison.count} 站（${run.comparison.count ? '两期均采用共同有效站点' : '无共同有效输入站点'}）`] : []),
      ...(run.comparison && run.summary.means ? [`本期全部 ${run.summary.count} 个有效站 EEI 筛查指数均值：${run.summary.means.eei}`] : []),
      `统计口径：站点等权均值（有效 ${run.summary.count}/${run.summary.eligible} 站），不代表流域面积占比；有效子流域 ${run.summary.sampledBasins}/${run.summary.totalBasins} 个`,
      '边界提示：EEI 生态筛查指数（无固定 100 分上限）与综合生态风险敏感性维度不同，两套指标不构成因果关系，且尚未经独立地面样本校准。',
      ...run.metricDefinitions.map(({id,name})=>run.comparison
        ? `${name}（${id}）：对照期 ${run.comparison.means?.[id] ?? '缺测'} ｜ 本期 ${means?.[id] ?? '缺测'} ｜ 差值 ${run.comparison.delta?.[id] ?? '缺测'}`
        : `${name}（${id}）：${means?.[id] ?? '缺测'}`),
      '复算方式：请下载对应“证据包 JSON”，按原始输入、参数条件与摘要哈希独立复核。',
    ]
    let {canvas,ctx} = page()
    title(ctx,'可复算评估记录','输入条件、摘要指纹与指标均值对照')
    let y = 275
    const fontStr = '22px "Microsoft YaHei", sans-serif'
    const lineH = 33
    for (const line of recordLines) {
      ctx.font = fontStr
      const wrapped = measureWrappedLines(ctx,line,1410)
      const blockH = wrapped.length * lineH + 8
      if (y + blockH > FOOTER_TOP) {
        footer(ctx,pages.length + 1,view.url)
        pushPage(canvas)
        ;({canvas,ctx} = page())
        title(ctx,'可复算评估记录（续）','输入条件、摘要指纹与指标均值对照')
        y = 275
      }
      ctx.fillStyle = '#172326'; ctx.font = fontStr
      y = wrap(ctx,line,92,y,1410,lineH) + 8
    }
    footer(ctx,pages.length + 1,view.url); pushPage(canvas)
    pdf.setProperties({title:'金沙江流域森林生态智能评估 · '+view.topic,subject:'运行 '+run.run.sha256,creator:'金沙江流域森林生态智能评估'})
  } else {
    pdf.setProperties({title:'金沙江流域森林生态智能评估 · '+view.topic,creator:'金沙江流域森林生态智能评估'})
  }

  pages.forEach((canvas, index) => {
    if (index) pdf.addPage([PAGE_W,PAGE_H],'landscape')
    pdf.addImage(canvas.toDataURL('image/jpeg',.88),'JPEG',0,0,PAGE_W,PAGE_H,undefined,'FAST')
    pdf.link(85,1080,1430,40,{url:view.url})
  })
  pdf.save(filename(view,'pdf'))
}
