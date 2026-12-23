// Each round uses a different set of ten claims. Only the assignment is fixed.
export function trialCsv():string{
  const schedule=['ABC','ACB','BAC','BCA','CAB','CBA']
  const methods:Record<string,string>={A:'纯人工',B:'关键词与模板',C:'AI 辅助'}
  const columns=[
    '匿名编号','顺序','轮次','材料组','条件','方法','程序版本','材料编号与来源','真实原句数','构造句数',
    '独立标注员甲','独立标注员乙','分歧裁决人','打开材料时间','合格稿提交时间','总耗时秒（含等待查证改稿）',
    '模型版本','提示词版本','模型等待秒','调用次数','总 tokens','实付成本元','实际方法与回退原因',
    '自动漏错数','自动漏错分母（有错）','自动误报数','自动误报分母（无错）','自动转人工数','自动转人工分母（全部）',
    '最终漏错数','最终漏错分母（有错）','最终误报数','最终误报分母（无错）','最终转人工数','最终转人工分母（全部）',
    '编造引用数','高风险因果误放行数','漏错案例编号','异常值与说明','匿名评价','是否合格','相对本人 A 节时比例',
  ]
  const rows=schedule.flatMap((order,person)=>Array.from(order,(condition,i)=>{
    const fixed=['P0'+(person+1),order,i+1,'材料'+(i+1),condition,methods[condition]]
    return [...fixed,...Array(columns.length-fixed.length).fill('')]
  }))
  return '\uFEFF'+[columns,...rows].map(row=>row.join(',')).join('\r\n')+'\r\n'
}

// These are blank instruments, never trial results or proof of adoption.
export async function downloadTrialKit(){
  const names=['00 试用执行手册.md','01 试用轮次.csv','02 逐句观察.csv','03 判定依据.csv','04 访谈与接手记录.csv','trialstats.py']
  const root=new URL(import.meta.env.BASE_URL,location.href)
  const files=Object.fromEntries(await Promise.all(names.map(async name=>{
    const response=await fetch(new URL('trial/'+encodeURIComponent(name),root))
    if(!response.ok)throw Error('试用工具读取失败，请联网后重试。')
    return [name,new Uint8Array(await response.arrayBuffer())] as const
  })))
  const {strToU8,zipSync}=await import('fflate')
  files['来源与执行状态.txt']=strToU8('本包取自用户提供的双方案配套 05 真实试用与效果评价手册。\r\n仅含待执行设计、匿名排班及空白原表，未记录真实参与者、节时、准确率或费用。\r\n先阅读 00 手册。三包材料各 10 句且同人不重复；6 名真实参与者、18 轮、180 次判读，主比较 C 对 B。\r\nPython 3.9+ 在解压目录运行 python trialstats.py；未开展与未取得值保持空白。\r\n请另存经授权的真实原表，勿向公开仓库或模型发送个人信息和未经许可的资料。\r\n工具说明与部分代码由 Codex 辅助生成，不能代替真实使用、独立判读或团队声明。\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([new Uint8Array(zipSync(files))],{type:'application/zip'}))
  link.download='金沙江-真实试用执行工具-空白.zip'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}
