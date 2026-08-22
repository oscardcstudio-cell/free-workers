@echo off
REM Re-sélection mensuelle des modèles gratuits.
REM
REM Raison d'être : le catalogue gratuit bouge dans le temps — modèles
REM retirés, capacité saturée, nouveaux venus. Une config figée est donc
REM fausse au bout de quelques semaines, et personne ne s'en aperçoit avant
REM qu'une campagne tourne à vide.
REM
REM Enregistrement de la tâche (une fois) :
REM   schtasks /Create /TN ClaudeFreeWorkersModels /SC MONTHLY /D 1 /ST 09:00 ^
REM     /TR "C:\dev\claude\oscardcstudio\free-workers\scripts\refresh-models.cmd"

set LOG=%~dp0..\.free-workers-refresh.log
echo. >> "%LOG%"
echo ===== %DATE% %TIME% ===== >> "%LOG%"

node "%~dp0..\src\models.mjs" --ecrire >> "%LOG%" 2>&1

REM Le proxy lit sa config au démarrage : sans redémarrage, la nouvelle échelle
REM ne prend pas effet.
taskkill /F /IM fcc-server.exe >> "%LOG%" 2>&1
timeout /t 3 /nobreak > nul
start "" /B "%USERPROFILE%\.local\bin\fcc-server.exe"
echo relance fcc-server demandee >> "%LOG%"
