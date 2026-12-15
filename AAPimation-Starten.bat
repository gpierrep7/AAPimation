@echo off
title AAPimation - Mini-Blender Server
cd /d "%~dp0"
echo Starte AAPimation Server auf http://localhost:4173/ ...
echo Schliessen Sie dieses Fenster, um AAPimation zu beenden.
echo.
start "" cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:4173/"
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Port 4173
pause
