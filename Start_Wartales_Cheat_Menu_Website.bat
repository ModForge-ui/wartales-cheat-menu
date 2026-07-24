@echo off
setlocal
set "SITE=%~dp0index.html"
if not exist "%SITE%" (
  echo ERROR: index.html was not found.
  echo Extract the complete website ZIP before running this launcher.
  pause
  exit /b 1
)
start "" "%SITE%"
exit /b 0
