# FreeWorker: one-command install for Windows. No administrator rights, no question, safe to run again (it updates).
#   powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.ps1 | iex"
# Everything goes in %USERPROFILE%\.freeworker and %USERPROFILE%\.local\bin, plus a desktop shortcut. PATH is not changed.
# Downloads: github.com, astral.sh (uv), pypi.org, nodejs.org (checksum verified). Keep this file in plain ASCII.
& {
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
function Say($t) { Write-Host "[freeworker] $t" }
# Native programs write progress on stderr: judge them by their exit code only.
function Run($file, $arguments) {
  $ErrorActionPreference = 'Continue'
  $script:out = & $file @arguments 2>&1 | ForEach-Object { "$_" }
  $script:code = $LASTEXITCODE
}
$base = "$HOME\.freeworker"; $bin = "$HOME\.local\bin"
$fcc = if ($env:FCC_VERSION) { $env:FCC_VERSION } else { '6.19.73' }   # proxy version tested with this release
$repo = if ($env:FREEWORKER_REPO) { $env:FREEWORKER_REPO } else { 'oscardcstudio-cell/free-workers' }
$ref = if ($env:FREEWORKER_REF) { $env:FREEWORKER_REF } else { 'master' }
foreach ($d in $base, $bin, "$HOME\.fcc", "$HOME\.atelier-freeworker") { New-Item -ItemType Directory -Force $d | Out-Null }
$env:PATH = "$base\node;$bin;$env:PATH"
$tmp = Join-Path $env:TEMP ("freeworker-" + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null
try {
  # 1. An older server of ours would keep the folder busy
  $pidFile = "$HOME\.atelier-freeworker\serveur.pid"
  if (Test-Path $pidFile) {
    $old = Get-CimInstance Win32_Process -Filter "ProcessId=$([int](Get-Content $pidFile))" -ErrorAction SilentlyContinue
    if ($old -and $old.CommandLine -like '*server.mjs*') { Stop-Process -Id $old.ProcessId -Force; Start-Sleep 1 }
  }
  # 2. The code: this folder if the script is run from a clone, else the latest version from GitHub
  if ($PSScriptRoot -and (Test-Path "$PSScriptRoot\chef\fw")) { $app = $PSScriptRoot }
  else {
    Say "downloading $repo ($ref)"
    Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$repo/zip/$ref" -OutFile "$tmp\app.zip"
    Expand-Archive "$tmp\app.zip" "$tmp\app"
    $new = (Get-ChildItem "$tmp\app" -Directory | Select-Object -First 1).FullName
    if (-not (Test-Path "$new\chef\fw")) { throw 'incomplete download' }
    $app = "$base\app"; if (Test-Path $app) { Remove-Item -Recurse -Force $app }
    Move-Item $new $app
  }
  Say "code: $app"
  # 3. Node 20+
  $major = 0
  if (-not $env:FREEWORKER_OWN_NODE -and (Get-Command node -ErrorAction SilentlyContinue)) { $major = [int]((node -v).TrimStart('v').Split('.')[0]) }
  if ($major -lt 20) {
    $cpu = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $url = 'https://nodejs.org/dist/latest-v24.x'
    Invoke-WebRequest -UseBasicParsing "$url/SHASUMS256.txt" -OutFile "$tmp\sums"
    $sum, $file = -split (Select-String -Path "$tmp\sums" -Pattern " node-v[0-9.]+-win-$cpu\.zip$").Line
    Say "downloading $file"
    Invoke-WebRequest -UseBasicParsing "$url/$file" -OutFile "$tmp\$file"
    if ((Get-FileHash "$tmp\$file" -Algorithm SHA256).Hash -ne $sum) { throw "wrong checksum for $file" }
    Expand-Archive "$tmp\$file" "$tmp\node"
    if (Test-Path "$base\node") { Remove-Item -Recurse -Force "$base\node" }
    Move-Item (Get-ChildItem "$tmp\node" -Directory | Select-Object -First 1).FullName "$base\node"
  }
  Say "node: $(node -v)"
  # 4. uv, then the proxy free-claude-code with its own Python
  function Get-Uv {
    Say 'installing uv'
    $env:UV_NO_MODIFY_PATH = '1'; $env:UV_INSTALL_DIR = $bin
    Invoke-WebRequest -UseBasicParsing 'https://astral.sh/uv/install.ps1' -OutFile "$tmp\uv.ps1"
    Run powershell @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$tmp\uv.ps1")
    if (-not (Test-Path "$bin\uv.exe")) { throw "uv did not install: $script:out" }
  }
  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { Get-Uv }
  Run uv @('tool', 'dir'); $py = Join-Path ($script:out | Select-Object -Last 1) 'free-claude-code\Scripts\python.exe'
  if ((Get-Command fcc-server -ErrorAction SilentlyContinue) -and (Test-Path $py)) { Say 'proxy: already installed' }
  else {
    Say "installing the proxy free-claude-code $fcc"
    Run uv @('tool', 'install', "free-claude-code==$fcc")
    if ($script:code -ne 0) { Get-Uv; Run "$bin\uv.exe" @('tool', 'install', "free-claude-code==$fcc") }
    if ($script:code -ne 0) { throw "the proxy did not install: $($script:out -join ' ')" }
  }
  # First install only: Kilo's free models answer without any account, so FreeWorker works before any key is added.
  # MODEL: the proxy's own default needs an NVIDIA key.
  if (-not (Test-Path "$HOME\.fcc\.env")) { [IO.File]::WriteAllText("$HOME\.fcc\.env", "HOST=127.0.0.1`nKILO_API_KEY=anonymous`nMODEL=kilo/kilo-auto/free`n") }
  # 5. Commands and shortcut. The active code page is set by the launcher, so accents in the user name work.
  function Launcher($name, $command) {
    [IO.File]::WriteAllText("$bin\$name.cmd", "@echo off`r`nchcp 65001 >nul`r`nsetlocal`r`nset `"PYTHONUTF8=1`"`r`nset `"PATH=$base\node;$bin;%PATH%`"`r`n$command %*`r`n")
  }
  Launcher 'freeworker' "`"$py`" `"$app\chef\freeworker.py`""
  if (-not (Get-Command free-workers -ErrorAction SilentlyContinue)) { Launcher 'free-workers' "node `"$app\src\run.mjs`"" }
  if (-not $env:FREEWORKER_NO_APP) {
    $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Atelier FreeWorker.lnk'))
    $lnk.TargetPath = "$app\atelier\lancer-atelier.cmd"; $lnk.WorkingDirectory = "$app\atelier"; $lnk.WindowStyle = 7; $lnk.Save()
  }
  Say 'checking'
  & "$bin\freeworker.cmd" check
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
}
