@echo off
title Tally WhatsApp Connector - test with your Tally (safe mode)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org ^(LTS^) and run this file again. & pause & exit /b)
if not exist node_modules (echo Installing for the first time, please wait... & call npm install --omit=dev)
if not exist .env copy .env.example .env >nul
echo.
echo === Step 1: Self-test (read-only, nothing is changed in Tally) ===
echo Make sure TallyPrime is open with your company loaded.
echo.
call npm run selftest
echo.
echo Report and sample PDFs are in the data\selftest folder.
echo.
echo === Step 2: Safe mode ===
echo The connector now starts with your REAL Tally data but WhatsApp is SIMULATED:
echo nothing is sent to your customers. Use Alt+W etc. inside Tally and check the results.
echo Close this window to stop.
echo.
pause
call npm run safe-test
pause
