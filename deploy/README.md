# 完整网页版部署

这份配置将现有产品和 Node 后端放在同一 HTTPS 网站。其他电脑只需浏览器、网址和项目登录密码，不需要安装工作台、Python 或代理。GitHub Pages 仍是静态发布渠道，不能运行这些后台任务。

这是一个受登录保护的**共享项目实例**：使用该项目密码的人会共同看到并修改同一套气候修正、核查历史、现场资料、遥感任务和保存成果。它没有个人账号权限或多租户隔离。不同研究组应使用不同域名、Compose 项目名及独立持久卷部署。

## 服务器准备

准备一台可持续联网的 Linux 服务器、Docker Engine 和 Docker Compose，以及解析到该服务器的域名。开放入站 TCP 80/443；不要映射或公开后端 8732 端口。服务器需要直接访问容器镜像源、npm/PyPI、Open-Meteo、NOAA、Element 84 Earth Search、Sentinel-2 公开 COG 与地形源；配置不需要客户端代理。

Caddy 按域名自动申请和续期 HTTPS 证书，要求 DNS、80/443 与证书持久目录可用，见 [Caddy 自动 HTTPS 条件](https://caddyserver.com/docs/automatic-https)。页面、API、成果下载和发布清单全部经过 [Caddy Basic 登录](https://caddyserver.com/docs/caddyfile/directives/basic_auth)。浏览器第一次访问会弹出原生账号密码框。

服务器克隆本仓库，以下命令均在仓库根目录执行。不要复制本机 SQLite、`live-data`、凭据或用户导入资料到镜像。`Dockerfile.dockerignore` 使用白名单复制必要原始资料和产品资源；构建前及启动时都会列出缺失的必需文件。

## 配置并启动

```bash
cp deploy/config.example deploy/.env
chmod 600 deploy/.env
git rev-parse HEAD
openssl rand -hex 32
docker run --rm -it caddy:2 caddy hash-password
```

填写 `deploy/.env`：

- `JINSHA_WEB_ORIGIN`：唯一正式入口，例如 `https://jinsha.example.org`，不要结尾斜杠或子路径。
- `JINSHA_WEB_PROXY_SECRET`：上一步随机生成的 64 位十六进制字符串，只供内部代理与后端校验。
- `JINSHA_BASIC_USER`：项目登录名，使用无空格的英文字母或数字。
- `JINSHA_BASIC_PASSWORD_HASH`：`caddy hash-password` 输出的 bcrypt 哈希，保留示例中的单引号；浏览器登录输入生成哈希前的原密码。
- `JINSHA_GIT_COMMIT`：本次完整干净检出的 40 位提交号；先提交产品改动再构建，不要用旧提交号标注修改过的文件。

`.env` 已被 Git 忽略，不能提交实际配置。Compose 的单引号能保留 bcrypt 中的 `$`，见 [Docker 环境变量规则](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)。不要将包含密钥的 `docker compose config` 完整输出发到公共日志。

```bash
docker compose --env-file deploy/.env -f deploy/compose.yaml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.yaml build
docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm --no-deps web caddy validate --config /etc/caddy/Caddyfile
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
```

镜像以 Node.js 24 运行后端，独立 Python 虚拟环境安装 rasterio、numpy、requests、Pillow。产品默认界面由同一后端托管，未启用静态快照拦截。服务启动时检查所需资料、构建入口、持久目录写入权限及真实遥感处理环境；健康检查会通过内部密钥读取 `/api/health`。地图内置 5–9 级流域地形、区域地形和三处近景；不复制旧版受忽略的第 10 级瓦片与未核验旧影像，高精度在线地形仍由原有受限代理读取。

打开正式网址登录，核对数据管理中的服务状态。首次采集需要等待源端响应；失败会保留已有有效资料并报告错误，不会伪造最新观测。已发布的三个 Sentinel-2 成果随镜像携带，可立即查看。新增 AOI 与自动采集由服务器执行，关闭浏览器后服务继续运行。

## 验收入口

```bash
curl -I https://jinsha.example.org/
curl --user research https://jinsha.example.org/api/health
curl --user research https://jinsha.example.org/RELEASE.json
```

第一条不带凭据应返回 401；后两条会提示输入项目密码。核对 `RELEASE.json` 的 `mode` 为 `online-service`，`gitCommit` 等于本次发布提交。之后在另一台电脑上实际验证登录、年度评估、修正预览/提交/撤销、核查、CSV 导入、遥感任务、保存成果和下载。后端直接访问、错误 Host、缺少内部密钥、非 HTTPS 转发、跨站写入均应返回 403。

本部署默认使用现有确定性研究助手与真实工具，`JINSHA_AGENT_MODEL=off`。若还要 Ollama 辅助解释，需要在同一容器网络环境另行安装并运行模型；当前助手代码只连接本机 `127.0.0.1:11434`。这不影响评估、研究任务和资料操作工具。SWAT、InVEST 等产品原本尚未实现的引擎不会因部署而新增。

## 数据、升级与备份

`workbench-state` 卷保存 SQLite 成果和修正，以及 `live-data` 中的核查、现场导入、遥感文件、采集快照与地形缓存。`caddy-data` 和 `caddy-config` 保存证书及 Caddy 运行资料。重建镜像或普通 `down` 不删除卷；不要使用 `down -v`。保管项目密码及配置备份，丢失配置后切勿改成无登录公开接口。

升级前停止服务，对 `workbench-state` 卷做完整冷备份，同时备份 Caddy 卷与 `deploy/.env`；再检出目标提交，更新 `JINSHA_GIT_COMMIT`，执行上面的构建和启动命令。复核线上发布提交及关键读写操作。恢复时保留目录和文件权限，将完整卷备份还原到同一版本再启动。

容器配置是部署准备，不能代表已经取得服务器、域名或完成公网验收。浏览器外的原始资料处理与常驻采集依赖服务器正常运行和源端可达。

仓库中的 `Check online deployment image` 工作流会在独立 Linux CI 构建镜像、用临时持久卷启动服务并检查健康状态、访问限制、发布提交及 Python 处理环境；不阻塞 Pages 发布。本机可用 `node 新工作台/tools/verify_web_access.mjs` 检查真实服务边界，并用 `node deploy/verify_proxy.mjs /path/to/caddy` 验证实际 Caddy TLS 与登录反代。后一个测试只使用临时内部证书，禁止安装到系统信任库。
