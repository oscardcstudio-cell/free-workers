# Installe FreeWorker + l'Atelier sous Windows (PowerShell).
# Lancer : clic droit → « Exécuter avec PowerShell », ou : powershell -ExecutionPolicy Bypass -File installer-windows.ps1
$ErrorActionPreference = 'Stop'
$ici = Split-Path -Parent $MyInvocation.MyCommand.Path
$manque = $false
function Verifier($cmd, $aide) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { Write-Host "  OK  $cmd" }
  else { Write-Host "  MANQUE  $cmd — $aide" -ForegroundColor Yellow; $script:manque = $true }
}
Write-Host 'Vérification :'
Verifier node 'Node.js 20 ou plus : https://nodejs.org'
Verifier claude 'Claude Code : https://docs.claude.com/claude-code'
Verifier fcc-server 'proxy free-claude-code : uv tool install free-claude-code (uv : https://docs.astral.sh/uv)'
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) { Write-Host '  (facultatif) Ollama absent : https://ollama.com' }
if ($manque) { Write-Host "`nInstalle ce qui manque, puis relance ce script."; exit 1 }

Write-Host "`nInstallation de la commande free-workers…"
npm install -g "$ici"

Write-Host 'Raccourci « Atelier FreeWorker » sur le Bureau…'
$sh = New-Object -ComObject WScript.Shell
$lnk = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Atelier FreeWorker.lnk'))
$lnk.TargetPath = Join-Path $ici 'atelier\lancer-atelier.cmd'
$lnk.WorkingDirectory = Join-Path $ici 'atelier'
$lnk.WindowStyle = 7
$lnk.Save()
Write-Host "`nTerminé. Double-clique « Atelier FreeWorker » sur le Bureau."
Write-Host 'Dans l''app : Comptes & jauges → colle tes clés gratuites (NVIDIA, Gemini, Kilo…).'
