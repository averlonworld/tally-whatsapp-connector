@echo off
title Tally WhatsApp Connector - reset dashboard password
cd /d "%~dp0"
node scripts/reset-password.js %*
pause
