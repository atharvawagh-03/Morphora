@echo off
setlocal
title Morphora Three.js Launcher

for %%I in ("%~dp0..") do set "MORPHORA_ROOT=%%~fI"
cd /d "%MORPHORA_ROOT%"

if exist ".venv\Scripts\python.exe" (
    set "PYTHON_EXE=%MORPHORA_ROOT%\.venv\Scripts\python.exe"
) else if exist "python\venv\Scripts\python.exe" (
    set "PYTHON_EXE=%MORPHORA_ROOT%\python\venv\Scripts\python.exe"
) else (
    where python.exe >nul 2>nul
    if errorlevel 1 (
        echo [ERROR] Python was not found. Install Python or create the project virtual environment.
        pause
        exit /b 1
    )
    set "PYTHON_EXE=python.exe"
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js and npm are required to build the Three.js renderer.
    echo Install Node.js, then run this launcher again.
    pause
    exit /b 1
)

echo Starting the Morphora Three.js website...
start "Morphora Three.js Website" "%PYTHON_EXE%" tools\serve_website.py

echo Starting the Python gesture tracker...
start "Morphora Gesture Tracker" /D "%MORPHORA_ROOT%\python" "%PYTHON_EXE%" main.py

echo.
echo Website: http://localhost:8080
echo Gesture states connect automatically when the tracker is running.
echo Close the website and tracker windows to stop Morphora.
endlocal
