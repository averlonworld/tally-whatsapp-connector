@echo off
title Tally WhatsApp Connector (keep this window open while using Tally)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org ^(LTS^) and run this file again. & pause & exit /b)
if not exist node_modules (echo Installing for the first time, please wait... & call npm install --omit=dev)
if not exist .env (
  copy .env.example .env >nul
  echo First run: opening the dashboard once for setup ^(business details, subscription^).
  start "" http://localhost:3500
)
echo.
echo Connector is running. Use WhatsApp from inside Tally: Alt+W, or Gateway of Tally ^> W: WhatsApp.
echo.
node src/server.js
pause
