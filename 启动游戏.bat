@echo off
setlocal
cd /d "%~dp0"
title GanDengYan - Game Server (http://localhost:3000)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node.js 20+ from https://nodejs.org first.
  pause
  exit /b 1
)

if not exist "client\dist\index.html" (
  echo [INFO] client\dist missing, building frontend...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed. See messages above.
    pause
    exit /b 1
  )
)

echo [INFO] Starting game server...
echo [INFO] Local:   http://localhost:3000
echo [INFO] LAN:     http://YOUR-LAN-IP:3000  (phone / other PCs)
echo [INFO] Keep this window open while playing. Close it to stop the game.
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 4; Start-Process 'http://localhost:3000'"

call npm start

echo.
echo [INFO] Server exited. Press any key to close this window.
pause >nul
