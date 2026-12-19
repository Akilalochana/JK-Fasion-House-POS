@echo off
REM Stops the GeniusPOS server window started by start-pos.bat
taskkill /FI "WINDOWTITLE eq GeniusPOS Server*" /T /F
