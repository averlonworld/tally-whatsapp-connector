@echo off
title Tally WhatsApp Connector
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Download it from https://nodejs.org (LTS) and run this file again. & pause & exit /b)
if not exist node_modules (echo Installing for the first time, please wait... & call npm install --omit=dev)
if not exist .env copy .env.example .env >nul
start "" http://localhost:3500
node src/server.js
pause
