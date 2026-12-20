param(
  [int]$Port = 12741,
  [string]$BindHost = '127.0.0.1',
  [switch]$Reinstall,
  [switch]$SkipBuild,
  [switch]$Restart
)

# Starts an ISOLATED DSH Web instance for dsh-crew UI development.
# - separate DSH_HOME under this repo's .dev/home
# - separate profile "crew-dev" (not the daily "desktop" profile)
# - separate port (default 12741; the daily DSH GUI stays untouched)
# Nothing in C:\Users\<you>\.dsh or the running DSH app is modified by this script.

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$devHome = Join-Path $repo '.dev\home'
$profileName = 'crew-dev'
$profileDir = Join-Path $devHome "profiles\$profileName"
$logDir = Join-Path $repo '.dev\logs'
$null = New-Item -ItemType Directory -Force $devHome, $logDir

$electron = $env:DSH_NODE_EXECUTABLE
if (-not $electron -or -not (Test-Path $electron)) {
  # Resolve a Desktop install generically: explicit env override first, then
  # common per-user/system locations. No machine-specific path is embedded.
  $candidateRoots = @()
  if ($env:DSH_INSTALL_ROOT) { $candidateRoots += $env:DSH_INSTALL_ROOT }
  if ($env:LOCALAPPDATA) { $candidateRoots += (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness') }
  if ($env:ProgramFiles) { $candidateRoots += (Join-Path $env:ProgramFiles 'DeepSeek Harness') }
  if (${env:ProgramFiles(x86)}) { $candidateRoots += (Join-Path ${env:ProgramFiles(x86)} 'DeepSeek Harness') }
  $resolvedRoot = $null
  foreach ($root in $candidateRoots) {
    $exe = Join-Path $root 'DeepSeek Harness.exe'
    if (Test-Path $exe) { $resolvedRoot = $root; $electron = $exe; break }
  }
  if (-not $electron -or -not (Test-Path $electron)) {
    throw 'DSH_NODE_EXECUTABLE is not set and no default DSH Desktop install was found. Set DSH_NODE_EXECUTABLE and DSH_INSTALL_DIR (or DSH_INSTALL_ROOT).'
  }
  if (-not $env:DSH_INSTALL_DIR) {
    if ($resolvedRoot) { $env:DSH_INSTALL_DIR = Join-Path $resolvedRoot 'resources\app.asar\dsh\node_modules\@deepseek-ai\dsh' }
  }
}
$bin = Join-Path $env:DSH_INSTALL_DIR 'lib\bin.js'
# Note: $bin lives inside app.asar, which PowerShell's Test-Path cannot see.
# The Electron runtime (ELECTRON_RUN_AS_NODE=1) resolves it just fine.
if (-not $env:DSH_INSTALL_DIR) { throw 'DSH_INSTALL_DIR is not set.' }
$node = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) { throw 'node (>= 24) is required for the client build.' }

# Child-only environment. This script process is separate from the daily DSH.
$env:ELECTRON_RUN_AS_NODE = '1'
$env:DSH_HOME = $devHome
$env:DSH_PROFILE = $profileName
$env:DSH_PROFILE_DIR = $profileDir
foreach ($k in @('DSH_WEB_URL', 'DSH_SESSION_ID', 'DSH_SHELL')) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }

function Invoke-DshCli {
  param([string[]]$Arguments, [int]$TimeoutMs = 60000)
  $outFile = Join-Path $logDir 'cli-out.log'
  $errFile = Join-Path $logDir 'cli-err.log'
  $argLine = (@("`"$bin`"") + $Arguments) -join ' '
  $p = Start-Process -FilePath $electron -ArgumentList $argLine -WorkingDirectory $repo -PassThru -WindowStyle Hidden -RedirectStandardOutput $outFile -RedirectStandardError $errFile
  if (-not $p.WaitForExit($TimeoutMs)) { try { $p.Kill() } catch {}; throw "DSH CLI timed out: $argLine" }
  return @{ Code = $p.ExitCode; Out = (Get-Content $outFile -Raw -ErrorAction SilentlyContinue); Err = (Get-Content $errFile -Raw -ErrorAction SilentlyContinue) }
}

function Get-DevLogPaths {
  param([int]$p)
  $base = if ($p -eq 12741) { 'dev-instance' } else { "dev-instance-$p" }
  return @{
    Out = (Join-Path $logDir "$base.out.log")
    Err = (Join-Path $logDir "$base.err.log")
  }
}

function Get-UrlFromLog {
  param([string]$path)
  if (-not (Test-Path $path)) { return $null }
  $text = Get-Content $path -Raw -ErrorAction SilentlyContinue
  if ($text -and ($text -match 'dsh web:\s*(https?://\S+)')) { return $Matches[1] }
  return $null
}

# Preflight the port BEFORE touching logs or building. Port 12741 is often still
# held by the background instance started in a previous run; the old version of
# this script blindly started a second process and surfaced EADDRINUSE.
while ($true) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { break }
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
  $cmd = if ($owner) { [string]$owner.CommandLine } else { '' }
  $isCrewDev = ($cmd -match 'lib\\bin\.js') -and ($cmd -like "*--profile $profileName*") -and ($cmd -like "*--port $Port*")
  if ($isCrewDev) {
    $lp = Get-DevLogPaths $Port
    $existingUrl = Get-UrlFromLog $lp.Out
    if (-not $Restart -and $existingUrl) {
      Write-Host ''
      Write-Host 'DSH Crew 开发实例已经在运行，无需重复启动。'
      Write-Host " 打开地址 : $existingUrl"
      Write-Host " 进程     : PID $($owner.ProcessId) · 端口 $Port"
      Write-Host " 如需重启（例如重新构建后）: pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\dev-instance.ps1 -Port $Port -Restart"
      Write-Host ''
      exit 0
    }
    Write-Host "正在停止旧的 Crew 开发实例 (PID $($owner.ProcessId), 端口 $Port)…"
    Stop-Process -Id $owner.ProcessId -Force -ErrorAction SilentlyContinue
    $freed = $false
    for ($i = 0; $i -lt 30; $i++) {
      Start-Sleep -Milliseconds 200
      if (-not (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)) { $freed = $true; break }
    }
    if (-not $freed) { throw "无法释放端口 $Port（旧 Crew 开发进程 PID $($owner.ProcessId) 未能停止）。" }
    break
  }
  # Some unrelated process owns the port: keep it untouched and use a nearby free port.
  $nextPort = $null
  for ($candidate = $Port + 1; $candidate -le $Port + 30; $candidate++) {
    if (-not (Get-NetTCPConnection -State Listen -LocalPort $candidate -ErrorAction SilentlyContinue)) { $nextPort = $candidate; break }
  }
  if (-not $nextPort) { throw "端口 $Port 被其他进程 (PID $($conn.OwningProcess)) 占用，且附近没有空闲端口。" }
  Write-Host "端口 $Port 被其他进程 (PID $($conn.OwningProcess)) 占用，自动改用空闲端口 $nextPort。"
  $Port = $nextPort
  break
}

if (-not (Test-Path (Join-Path $profileDir 'package.json'))) {
  Write-Host "初始化隔离开发 profile: $profileDir"
  $r = Invoke-DshCli -Arguments @('--profile', $profileName, '--from-default-profile', 'web', '--dump-config')
  if ($r.Code -ne 0) { throw "初始化开发 profile 失败 (exit $($r.Code)): $($r.Err)" }
}

$pkgText = Get-Content (Join-Path $profileDir 'package.json') -Raw -ErrorAction SilentlyContinue
if ($Reinstall -or $pkgText -notmatch '"dsh-crew"') {
  Write-Host '将 dsh-crew 链接进隔离开发 profile…'
  $linkArg = 'link:' + ($repo -replace '\\', '/')
  $r = Invoke-DshCli -Arguments @('plugin', '--profile', $profileName, 'add', $linkArg) -TimeoutMs 120000
  if ($r.Code -ne 0) { throw "安装本地 bundle 失败 (exit $($r.Code)): $($r.Err) $($r.Out)" }
}

if (-not $SkipBuild) {
  Push-Location $repo
  try {
    if (-not (Test-Path (Join-Path $repo 'src\client\avatars.generated.js'))) { & $node 'scripts\build-avatars.mjs'; if ($LASTEXITCODE -ne 0) { throw 'build-avatars failed' } }
    & $node 'scripts\build-client.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'build-client failed' }
  } finally { Pop-Location }
}

Write-Host ''
Write-Host '============================================================'
Write-Host ' DSH Crew · 隔离开发实例'
Write-Host " 地址      : http://${BindHost}:$Port  （如首次打开需要令牌，见下方 DSH 输出）"
Write-Host " DSH_HOME  : $devHome   （独立于日常 %USERPROFILE%\.dsh）"
Write-Host " profile   : $profileName   （日常 desktop profile 未改动）"
Write-Host ' 数据      : UI 演示原型，数据保存在当前浏览器 origin 的 localStorage'
Write-Host ' 停止      : 按 Ctrl+C，或关闭本终端窗口'
Write-Host '============================================================'
Write-Host ''

$logPaths = Get-DevLogPaths $Port
$outLog = $logPaths.Out
$errLog = $logPaths.Err
Remove-Item $outLog, $errLog -ErrorAction SilentlyContinue
$argLine = (@("`"$bin`"") + @('--profile', $profileName, '--host', $BindHost, '--port', "$Port", '--no-open')) -join ' '
$p = Start-Process -FilePath $electron -ArgumentList $argLine -WorkingDirectory $repo -PassThru -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog
try {
  $deadline = (Get-Date).AddSeconds(25)
  $printed = 0
  $urlFound = $null
  while ((Get-Date) -lt $deadline -and -not $p.HasExited) {
    Start-Sleep -Milliseconds 350
    if (Test-Path $outLog) {
      $lines = @(Get-Content $outLog -ErrorAction SilentlyContinue)
      if ($lines.Count -gt $printed) {
        $lines[$printed..($lines.Count - 1)] | ForEach-Object { Write-Host $_ }
        $printed = $lines.Count
        $joined = $lines -join "`n"
        if ($joined -match 'dsh web:\s*(https?://\S+)') { $urlFound = $Matches[1]; break }
        if ($joined -match 'https?://' -or $joined -match 'listening') { break }
      }
    }
  }
  if ($p.HasExited) {
    Write-Host '开发实例启动失败，日志如下：' -ForegroundColor Red
    if (Test-Path $errLog) { Get-Content $errLog -Tail 60 -ErrorAction SilentlyContinue | Write-Host }
    if (Test-Path $outLog) { Get-Content $outLog -Tail 60 -ErrorAction SilentlyContinue | Write-Host }
    exit 1
  }
  if ($urlFound) {
    Write-Host ''
    Write-Host "打开地址: $urlFound" -ForegroundColor Green
    Write-Host "如需重启: pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\dev-instance.ps1 -Port $Port -Restart"
  }
  Write-Host "日志: $outLog"
  $p.WaitForExit()
} finally {
  if ($p -and -not $p.HasExited) { try { $p.Kill() } catch {} }
}
