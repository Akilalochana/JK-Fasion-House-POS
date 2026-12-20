@echo off
REM For OTHER billing PCs on the shop network. Put the main PC's address below (shown when the server starts).
set SERVER=http://192.168.1.10:3080
start "" msedge --app=%SERVER%/pos --kiosk-printing --user-data-dir="%LOCALAPPDATA%\JKFashionPOS\browser"
