// Shared with the public snapshot: descriptions reflect tools that really exist.
export const backendTopics = [
  {id:'service',title:'本机服务与部署',match:/后端|Node|服务|启动|端口|部署|监听|健康|health|配置|环境变量/iu,
    text:'后端是 Node.js 24 + TypeScript，默认只监听 127.0.0.1:8732；开发前端 5173 代理本机接口。桌面启动器会在 8732 忙时尝试 8733–8761。/api/health 检查服务和站点台账；/api/live/status 才是资料来源的更新状态。GitHub Pages 网页直接支持浏览器内修正、撤销、现场导入与核查，基础资料随 main 发布更新。全部后台功能可按 deploy 部署为经过认证的同源 HTTPS 服务，其他电脑直接打开网址；未部署在线后端前，Pages 不运行后台采集或新增遥感任务。',
    routes:'/api/health · /api/live/status',source:'server/index.ts · server/README.md'},
  {id:'data',title:'资料来源与数据流',match:/来源|数据流|数据层|目录|数据源|档案|外部|接入|卫星|Landsat|Meta/iu,
    text:'系统/data 是只读源档案；新工作台/data 保存公开研究资料。运行快照写入独立 live-data，修正写入用户 SQLite。当前支持 Landsat RSEI 档案、Sentinel-2 小范围真实 NDVI、NASA POWER 年度气候、NOAA 日观测、CHIRPS v2、WorldCover 2021 和 SoilGrids。Meta 1 m 树冠高度、设备协议直连和全流域增量影像处理尚未接入。',
    routes:'/api/catalog · /api/dashboard · /api/live/status',source:'README.md · server/index.ts'},
  {id:'ecology',title:'生态指标与模型',match:/EEI|公式|分数|评分|等级|生态指标|碳密度|风险|模型|评估方法|权重/iu,
    text:'当前 EEI 使用 jinsha-legacy-ecology-v1 八项经验加权公式。固定地形与土地覆盖条件下，EEI 的年度变化仅由水源涵养项随年降水改变，年均气温不直接改变当前 EEI，但会影响退化与风险敏感性。EEI 没有固定 100 分上限，NDVI 未进入 EEI。区域结果为有效站点等权均值。风险敏感性 ≥58 高、45–58 中、<45 低；不是灾害发生概率。两期变化只使用共同有效站点。',
    routes:'/api/ecology/options · /api/ecology/assess',source:'server/ecology.ts'},
  {id:'algorithms',title:'机器学习、深度学习与过程模型',match:/学习|算法|随机森林|SVM|XGBoost|CNN|U-Net|LSTM|Transformer|SWAT|InVEST|SCS|RUSLE|Biome|Diffusion|训练/iu,
    text:'算法中心提供真实年度 NDVI 的随机森林、双隐层神经网络、线性 ε-SVR、普通梯度提升回归树与年度 LSTM 五种回测，支持时间留出、滚动年份与整水文子流域留出，展示 MAE、RMSE、R²、上一年保持基线及最差折，每折导出训练与测试站点、年份、输入和预测。外部参照工具可比较同站同年同方法的 EEI、NDVI、气温与降水；参照由用户提供并确认空间支持，不自动证明来源独立性或 EEI 已校准。这是浏览器内研究实验，不进入正式 EEI。SVR、提升树和 LSTM 是固定参数实验实现，未做调优；提升树不是 XGBoost 软件，LSTM 不是 ConvLSTM。CNN/U-Net、Transformer 缺专用标注/多源样本，未训练。生态过程耦合实验读取真实背景林地比例，按用户的 CN、R/K/LS/C/P、四碳库密度、单次降雨和假设面积，运行 SCS-CN 产流、RUSLE 年均坡面侵蚀与覆盖碳库对比。参数初值是教学示例，未独立校准；事件雨量不代替年侵蚀力，输出不进入 EEI。完整 SWAT、InVEST、Biome-BGC 和 Diffusion 引擎尚未接入。',
    routes:'数据管理 → 算法与模型',source:'src/AlgorithmCenter.tsx · src/learning.ts'},
  {id:'amend',title:'区域异常修正与补充',match:/修正|更正|异常|修改|手动|编辑|补录|撤销|回滚|版本|区域.*数据/iu,
    text:'先指定区域、框选或站点，再选择档案年份、年均气温或年降水，填写新值、来源、理由。preview 返回受影响站点和旧值，commit 必须携带该预览的 revision；冲突返回 409。修正会重算评估和站点时序，不覆盖原档案。revert 带当前 revision 撤销。新增现场数据走独立 CSV 预览导入，不能将瞬时传感器值直接当作年均输入。',
    routes:'POST /api/ecology/amendments/preview · POST /api/ecology/amendments · POST /api/ecology/amendments/{id}/revert',source:'server/workflow.ts · src/EcologyPane.tsx'},
  {id:'field',title:'人工 / 其他来源数据添加',match:/导入|添加|CSV|无人机|现场|传感器|土壤湿度|树冠|水位/iu,
    text:'现场资料支持手动填写或 CSV 批量添加气温、降水、土壤湿度、水位、NDVI、树冠高度。sensor 必须有点坐标，uav 必须有 bbox，时间必须带时区。零值有效，缺测留空；逐行校验单位、范围与重复项。同源同记录不同值不覆盖。确认导入绑定内容哈希，原值与来源说明在服务版保留于运行目录、Pages 版保留于当前浏览器，标为人工导入待核查。',
    routes:'/api/field-data · POST /api/field-data/preview · POST /api/field-data/imports',source:'server/field-data.ts · src/FieldDataPanel.tsx'},
  {id:'remote',title:'Sentinel-2 处理',match:/Sentinel|遥感处理|COG|STAC|SCL|掩膜|有效覆盖|波段|NDVI.*计算/iu,
    text:'处理 Earth Search sentinel-2-c1-l2a 的 B04/B08/SCL，应用反射率 scale/offset，计算 (NIR−Red)/(NIR+Red)，只保留 SCL 4/5/6。范围上限 0.3°×0.3°，输出网格 20 m。有效覆盖至少 5% 且成果齐备才发布；失败/低覆盖保留上次可用成果。每 6 小时检查、失败 1 小时重试，任务和 AOI 可恢复。5% 不是代表性保证。',
    routes:'/api/remote-sensing · POST /api/remote-sensing/jobs',source:'server/remote-sensing.ts · tools/process_sentinel.py'},
  {id:'forecast',title:'气象预报与采集',match:/预报|气象|Open-Meteo|NOAA|采集|更新|定时|过期|七天|降雨/iu,
    text:'常驻 Node 服务每 6 小时检查 Open-Meteo 七天逐小时预报，每日重扫 NOAA GHCN 的 11 个站。项目站、NOAA 站和预报格点分别登记。预报超过 12 小时未更新时降为只读；有效期结束后停止展示未来驱动。P−ET₀ 是气象差值，不是土壤水量或灾害概率。后台采集在网页关闭后继续，服务退出后停止。',
    routes:'/api/live/forecast · /api/live/observations · POST /api/live/refresh',source:'server/live.ts · server/forecast-model.ts'},
  {id:'rsei',title:'RSEI 与土壤空间支持',match:/RSEI|PCA|主成分|土壤|SoilGrids|子流域|共同像元|共同掩膜/iu,
    text:'RSEI 档案为 2015、2020 和 2025 年，默认三期共同有效像元，可切换各期覆盖。两期比较采用所选年份交集。RSEI 与 SoilGrids 面积统计支持全流域/指定水文子流域，站点或 bbox 不用全域统计替代。土壤为模型栅格样点统计，未直接驱动 EEI。跨传感器与各期独立 PCA 载荷会影响 RSEI 对照。',
    routes:'/api/ecology/rsei · /api/layers/rsei-pair · /api/scientific',source:'server/ecology.ts · server/scientific.ts'},
  {id:'storage',title:'存储、成果与完整性',match:/存储|保存|SQLite|数据库|状态库|哈希|证据|JSON|CSV|PDF|导出|备份/iu,
    text:'服务版修订和成果保存在 ecology-workflow.sqlite，采集/现场/遥感运行文件在独立 live-data。Pages 网页的修正、现场导入、核查与成果保存在当前浏览器，刷新后保留，其他电脑各自独立；清除网站数据会移除这些记录。在线后端部署为受保护的共享项目，多台电脑登录同一实例可操作同一份资料。成果 JSON 包含输入、条件、方法、结果与 SHA-256，重开时比较运行哈希；旧证据保留原数值。不要移动系统/data，不提交 SQLite、bin、tiles 或密钥。',
    routes:'/api/evidence · /api/ecology/amendments',source:'server/workflow.ts · server/evidence.ts · src/saved-runs.ts'},
  {id:'frontend',title:'前后端联动管理',match:/前端|可视化|界面|交互|智能体|命令|权限|管理|改内容|源码/iu,
    text:'智能体可切换页面、定位站点、设置分析区域/年份/情景，调用真实评估，并准备后端数据修正草稿、打开现场导入、运行遥感和资料检查。写数据通过预览与版本校验留痕，前端收到成功响应后重取评估。运行中的智能体管理的是产品数据和视图；任意改写源码/执行 shell 未开放，代码改造应生成开发需求并通过构建测试后发布。',
    routes:'POST /api/ecology/agent · /api/agent/capabilities',source:'server/agent.ts · src/App.tsx'},
  {id:'integration',title:'外部平台与历史专题',match:/山海鲸|AI\s*Earth|工程|水质|洪水|GloFAS|巡检|形变|孪生/iu,
    text:'山海鲸可读取只读 visualization JSON，外部项目尚未验收；AI Earth 需账号和算子授权，当前只支持导出 AOI。工程调度、水质报告、GloFAS 洪水均是公开历史档案。数字孪生闭环以真实输入、评估与修正为基础，自动巡检、形变反演和水位/水质实时设备尚未接入。',
    routes:'/api/integrations/visualization · /api/engineering · /api/water-quality · /api/flood/replay',source:'server/index.ts · server/operations.ts · server/flood.ts'},
] as const;

export function relevantBackendTopics(prompt:string) {
  const matched=backendTopics.filter(topic=>topic.match.test(prompt));
  const priority=(id:string)=>id==='service' && !/架构|端口|监听|Node|健康|部署|启动|health|环境变量/iu.test(prompt)?-1:id==='frontend' && !/前端|界面|智能体|交互|源码/u.test(prompt)?-1:0;
  const specific=matched.filter(topic=>priority(topic.id)>=0);
  return (specific.length?specific:matched.length?matched:backendTopics.filter(topic=>['service','data','frontend'].includes(topic.id))).slice(0,3);
}

export type ProductSource={file:string;text:string}
export function modelAnswerMatchesFacts(answer:string,topicIds:string[]) {
  const required:Record<string,RegExp[]>={
    amend:[/预览|preview/iu,/revision|修订号|版本号/iu,/409|版本冲突|并发冲突|冲突/u,/来源/u],
    ecology:[/经验/u,/100/u,/等权/u],
    algorithms:[/回测|实验/u,/未|待/u,/EEI/iu],
    remote:[/SCL/iu,/20/u,/5\s*%/u],
    field:[/预览|校验/u,/来源/u,/区域|空间/u],
    storage:[/SHA|哈希/iu,/SQLite|数据库/iu],
    rsei:[/共同/u,/子流域/u],
  }
  return topicIds.every(id=>(required[id] ?? []).every(pattern=>pattern.test(answer)))
    && !/通常.*(?:锁|事务)|没有明确.*(?:并发|修正)|准确率\s*(?:达到|为)\s*\d/u.test(answer);
}
export function searchProductSources(prompt:string,sources:ProductSource[]) {
  const terms=[...new Set((prompt.match(/\/api\/[a-z0-9_/?=&.:-]+|[a-z][a-z0-9_-]{2,}/ig) ?? []).map(term=>term.toLowerCase()))]
  const concepts:[RegExp,string[]][]=[[/修正|异常|撤销/u,['修正','revision','preview','amendment','revert']],[/遥感|影像|掩膜/u,['sentinel','scl','coverage','遥感']],[/来源|采集|更新|状态/u,['status','sources','refresh','采集']],[/土壤|剖面/u,['soilgrids','profiles','土壤']],[/模型|公式|指标/u,['stationecology','eei','公式','指标']],[/导入|现场|无人机/u,['csv','previewhash','field-data','导入']],[/证据|保存|哈希/u,['sha256','hashversion','evidence','保存']],[/预报|气象/u,['forecast','et0','气象']],[/学习|算法|训练/u,['learning','backtest','mlp','训练']],[/数据库|存储|路径/u,['sqlite','statepath','runtime','存储']]]
  for(const [pattern,words] of concepts)if(pattern.test(prompt))terms.push(...words)
  if(!terms.length)return []
  const snippets=sources.flatMap(source=>{
    const lines=source.text.split(/\r?\n/),chunks:{file:string;line:number;text:string;score:number}[]=[]
    for(let index=0;index<lines.length;index+=18) {
      const text=lines.slice(index,index+24).join('\n'),lower=text.toLowerCase()
      const score=terms.reduce((sum,term)=>sum+(lower.includes(term)?term.startsWith('/api/')?12:term.length>8?5:2:0),0)
      if(score>0)chunks.push({file:source.file,line:index+1,text,score})
    }
    return chunks
  }).sort((a,b)=>b.score-a.score || a.file.localeCompare(b.file) || a.line-b.line)
  return snippets.slice(0,5).map(({score,...snippet})=>snippet)
}
