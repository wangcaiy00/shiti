@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--no-open" (
  call start-windows.cmd restart --no-open
) else (
  call start-windows.cmd restart
)
exit /b %errorlevel%
