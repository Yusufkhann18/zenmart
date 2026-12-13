@echo off
setlocal
cd /d "%~dp0"
title Zenmart dev server
echo.
echo  Zenmart: ishga tushirish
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
echo  Sayt: http://localhost:5173   To'xtatish: Ctrl+C
echo.
call npm run dev
echo.
pause
