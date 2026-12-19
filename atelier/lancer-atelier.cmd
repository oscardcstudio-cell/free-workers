@echo off
REM Lance l'Atelier FreeWorker sous Windows : les services, puis une seule fenetre (Edge en mode application, sinon le navigateur).
call "%~dp0services.cmd"
timeout /t 2 /nobreak >nul
reg query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" >nul 2>&1 && (start "" msedge --app=http://127.0.0.1:8090) || (start "" "http://127.0.0.1:8090")
