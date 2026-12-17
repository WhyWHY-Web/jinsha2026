# 金沙江工作台数据服务

在本文件所在目录运行以下命令，启动独立的本地查询原型。使用 Node.js 24 自带的 TypeScript 类型剥离和 HTTP 模块。

    node index.ts

默认监听 http://127.0.0.1:8732。环境变量 JINSHA_WORKBENCH_PORT 可指定端口。源目录默认是同一项目的「系统」，也可用 JINSHA_WORKBENCH_SOURCE 指向另一份原始档案。「新工作台/dist」有 Vite 构建时，同一个服务也提供应用页面。

完整网页版的服务器配置见 [部署说明](../../deploy/README.md)。只有显式设置固定 `JINSHA_WEB_ORIGIN=https://域名` 和独立的 64 位十六进制 `JINSHA_WEB_PROXY_SECRET` 才监听所有容器网卡；此时每个请求必须通过已鉴权的 HTTPS 反向代理，匹配 Host、HTTPS 转发头与内部密钥，写入还必须带相同 Origin。配套 Caddy 对整个站点与 API 统一登录保护，Node 端口不映射到宿主机。部署使用独立持久卷，研究组成员共享同一个项目状态；没有个人账号或多租户隔离。未配置线上模式时保留原有本机访问边界。

| 路径 | 返回内容 |
| --- | --- |
| /api/ecology/history?baseYear=2015 | 2015—2025 年同一修订下的逐站指标、变化核查及指纹。省略基年则逐年同比 |
| /api/recovery/catalog | 纳入及排除样区、数据版本、支持的试验编号与复核能力。primary 按样区和起止月份列出主试验摘要、状态计数、运行号和随访末帧 |
| /api/recovery/events?area=shigu&rain=p20 | 指定样区逐雨格月序列、阈值、候选事件 |
| /api/recovery/runs/{runId} | 研究配置、时间、分母、结果、证据来源。追加 cells、groups、validation 或 export 获取明细 |
| /api/recovery/holdouts | 事件时间块及留出检验 |
| /api/health | 本地服务与站点台账可用状态 |
| /api/live/status | 各源观测/抓取/有效期、更新状态、覆盖和最近采集记录 |
| /api/live/forecast?batch=批次ID | 七天逐小时气象快照；指定批次不静默替换；过期标记 |
| /api/live/observations | NOAA 各站各变量最近有效观测与近期记录 |
| /api/remote-sensing | 已登记 AOI、真实处理任务及最近发布成果 |
| POST /api/remote-sensing/jobs | 指定项目站或小范围 bbox，提交真实 Sentinel-2 COG / SCL / NDVI 任务 |
| /api/remote-sensing/jobs/{id} | 实际进度、错误和已发布成果 |
| POST /api/remote-sensing/areas/{id} | 开启或暂停此 AOI 的六小时增量检查 |
| /api/remote-sensing/artifacts/{id}/{file} | 已发布成果的 GeoTIFF、预览与来源 JSON；不接受任意文件路径 |
| /api/integrations/visualization | 供山海鲸等展示端读取的同版真实数据 JSON |
| /api/field-data | 人工导入的现场 / 无人机原始记录与审计说明 |
| POST /api/field-data/preview | CSV 单位、时间、空间和重复项预览；不写入 |
| POST /api/field-data/imports | 绑定预览哈希与修订号后导入，冲突不覆盖 |
| POST /api/live/refresh | 本机触发检查，202 返回后后台采集；一分钟冷却与并发去重 |
| /api/dashboard | 站点、流域面平均气候年值、站点 NDVI 均值、地图和目录 |
| /api/monitoring/annual?year=2025&metric=eei | 十项年度 / 背景指标的全站点图层；同年基准计算、保留 null，支持公开静态运行 |
| /api/stations?q=关键词 | 可按站点名称、代号和分区检索 |
| /api/series?metric=ndvi&station=wudongde | 带单位和来源的时间序列，可用 from / to 筛选年份 |
| /api/engineering | 梯级工程公开参数与历史调度档案 |
| /api/flood/replay | 八个历史日流量过程及四个模型格点的第 95 百分位参考值 |
| /api/flood/series?station=xiangjiaba&year=2020 | 一个格点指定年份的逐日模拟流量 |
| /api/water-quality | 八个国考断面在十个报告期的类别与出处 |
| /api/ecology/options | 区域、年份、指标和情景选择 |
| /api/ecology/assess | 按区域评估，并可指定年份、对照年份和情景 |
| /api/ecology/climate-reconciliation | 两套气候档案逐对原值、差值、版本、高程与待核实登记；不重算或覆盖源资料 |
| GET /api/ecology/climate-reviews | 研究时段内的核查批注与修订历史，完整原始记录独立留存 |
| POST /api/ecology/climate-reviews | 绑定 revision 和原记录签名，登记待核实、已解释或退回，资料变化或版本冲突返回 409 |
| /api/ecology/rsei | 遥感档案、共同覆盖统计与可复核参数 |
| /api/layers/rsei?year=2025&mask=common | 子流域绘图值和覆盖率；common 研究窗内三期共同覆盖，annual 当期覆盖 |
| /api/layers/rsei-pair?startYear=2020&endYear=2025&mask=pair | 同尺度双图的全流域、子流域统计。pair 使用两期共同有效像元，annual 列出各期有效覆盖 |
| /api/scientific | 按全流域或子流域查询土壤剖面统计 |
| POST /api/ecology/agent | 自然语言查询、定位、评估和修正草稿 |
| /api/agent/capabilities | 智能体查询范围、真实工具、算法路线和配置模式，不返回凭据 |
| /api/launcher/status | 本机控制中心的站点数、修订记录数、来源待核查数与服务运行时长 |
| GET 或 POST /api/ecology/amendments | 查看历史或提交通过预览的修正 |
| POST /api/ecology/amendments/preview | 预览受影响站点和旧值，返回提交版本 |
| POST /api/ecology/amendments/{id}/revert | 带版本号撤销修正 |
| /api/catalog | 数据集、条数、来源与覆盖年份 |
| /api/layers/ndvi?year=2025 | 返回当年有值的站点 NDVI，以站点代号为键 |
| /api/layers/river-network | HydroRIVERS 干流与本地支流 GeoJSON。无新增干流数据时可回退到旧档案 |
| /api/layers/basin | 本地原始流域边界 GeoJSON |
| /api/layers/expanded-rivers | 新增 HydroRIVERS 河网归档。默认完整河网，detail=major 提供主要河段 |

时序接口支持 ndvi、temperature、precipitation、evapotranspiration、discharge 和 rsei。年度监测图层支持 ndvi、eei、temperature、precipitation、evapotranspiration、forest、carbon、water、habitat、risk。温度和降水应用已确认的本机修订；EEI、碳、水源涵养、生境及敏感性复用既有模型同年基准，不能用台账历史快照冒充当年值。forest 与 habitat 为固定背景。缺测保留 null。

NDVI 的流域时序展示有值站点的算术均值；气候时序的流域值使用档案中的「流域面平均」。监测页筛选汇总是站点等权均值。径流是 GloFAS 模型模拟，部分站点没有此指标。

使用 WGS 84 坐标和 Terrarium XYZ 高程瓦片。原有第 10 级高程与第 5–9 级衍生地形按需读取；原本地影像入口保留数据兼容，未核验覆盖及分发许可，前端停用。默认预览为 NASA Blue Marble，在线影像为 EOX 2024 合成。

资料更新状态独立于健康检查。健康接口返回 200 不代表外源新鲜或科学模型已验证。运行快照写入独立 live-data 根并原子发布；采集失败保留旧快照。静态导出返回发布时快照，只有重新导出才更新资料。

评估返回的 run.sha256 校验除 run 外的完整 JSON，包括输入、共同样本、模型卡、结果和质量说明。EEI 经验模型未归一化到固定 100 分上限。动态资料与本地修订均不覆盖原始档案。

智能体优先区分知识问答与操作命令。后端知识来自 `agent-knowledge.ts` 中逐项核对的产品事实，并检索固定白名单内的产品说明、服务说明和实现源码，返回文件行号；不读取任意文件、运行数据库或凭据。状态问题读取实际来源状态。本机 Ollama 可用时基于事实和检索片段解释，不能生成或执行任意后端代码。前端命令、资料检查、区域修正与导入复用原有工具和校验边界。RF / 双隐层 MLP 的独立 NDVI 回测在浏览器 Worker 中执行，未将研究输出写入正式生态评分。

`POST /api/ecology/agent` 使用 `phase: "plan"` 为明确的两期研究生成只读计划；`phase: "step"` 携带原问题、条件和 `stepId`，服务端重新核对本次工具白名单。步骤仅有 locate、compare、evidence、summary，不能传入任意工具或路径。比较返回 `facts`（两期数值、单位、差值、共同样本、运行 ID 和 SHA-256）；后续步骤可用 `expectedRun` 锁定该哈希，版本变化时返回错误。省略 phase 时仍提供单次完整回答。客户端检查点保留已完成结果，恢复只重试未完成步骤；客户端断开向本机模型传递取消。

`/api/model-terrain/{z}/{x}/{y}.png` 继续限制有效流域瓦片，缓存位于用户运行根的 `terrain-cache/mapzen-terrarium-v1/`，不改写源数据。并发去重与最后读者取消复用前端缓存实现；持久缓存为原始高程，裁切缓存仍带边界版本。`/nearby/v1/` 只映射表内登记的七个随包文件，不开放任意目录读取，公开静态导出带同一资料包与哈希。
