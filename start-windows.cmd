@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "action=start"
set "mode="
if /i "%~1"=="restart" set "action=restart"
if /i "%~1"=="stop" set "action=stop"
if /i "%~1"=="status" set "action=status"
if /i "%~1"=="--no-open" set "mode=--no-open"
if /i "%~2"=="--no-open" set "mode=--no-open"
chcp 65001 >nul
where node >nul 2>nul || goto neednode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" || goto neednode
if "%action%"=="stop" goto run
if "%action%"=="status" goto run
if not exist "node_modules\sharp\package.json" (
  echo Installing locked dependencies...
  call npm.cmd ci --no-audit --no-fund || goto finish
)
if not exist "dist\index.html" (
  call npm.cmd run build || goto finish
)
:run
node server/windows.mjs %action% %mode%
set "result=%errorlevel%"
if "%result%"=="0" exit /b 0
if defined mode exit /b %result%
goto finish
:neednode
echo Please install Node.js 22.13 or later.
:finish
if not defined mode pause
exit /b 1
