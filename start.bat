@echo off
setlocal
cd /d "%~dp0"
set "UNLOAD_NODE_VERSION=24.22.3"
set "UNLOAD_ARCH=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "UNLOAD_ARCH=arm64"
if /i "%PROCESSOR_ARCHITEW6432%"=="ARM64" set "UNLOAD_ARCH=arm64"
set "UNLOAD_RUNTIME=%CD%\.unload-runtime"
set "UNLOAD_NODE=%UNLOAD_RUNTIME%\node-v%UNLOAD_NODE_VERSION%-win-%UNLOAD_ARCH%"
if exist "%UNLOAD_NODE%\npm.cmd" goto use_portable
where npm.cmd >nul 2>&1
if not errorlevel 1 goto run_app
echo Installing the official portable Node.js runtime. Please wait...
if not exist "%UNLOAD_RUNTIME%" mkdir "%UNLOAD_RUNTIME%"
curl.exe -fLSs --retry 2 "https://nodejs.org/dist/v%UNLOAD_NODE_VERSION%/node-v%UNLOAD_NODE_VERSION%-win-%UNLOAD_ARCH%.zip" -o "%UNLOAD_RUNTIME%\node.zip"
if errorlevel 1 goto failed
powershell -NoProfile -Command "Expand-Archive -LiteralPath (Join-Path $env:UNLOAD_RUNTIME 'node.zip') -DestinationPath $env:UNLOAD_RUNTIME -Force"
if errorlevel 1 goto failed
:use_portable
set "PATH=%UNLOAD_NODE%;%PATH%"
:run_app
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:5173/; if ($r.Content -match '<title>Unload') { Start-Process 'http://127.0.0.1:5173/'; exit 0 } } catch {}; exit 1"
if not errorlevel 1 exit /b 0
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci --no-audit --no-fund --cache "%UNLOAD_RUNTIME%\npm-cache"
  if errorlevel 1 goto failed
)
call npm.cmd run dev -- --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo Unload could not start. Check the message above and try again.
pause
exit /b 1

