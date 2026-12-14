@echo off
cd /d "%~dp0.."
echo Pushing to GitHub (origin main)...
git push origin main
if errorlevel 1 (
  echo.
  echo   FAILED - see the message above.
) else (
  echo.
  echo   Done.
)
pause
