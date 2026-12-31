@echo off
setlocal
cd /d "%~dp0"
node cli.js stop
if errorlevel 1 pause
