@echo off
title GasNose Dashboard - by Muhammad Faris Arrasyid
cd /d "%~dp0dashboard"

set "PY=C:\Users\M.FARIS\AppData\Local\Python\pythoncore-3.14-64\python.exe"
if not exist "%PY%" set "PY=python"

echo ================================================
echo   GasNose Dashboard - by Muhammad Faris Arrasyid
echo ================================================
echo.
echo Membuka browser di http://127.0.0.1:8765 ...
echo Untuk berhenti: tutup jendela ini atau tekan Ctrl + C
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8765"

"%PY%" server.py

echo.
echo Server berhenti. Jika ada error di atas, kemungkinan dashboard sudah berjalan di jendela lain.
pause
