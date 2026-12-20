@echo off
REM Stops the POS server window started by start-pos.bat
taskkill /FI "WINDOWTITLE eq JK POS Server*" /T /F
