@echo off
REM Tick de l'orchestrateur autonome : zéro token si une campagne tourne, un appel opus sinon.
REM Enregistrer : schtasks /Create /TN FreeWorkersOrchestrate /TR "%~f0 C:\chemin\du\depot" /SC MINUTE /MO 10 /F
REM Désactiver  : schtasks /Change /TN FreeWorkersOrchestrate /DISABLE
setlocal
set "CIBLE=%~1"
if "%CIBLE%"=="" set "CIBLE=%CD%"
cd /d "%CIBLE%"
node "%~dp0..\src\orchestrate.mjs" "%CIBLE%" >> "%CIBLE%\.orchestrateur\tick.log" 2>&1
endlocal
