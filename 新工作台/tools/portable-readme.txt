金沙江生态评估工作台 · Windows 便携版

1. 转发整个 ZIP。接收者在 Windows 10 / 11 x64 上将 ZIP 完整解压到本机目录。
2. 双击「金沙江生态评估工作台.exe」，浏览器会自动打开工作台。
3. 任务栏通知区域有工作台图标，可重新打开工作台、查看已存成果或退出。

适用系统为 Windows 10 / 11 x64，需要可正常运行 WebGL 的浏览器。
便携包内含 Node.js、Sentinel-2 处理环境、离线地图和研究档案。无需安装 Node.js 或 Python。
本地服务只监听 127.0.0.1。如默认 8732 端口忙，会自动尝试 8733 至 8761。

生态数据修订保存在当前用户的 %LOCALAPPDATA%\JinshaWorkbench\ecology-workflow.sqlite。
如需备份修订，请先退出工作台，再复制这份文件及同目录的 ecology-workflow.sqlite-wal（若存在）。
原始档案与专业数据以软件内的来源说明、覆盖区和口径为准。

智能体可使用软件附带的本地查询功能。电脑已安装并运行 Ollama 时，
还可使用本机的 qwen2.5:3b 模型理解问题，软件继续调用同一组生态评估和数据工具。

首次若没有自动打开浏览器，可在通知区选择「在浏览器打开」。
启动失败时，日志位于 %LOCALAPPDATA%\JinshaWorkbench。
数据和第三方许可见软件来源面板、来源说明和 licenses 文件夹。

地图资料署名
• 离线区域影像使用 NASA Blue Marble。联网时可选 EOX 2024 Sentinel-2 cloudless 多级影像，按非商业研究条件使用，署名与许可在图中展示。https://cloudless.eox.at/documentation/license
• 区域高程与晕渲使用 Mapzen Terrarium Terrain Tiles。https://github.com/tilezen/joerd/blob/master/docs/attribution.md
• 河网使用 HydroRIVERS v1.0，HydroSHEDS © World Wildlife Fund, Inc. (2006–2022)。https://www.hydrosheds.org/products/hydrorivers

持续资料与研究限制
• 同一套工作台既可直接由网页访问，也可由本启动软件打开。
• 服务运行期间每六小时检查七天气象预报，每日检查 NOAA 观测。关闭网页后继续，退出通知区程序后停止。
• 首次离线可用随包快照；快照原有时间不因启动而变新。预报抓取超过 12 小时但仍在有效期内时，保留逐日图和格点 × 日期矩阵作只读回看。批次过期后停止展示未来压力。
• 运行资料保存在 %LOCALAPPDATA%\JinshaWorkbench\live-data，不覆盖原始档案。
• 生态风险模型尚未校准。EEI 是无固定 100 分上限的经验分，站点均值不能解释为流域面积统计。
• 模拟总览、虚拟预案、示例视频和假动态告警已删除。
• BUILD.json 记录构建版本、时间与文件哈希；成果 JSON 可下载备份和重新导入。

界面使用
• 首页点“历年热图”，选择站点和年份，再点“查看评估依据”。右侧的“复核队列”可查看需要核对的站点。
• “生态评估 → 两期变化”可选对照年。点共同样本站可查看原值及差值。RSEI 双图在“结果与证据”中。
• “成果中心”可以校验、复开、比较和导出保存的证据。将完整证据 JSON 发给同学，他可以在自己的成果中心导入。
• “结果与证据”“智能体与修正”仍可打开；右侧的关闭按钮可再次释放地图宽度。
• 选中站点后，“查看本站依据”在结果面板原地展开当年依据，换站点或年份后重新打开。
