// Keep signed decimals, dates and grid IDs intact in the printable brief.
export function wrapBrief(value:string,width:number,measure:(s:string)=>number){
  const tokens=value.trim().replace(/\s+/g,' ').match(/R\d+C\d+|\d{4}-\d{2}-\d{2}|[−-]?\d+(?:\.\d+)?(?:\/\d+)?%?|[A-Za-z]+|./gu)??[]
  const rows:string[]=[]
  let line=''
  for(const token of tokens){
    if(line&&measure(line+token)>width){rows.push(line);line=''}
    line+=token
  }
  if(line)rows.push(line)
  return rows
}
