import { execFile, spawn, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile)
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const workbench = fileURLToPath(new URL('../', import.meta.url))
const demoDir = resolve(workbench, 'releases', '离线演示包')
const siteDir = join(demoDir, 'site')
const pdfOut = join(demoDir, '示例会审简报-石鼓南侧.pdf')

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.gz': 'application/gzip',
  '.tif': 'image/tiff',
  '.txt': 'text/plain; charset=utf-8',
}

async function freePort() {
  const probe = createNetServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(resolveClose => probe.close(resolveClose))
  return port
}

async function startBackend(scratch) {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  let log = ''
  const child = spawn(process.execPath, ['server/index.ts'], {
    cwd: workbench,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      JINSHA_WORKBENCH_PORT: String(port),
      JINSHA_WORKBENCH_STATE: join(scratch, 'workflow.sqlite'),
      JINSHA_WORKBENCH_RUNTIME: join(scratch, 'runtime'),
      JINSHA_LIVE_UPDATES: 'off',
      JINSHA_AGENT_MODEL: 'off',
      JINSHA_WEB_ORIGIN: '',
      JINSHA_WEB_PROXY_SECRET: '',
    },
  })
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })

  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Local backend startup timed out:\n${log}`)), 25000)
    const check = () => {
      if (log.includes(origin)) {
        clearTimeout(timer)
        resolveReady()
      }
    }
    child.stdout.on('data', check)
    child.once('exit', code => {
      clearTimeout(timer)
      rejectReady(new Error(`Local backend exited (${code}):\n${log}`))
    })
    check()
  })

  return {
    origin,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit')
        child.kill()
        await closed
      }
    },
  }
}

async function startStaticSiteServer(rootDir) {
  const resolvedRoot = resolve(rootDir)
  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (!['GET', 'HEAD'].includes(req.method || '')) {
        res.writeHead(405).end()
        return
      }
      const rel = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '') || 'index.html'
      const target = resolve(resolvedRoot, rel)
      if (!target.startsWith(resolvedRoot + sep) && target !== resolvedRoot) {
        res.writeHead(403).end()
        return
      }
      const meta = await stat(target).catch(() => null)
      if (!meta?.isFile()) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, {
        'Content-Type': mimeTypes[extname(target)] || 'application/octet-stream',
        'Content-Length': meta.size,
        'Cache-Control': 'no-cache',
      })
      if (req.method === 'HEAD') res.end()
      else createReadStream(target).on('error', () => res.destroy()).pipe(res)
    } catch {
      res.writeHead(500).end()
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  return {
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections()
      await new Promise(resolveClose => server.close(resolveClose))
    },
  }
}

async function findChrome() {
  const candidates = [
    process.env.JINSHA_CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  for (const exe of candidates) {
    if ((await stat(exe).catch(() => null))?.isFile()) return exe
  }
  return null
}

function buildPs1Script() {
  return `$ErrorActionPreference = 'Stop'
$SiteDir = Join-Path $PSScriptRoot 'site'
if (-not (Test-Path $SiteDir)) {
  Write-Host '未找到 site 目录，请确认完整拷贝离线演示包。' -ForegroundColor Red
  exit 1
}

$Mime = @{
  '.html'    = 'text/html; charset=utf-8'
  '.js'      = 'text/javascript; charset=utf-8'
  '.mjs'     = 'text/javascript; charset=utf-8'
  '.css'     = 'text/css; charset=utf-8'
  '.json'    = 'application/json; charset=utf-8'
  '.geojson' = 'application/geo+json; charset=utf-8'
  '.png'     = 'image/png'
  '.jpg'     = 'image/jpeg'
  '.webp'    = 'image/webp'
  '.svg'     = 'image/svg+xml'
  '.woff2'   = 'font/woff2'
  '.gz'      = 'application/gzip'
  '.tif'     = 'image/tiff'
}

$Listener = $null
$Port = 0
for ($p = 8765; $p -le 8795; $p++) {
  try {
    $l = [System.Net.HttpListener]::new()
    $l.Prefixes.Add("http://127.0.0.1:$p/")
    $l.Start()
    $Listener = $l
    $Port = $p
    break
  } catch {
    if ($l) { $l.Close() }
  }
}

if (-not $Listener) {
  Write-Host '无法在 127.0.0.1:8765-8795 绑定本地演示端口。' -ForegroundColor Red
  exit 1
}

$Url = "http://127.0.0.1:$Port/"
Write-Host "金沙江流域森林生态智能评估 · 离线演示已启动: $Url" -ForegroundColor Green
Write-Host '正在打开默认浏览器，请保持本窗口开启（按 Ctrl+C 停止服务）...'
Start-Process $Url

$RootFull = [System.IO.Path]::GetFullPath($SiteDir)
try {
  while ($Listener.IsListening) {
    $Ctx = $Listener.GetContext()
    $Req = $Ctx.Request
    $Res = $Ctx.Response
    try {
      $RelPath = [System.Uri]::UnescapeDataString($Req.Url.AbsolutePath.TrimStart('/'))
      if ([string]::IsNullOrWhiteSpace($RelPath)) { $RelPath = 'index.html' }
      $RelPath = $RelPath.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
      $FullPath = [System.IO.Path]::GetFullPath((Join-Path $RootFull $RelPath))
      if (-not $FullPath.StartsWith($RootFull) -or -not (Test-Path $FullPath -PathType Leaf)) {
        $Res.StatusCode = 404
        $Res.Close()
        continue
      }
      $Ext = [System.IO.Path]::GetExtension($FullPath).ToLowerInvariant()
      $Res.ContentType = if ($Mime.ContainsKey($Ext)) { $Mime[$Ext] } else { 'application/octet-stream' }
      $Res.AddHeader('Cache-Control', 'no-cache')
      $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
      $Res.ContentLength64 = $Bytes.Length
      if ($Req.HttpMethod -ne 'HEAD') {
        $Res.OutputStream.Write($Bytes, 0, $Bytes.Length)
      }
      $Res.Close()
    } catch {
      try { $Res.StatusCode = 500; $Res.Close() } catch {}
    }
  }
} finally {
  $Listener.Stop()
  $Listener.Close()
}
`
}

function buildBatScript() {
  return `@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0启动离线演示.ps1"
if errorlevel 1 pause
`
}

function buildReadme() {
  return `金沙江流域森林生态智能评估 · 离线演示包
========================================

目录说明：
1. site/                    离线可运行的完整静态站点（含 Service Worker 缓存与 20 站兜底快照）
2. 示例会审简报-石鼓南侧.pdf  由 Chromium 打印路径直接导出的文字层 A4 简报（含石鼓南侧 9 格会审与逐句核查）
3. 启动离线演示.bat          Windows 一键启动本地 http://127.0.0.1 服务并自动打开浏览器
4. 启动离线演示.ps1          PowerShell 启动脚本（无需额外安装 Node.js）

使用方式：
- 将整个“离线演示包”目录拷贝至 U 盘或目标演示电脑。
- 双击“启动离线演示.bat”，浏览器将自动打开工作台首页（“森林会审”）。
- 首次访问后，即使完全断开网络，仍可查看会审示例、林格证据、20 站趋势表及归档回放。
`
}

async function main() {
  const scratch = await mkdtemp(join(tmpdir(), 'jinsha-offline-demo-'))
  let backend
  let staticServer
  try {
    await rm(siteDir, { recursive: true, force: true })
    await mkdir(demoDir, { recursive: true })

    console.log('1/4 启动临时本地数据服务并导出静态站点...')
    backend = await startBackend(scratch)
    const exp = spawnSync(
      process.execPath,
      ['scripts/export_web.mjs', '--origin', backend.origin, '--output', siteDir],
      { cwd: workbench, stdio: 'inherit' }
    )
    if (exp.status !== 0) throw new Error(`export_web.mjs 退出码 ${exp.status}`)
    await backend.stop()
    backend = undefined

    console.log('2/4 启动临时静态站点并打印石鼓南侧示例简报 PDF...')
    staticServer = await startStaticSiteServer(siteDir)
    const chrome = await findChrome()
    if (!chrome) throw new Error('未找到 Chrome 或 Edge，可执行文件缺失，无法打印示例 PDF')

    const printProfile = join(scratch, 'chrome-profile')
    await mkdir(printProfile, { recursive: true })
    const printUrl = `${staticServer.origin}/?print=brief&online=0&model=0`
    await execFileAsync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-proxy-server',
        `--user-data-dir=${printProfile}`,
        '--virtual-time-budget=7000',
        '--no-pdf-header-footer',
        `--print-to-pdf=${pdfOut}`,
        printUrl,
      ],
      { cwd: workbench, timeout: 45000 }
    )
    const pdfMeta = await stat(pdfOut)
    console.log(`已生成示例 PDF: ${pdfOut} (${(pdfMeta.size / 1024).toFixed(1)} KiB)`)

    console.log('3/4 写入离线启动脚本与说明文件...')
    await writeFile(join(demoDir, '启动离线演示.ps1'), '\uFEFF' + buildPs1Script(), 'utf8')
    await writeFile(join(demoDir, '启动离线演示.bat'), buildBatScript(), 'utf8')
    await writeFile(join(demoDir, '说明.txt'), buildReadme(), 'utf8')

    console.log(`4/4 离线演示包构建完成: ${demoDir}`)
  } finally {
    await staticServer?.close().catch(() => {})
    await backend?.stop().catch(() => {})
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}

await main()
