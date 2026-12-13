@echo off
setlocal
cd /d "%~dp0"
title Zenmart restore drill
echo.
echo  Zenmart: zaxira nusxadan tiklash mashqi
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js topilmadi. Uni nodejs.org saytidan o'rnating.
  pause
  exit /b 1
)
node scripts\local-mongo.mjs start
if errorlevel 1 (
  echo.
  echo  MongoDB ishga tushmadi. Yuqoridagi xabarni Claude'ga yuboring.
  pause
  exit /b 1
)
echo.
call npm run drill
set RESULT=%ERRORLEVEL%
echo.
if "%RESULT%"=="0" (
  echo  TAYYOR: mashq muvaffaqiyatli o'tdi. Hisobot: backups papkasidagi drill-....txt
) else (
  echo  MASHQ MUVAFFAQIYATSIZ. Hisobot: backups papkasidagi drill-....txt - uni Claude'ga ko'rsating.
)
echo.
pause
exit /b %RESULT%
