@echo off
REM Lance l'Atelier FreeWorker sous Windows : proxy fcc et Ollama s'ils ne tournent pas, puis la fenetre.
setlocal
set "ICI=%~dp0"
if not exist "%USERPROFILE%\.atelier-freeworker" mkdir "%USERPROFILE%\.atelier-freeworker"
powershell -NoProfile -Command "if (-not (Test-NetConnection 127.0.0.1 -Port 8082 -InformationLevel Quiet -WarningAction SilentlyContinue)) { exit 1 }" >nul 2>&1
if errorlevel 1 (
  where fcc-server >nul 2>&1 && start "fcc" /MIN cmd /c "fcc-server >> \"%USERPROFILE%\.fcc\server.log\" 2>&1"
)
where ollama >nul 2>&1 && powershell -NoProfile -Command "if (-not (Test-NetConnection 127.0.0.1 -Port 11434 -InformationLevel Quiet -WarningAction SilentlyContinue)) { Start-Process ollama -ArgumentList serve -WindowStyle Hidden }"
powershell -NoProfile -Command "if (-not (Test-NetConnection 127.0.0.1 -Port 8090 -InformationLevel Quiet -WarningAction SilentlyContinue)) { Start-Process node -ArgumentList '\"%ICI%server.mjs\"' -WindowStyle Hidden -RedirectStandardOutput \"$env:USERPROFILE\.atelier-freeworker\serveur.log\" }"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8090"
