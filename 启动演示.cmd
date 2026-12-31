@echo off
setlocal
cd /d "%~dp0"
node cli.js setup
if errorlevel 1 goto failed
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList '--experimental-transform-types','cli.js','start' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru; for($i=0;$i -lt 50;$i++){Start-Sleep -Milliseconds 300; try{$r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4173/' -TimeoutSec 2; if($r.StatusCode -eq 200 -and $r.Content.Contains('workspace-app')){exit 0}}catch{} };exit 1"
if errorlevel 1 goto failed
if not "%~1"=="--no-open" start "" "http://127.0.0.1:4173/"
exit /b 0
:failed
echo Startup failed. Run npm start in this folder to see details.
if not "%~1"=="--no-open" pause
exit /b 1
