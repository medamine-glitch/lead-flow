@echo off
cd /d "%~dp0.."
powershell -NoProfile -NoExit -ExecutionPolicy Bypass -File "%~dp0RESET-LOCAL-DATA.ps1"
