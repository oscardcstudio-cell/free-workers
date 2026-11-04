@echo off
REM Lance par la tache planifiee FccServer (scripts\register-fcc-server.ps1).
REM fcc a ete installe (uv tool) depuis l app Claude desktop, paquet MSIX : AppData\Roaming y est
REM virtualise vers Packages\Claude_*\LocalCache\Roaming. Hors de l app (tache planifiee), le venv
REM et son python de base sont introuvables a leur chemin officiel (2026-10-29). On lance donc le
REM python de base reel avec le site-packages du venv.
setlocal
set "LOG=%USERPROFILE%\.fcc\server.log"
set "R=%APPDATA%"
for /d %%P in ("%LOCALAPPDATA%\Packages\Claude_*") do if exist "%%P\LocalCache\Roaming\uv\tools\free-claude-code" set "R=%%P\LocalCache\Roaming"
for /d %%B in ("%R%\uv\python\cpython-*") do set "PYHOME=%%B"
set "PYTHONPATH=%R%\uv\tools\free-claude-code\Lib\site-packages"
cd /d "%USERPROFILE%"
echo ==== %DATE% %TIME% demarrage, python %PYHOME% >> "%LOG%"
"%PYHOME%\python.exe" -c "from free_claude_code.cli.entrypoints import serve; serve()" >> "%LOG%" 2>&1
