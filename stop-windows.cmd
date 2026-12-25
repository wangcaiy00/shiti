@echo off
setlocal
cd /d "%~dp0"
call start-windows.cmd stop --no-open
set "result=%errorlevel%"
if /i not "%~1"=="--no-pause" pause
exit /b %result%
