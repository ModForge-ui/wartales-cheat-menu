@echo off
setlocal
set "APP=%~dp0Wartales_ResPak_Cheat_Menu.html"
if not exist "%APP%" (
  echo ERROR: Wartales_ResPak_Cheat_Menu.html was not found.
  echo Extract the complete ZIP before running this launcher.
  pause
  exit /b 1
)
start "" "%APP%"
exit /b 0
