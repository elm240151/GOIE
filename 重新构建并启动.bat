@echo off
setlocal
cd /d "%~dp0"
title GanDengYan - Rebuild and Start

echo [INFO] Rebuilding frontend (client/dist) + server typecheck...
call npm run build
if errorlevel 1 (
  echo [ERROR] Build failed. Fix the errors above, then run this again.
  pause
  exit /b 1
)

echo [INFO] Build OK. Starting server...
echo [INFO] Local:   http://localhost:3000
echo [INFO] Keep this window open while playing. Close it to stop the game.
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 4; Start-Process 'http://localhost:3000'"

call npm start

echo.
echo [INFO] Server exited. Press any key to close this window.
pause >nul
