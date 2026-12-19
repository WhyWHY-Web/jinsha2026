import {useState} from 'react'
import {Download} from 'lucide-react'
import {csvRow} from '../server/observation-csv.ts'
import {reviewBatch,reviewRole,validateReview} from '../server/recovery-review.ts'
import type {ResultCell,Review} from '../server/recovery-types.ts'
import {csv,download} from './RecoveryTable'
import {message,path,readRecovery,type Context} from './recovery-data.ts'

type Draft=Omit<Review,'revision'|'recordedAt'>&{revision:number}
const columns=['runId','eventId','cellId','visitId','revision','role','kind','date','source','lon','lat','canopy','moisture','depth','disturbance','photoRef','reason'] as const
const numeric=['revision','lon','lat','canopy','moisture','depth']
function parse(file:string,cx:Context,records:Review[],cells:ResultCell[]){
  const [header,...lines]=file.replace(/^\uFEFF/,'').split(/\r?\n/)
  if(csvRow(header).join(',')!==columns.join(','))throw Error('列名或顺序有误，请下载本次运行的回填模板。')
  const now=new Date()
  const draft:Draft[]=[]
  for(const [index,line] of lines.entries()){
    if(!line.trim())continue
    try{
      const fields=csvRow(line)
      if(fields.length!==columns.length)throw Error('列数不符')
      if(fields.slice(columns.indexOf('kind')).every(x=>!x))continue
      const input=Object.fromEntries(columns.map((c,i)=>[c,numeric.includes(c)?(fields[i]===''?null:Number(fields[i])):fields[i]]))
      const r=validateReview({info:cx.info,cells},input,records,now)
      const {recordedAt,...row}=r
      draft.push({...row,revision:r.revision-1})
    }catch(e){throw Error('第 '+(index+2)+' 行 · '+message(e).message)}
  }
  reviewBatch({info:cx.info,cells},draft,records,now)
  return draft
}

export function reviewTemplate({visible,info}:Context,records:Review[]){
  const rows=visible.map(c=>{
    const ids=new Set(records.filter(r=>r.cellId===c.id).map(r=>r.visitId))
    let i=1
    while(ids.has(c.id+'-'+i))i++
    return [info.runId,info.spec.eventId,c.id,c.id+'-'+i,0,reviewRole(c),...Array(columns.length-6).fill('')]
  })
  return csv([[...columns],...rows])
}
export function ReviewBatch({cx,records,store,load}:{cx:Context;records:Review[];store:(r:Review[])=>void;load:(r?:Review[])=>Review[]}){
  const [preview,set]=useState<{rows:Draft[];cells:ResultCell[]}>()
  const [notice,note]=useState(''),[busy,wait]=useState(false)
  const {info,visible,catalog}=cx
  function template(){
    download('林格复核回填-'+info.runId.slice(0,10)+'.csv',reviewTemplate(cx,records),'text/csv')
  }
  async function pick(file:File){
    set(undefined);note('');wait(true)
    try{
      if(file.size>750000)throw Error('每批最多 750 KB，请分批复核。')
      // Geometry is absent from the first-screen list. Request it only on preview.
      const result=await readRecovery<{cells:ResultCell[];selection:string}>(path(info.runId)+'export?'+cx.selection.split('?')[1])
      if(result.selection!==cx.selection||result.cells.length!==visible.length)throw Error('筛选已变更，请重新下载回填模板。')
      const rows=parse(await file.text(),cx,records,result.cells)
      set({rows,cells:result.cells})
    }catch(e){note('未写入。'+message(e).message)}
    finally{wait(false)}
  }
  async function confirm(){
    if(!preview||busy)return
    wait(true);note('')
    try{
      const {rows,cells}=preview
      if(catalog.canReview){
        const result=await readRecovery<{runId:string;records:Review[]}>('/api/recovery/reviews',undefined,{runId:info.runId,records:rows})
        if(result.runId!==info.runId)throw Error('运行号不一致，请刷新复核记录。')
        store(result.records)
      }else{
        const latest=load()
        const next=reviewBatch({info,cells},rows,latest,new Date())
        store(load([...latest,...next]))
      }
      set(undefined);note('已保存 '+rows.length+' 条复核记录，原始观测保留。')
    }catch(e){note(message(e).message)}
    finally{wait(false)}
  }
  return <details className="rg-batch">
    <summary>批量回填 CSV · 当前筛选 {visible.length} 格</summary>
    <p>保留模板前六列。kind 为 field（现场）或 scene（影像），date 填研究窗内 YYYY-MM-DD。必填 source、disturbance 和 reason。现场坐标须在林格内，冠层与体积含水率用百分数，水分与观测深度 cm 成对填写。未填写的空白行跳过。修订时使用原编号和当前版本号。</p>
    <div className="rg-export">
      <button onClick={template} disabled={!visible.length||busy}><Download/>复核回填模板</button>
      <input aria-label="读取林格复核 CSV" type="file" accept="text/csv,.csv" disabled={busy||!visible.length}
        onChange={e=>{const file=e.target.files?.[0];if(file)void pick(file);e.target.value=''}}/>
    </div>
    {preview&&<>
      <div className="rg-scroll" tabIndex={0}><table><thead><tr><th>格号</th><th>复核编号</th><th>观测日期</th><th>来源</th><th>新版本</th></tr></thead>
        <tbody>{preview.rows.map(r=><tr key={r.cellId+'/'+r.visitId}><th>{r.cellId}</th><td>{r.visitId}</td><td>{r.date}</td><td>{r.source}</td><td>{r.revision+1}</td></tr>)}</tbody>
      </table></div>
      <button className="rg-primary" disabled={busy} onClick={()=>void confirm()}>确认保存 {preview.rows.length} 条复核</button>
    </>}
    {(notice||busy)&&<p role="status">{busy?'正在核对复核记录…':notice}</p>}
  </details>
}
