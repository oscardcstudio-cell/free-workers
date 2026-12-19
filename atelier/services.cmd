@echo off
REM Demarre sans rien ouvrir a l'ecran le proxy fcc (8082) et le serveur de l'Atelier (8090), s'ils ne tournent pas deja.
setlocal
set "FCC_OPEN_BROWSER=false"
set "ICI=%~dp0"
if not exist "%USERPROFILE%\.atelier-freeworker" mkdir "%USERPROFILE%\.atelier-freeworker"
powershell -NoProfile -Command "if (-not (Test-NetConnection 127.0.0.1 -Port 8082 -InformationLevel Quiet -WarningAction SilentlyContinue)) { exit 1 }" >nul 2>&1
if errorlevel 1 (
  where fcc-server >nul 2>&1 && start "fcc" /MIN cmd /c "fcc-server >> \"%USERPROFILE%\.fcc\server.log\" 2>&1"
)
powershell -NoProfile -Command "if (-not (Test-NetConnection 127.0.0.1 -Port 8090 -InformationLevel Quiet -WarningAction SilentlyContinue)) { Start-Process node -ArgumentList '\"%ICI%server.mjs\"' -WindowStyle Hidden -RedirectStandardOutput \"$env:USERPROFILE\.atelier-freeworker\serveur.log\" }"
exit /b 0
