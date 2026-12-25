@echo off
setlocal
cd /d "%~dp0"
call start-windows.cmd status --no-open
set "result=%errorlevel%"
if /i not "%~1"=="--no-pause" pause
exit /b %result%
