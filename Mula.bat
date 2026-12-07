@echo off
rem AI Staff Assistant: klik dua kali untuk hidupkan sistem dan buka pelayar.
rem Kali pertama, fail ini juga menambah ikon "AI Staff Assistant" di Desktop.
setlocal
set "SKRIP=%~f0"
set "FOLDER=%~dp0"
cd /d "%FOLDER%"
if "%~1"=="pelayan" goto pelayan

title AI Staff Assistant
where node >nul 2>nul
if errorlevel 1 goto tiada_node
if not exist ".env" goto tiada_env

call :pintasan

rem Jika sistem sudah berjalan, terus buka pelayar.
call :sudah_jalan
if not errorlevel 1 goto buka

if not exist ".npmrc" echo ignore-scripts=true> ".npmrc"
if exist "node_modules\" goto sudah_pasang
echo Memasang pakej, sekali sahaja. Tunggu sebentar...
call npm install --no-audit --no-fund
if errorlevel 1 goto gagal
:sudah_pasang

if exist ".next\BUILD_ID" goto sudah_bina
echo Menyediakan sistem, sekali sahaja. Ambil masa 1 hingga 3 minit...
call npm run build
if errorlevel 1 goto gagal
:sudah_bina

start "AI Staff Assistant" /min cmd /c ""%SKRIP%" pelayan"
echo Menghidupkan sistem...
powershell -NoProfile -Command "for($i=0;$i -lt 90;$i++){try{Invoke-WebRequest 'http://localhost:3000/login' -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0}catch{Start-Sleep -Seconds 1}}; exit 1"
if errorlevel 1 goto lambat

:buka
start "" "http://localhost:3000"
exit /b 0

:pelayan
title AI Staff Assistant - JANGAN TUTUP tetingkap ini
echo AI Staff Assistant sedang berjalan: http://localhost:3000
echo.
echo Biarkan tetingkap ini terbuka. Menutupnya akan menghentikan sistem.
echo.
call npm start
echo.
echo Sistem telah berhenti.
pause
exit /b 0

:sudah_jalan
powershell -NoProfile -Command "try{Invoke-WebRequest 'http://localhost:3000/login' -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0}catch{exit 1}"
exit /b %errorlevel%

:pintasan
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $p=Join-Path $d 'AI Staff Assistant.lnk'; if(Test-Path $p){exit 0}; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($p); $s.TargetPath=$env:SKRIP; $s.WorkingDirectory=$env:FOLDER; $i=Join-Path $env:FOLDER 'scripts\windows\ikon.ico'; if(Test-Path $i){$s.IconLocation=$i}; $s.Description='AI Staff Assistant'; $s.Save(); Write-Host 'Ikon AI Staff Assistant ditambah di Desktop.'"
exit /b 0

:tiada_node
echo Node.js belum dipasang.
echo Pasang versi LTS dari https://nodejs.org kemudian klik semula fail ini.
pause
exit /b 1

:tiada_env
echo Fail .env tiada dalam folder %FOLDER%
echo Lihat README, bahagian "Pasang & jalankan".
pause
exit /b 1

:gagal
echo.
echo Ada ralat di atas. Ambil gambar skrin tetingkap ini.
pause
exit /b 1

:lambat
echo Sistem lambat bermula atau ada ralat.
echo Buka tetingkap "AI Staff Assistant" di taskbar untuk lihat mesejnya.
pause
exit /b 1
