@echo off
REM JK Fashion House POS - start the server and open the billing screen on THIS PC (the main/server PC).
cd /d "%~dp0"
if not exist data mkdir data
if not exist node_modules (
  echo First run: installing... this needs internet once.
  call npm install || goto :err
)
if not exist dist\client\index.html (
  call npm run build || goto :err
)
REM Start the server in its own minimised window (log goes to data\server.log)
start "JK POS Server" /min cmd /c "node --no-warnings server\index.ts >> data\server.log 2>&1"
timeout /t 3 /nobreak >nul
REM Open Edge as an app window. --kiosk-printing prints receipts straight to the default printer (no dialog).
start "" msedge --app=http://localhost:3080/pos --kiosk-printing --user-data-dir="%LOCALAPPDATA%\JKFashionPOS\browser"
exit /b 0
:err
echo Something went wrong. Check that Node.js 24 or newer is installed (https://nodejs.org).
pause
