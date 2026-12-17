// Observation forms accept one physical row per record. Newlines within
// a field are rejected so row-level diagnostics keep the original line number.
export function csvRow(line:string){
  const result:string[]=[]
  let cell='',quoted=false
  for(let i=0;i<line.length;i++){
    const ch=line[i]
    if(ch==='"'){
      if(quoted&&line[i+1]==='"'){cell+='"';i++}
      else quoted=!quoted
    }else if(ch===','&&!quoted){result.push(cell.trim());cell=''}
    else cell+=ch
  }
  if(quoted)throw new Error('引号未闭合，不支持跨行单元格')
  result.push(cell.trim())
  return result
}
