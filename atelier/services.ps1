# Called by services.cmd: starts the proxy fcc (8082) and the Atelier server (8090), hidden, if they are not running. Plain ASCII.
$ici = Split-Path -Parent $MyInvocation.MyCommand.Path
$d = "$HOME\.atelier-freeworker"; $f = "$HOME\.fcc"
New-Item -ItemType Directory -Force $d, $f | Out-Null
$env:PATH = "$HOME\.freeworker\node;$HOME\.local\bin;$env:PATH"; $env:PYTHONUTF8 = '1'
function Listening($port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); $true } catch { $false } finally { $c.Close() }
}
if (-not (Listening 8082) -and (Get-Command fcc-server -ErrorAction SilentlyContinue)) {
  if (-not (Select-String -Path "$f\.env" -Pattern '^HOST=' -Quiet -ErrorAction SilentlyContinue)) { $env:HOST = '127.0.0.1' }   # never exposed to the network
  $env:FCC_OPEN_BROWSER = 'false'
  Start-Process fcc-server -WindowStyle Hidden -RedirectStandardOutput "$f\server.log" -RedirectStandardError "$f\server.err.log"
}
if (-not (Listening 8090)) {
  $p = Start-Process node -ArgumentList "`"$ici\server.mjs`"" -WindowStyle Hidden -PassThru -RedirectStandardOutput "$d\serveur.log" -RedirectStandardError "$d\serveur.err.log"
  Set-Content "$d\serveur.pid" $p.Id
}
