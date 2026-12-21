@echo off
setlocal
set "AIWS_KIT_ROOT=%~dp0"
if not exist "%~dp0runtime\node.exe" (
 echo Dat file nay cung thu muc 01_CAU_HINH.cmd va 02_BAT_DAU.cmd trong bo da giai nen.
 pause
 exit /b 1
)
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $kit=[Environment]::GetEnvironmentVariable('AIWS_KIT_ROOT'); $folder=Join-Path $kit '.aiws-bootstrap'; New-Item -ItemType Directory -Path $folder -Force | Out-Null; $download=Join-Path $folder 'bootstrap-download.mjs'; Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/bao040906/ai-workflow-studio/4cc1b4e897845c8cf09dc495621d3382c085178c/updates/bootstrap.mjs' -OutFile $download; if((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne 'bab1538ad77feba31d06f6c57c1392cfa5915f71d8e180f1811af38d2afac5d9'){throw 'Downloaded bootstrap hash mismatch'}; Copy-Item -LiteralPath $download -Destination (Join-Path $folder 'bootstrap.mjs') -Force"
if errorlevel 1 (
 echo Khong tai/xac minh duoc bo cap nhat. Chua chay ma tai ve.
 pause
 exit /b 1
)
"%~dp0runtime\node.exe" "%~dp0.aiws-bootstrap\bootstrap.mjs"
if errorlevel 1 (
 echo Xem thong bao o tren. Khong go extension hay xoa du lieu.
)
pause
