@echo off
REM Demarre sans rien ouvrir a l'ecran le proxy fcc (8082) et le serveur de l'Atelier (8090), s'ils ne tournent pas deja.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0services.ps1"
exit /b 0
