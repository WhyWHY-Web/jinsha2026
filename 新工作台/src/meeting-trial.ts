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
