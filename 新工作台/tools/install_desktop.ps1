param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'JinshaWorkbench\Launcher'))
$ErrorActionPreference = 'Stop'
$workbenchPath = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
if ([int](& $nodePath -p 'parseInt(process.versions.node)') -lt 24) { throw '需要 Node.js 24 或更新版本。' }
$npmPath = (Get-Command npm.cmd -ErrorAction Stop).Source
Push-Location $workbenchPath
try {
    & $npmPath run build
    if ($LASTEXITCODE -ne 0) { throw '本机工作台构建失败，保留原启动器。' }
} finally {
    Pop-Location
}
if (-not (Test-Path -LiteralPath (Join-Path $workbenchPath 'dist\index.html'))) { throw '请先在新工作台目录执行 npm.cmd run build。' }
$git = Get-Command git.exe -ErrorAction SilentlyContinue
if ($git) {
    $repo = Split-Path -Parent $workbenchPath
    $commit = & $git.Source -C $repo rev-parse --verify HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $commit -match '^[0-9a-f]{40}$') {
        $dirty = & $git.Source -C $repo status --porcelain --untracked-files=no -- '新工作台' 'deploy/write_release.mjs'
        if ($LASTEXITCODE -ne 0) { throw '未能核对本机版本。' }
        $sourceDirty = ([bool]$dirty).ToString().ToLowerInvariant()
        & $nodePath (Join-Path $repo 'deploy\write_release.mjs') $commit 'desktop-local' $sourceDirty
        if ($LASTEXITCODE -ne 0) { throw '未能写入本机构建标识。' }
    }
}
$frameworkPath = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compilerPath = Join-Path $frameworkPath 'csc.exe'
if (-not (Test-Path -LiteralPath $compilerPath)) { throw '未找到 Windows .NET Framework 编译器。' }
New-Item -ItemType Directory -Path $Destination -Force | Out-Null
$launcherPath = Join-Path $Destination '金沙江研究启动台.exe'
$compileArgs = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Xaml.dll',
    "/reference:$frameworkPath\WPF\PresentationFramework.dll", "/reference:$frameworkPath\WPF\PresentationCore.dll",
    "/reference:$frameworkPath\WPF\WindowsBase.dll", "/win32icon:$PSScriptRoot\launcher.ico",
    "/win32manifest:$PSScriptRoot\Launcher.manifest", "/resource:$PSScriptRoot\LauncherWindow.xaml,Jinsha.Launcher.xaml",
    "/resource:$PSScriptRoot\launcher.ico,Jinsha.Launcher.ico", "/out:$launcherPath",
    "$PSScriptRoot\WindowsLauncher.cs", "$PSScriptRoot\LauncherWindow.cs")
& $compilerPath @compileArgs
if ($LASTEXITCODE -ne 0) { throw '桌面启动器编译失败。' }
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $Destination 'workbench.path'), $workbenchPath, $utf8)
[IO.File]::WriteAllText((Join-Path $Destination 'node.path'), $nodePath, $utf8)
$desktopPath = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktopPath '金沙江研究启动台.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $launcherPath
$shortcut.WorkingDirectory = $Destination
$shortcut.Description = '金沙江生态研究工作台 · 一键启动、服务状态与研究入口'
$shortcut.IconLocation = "$launcherPath,0"
$shortcut.Save()
Write-Output "已安装：$launcherPath"
Write-Output "桌面入口：$shortcutPath"
