@echo off
title Cands Optimizer
cd /d "%~dp0"

echo ========================================================
echo               CANDS OPTIMIZER PRO
echo      Suite Autonoma de Optimizacion y Rendimiento
echo ========================================================
echo.

:: Comprobar permisos de Administrador
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo [INFO] Solicitando permisos de Administrador para aplicar optimizaciones de Windows...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process cmd.exe -ArgumentList '/c \"\"%~f0\"\"' -Verb RunAs"
    exit /b
)

where node >nul 2>nul
if %ERRORLEVEL% equ 0 (
    node src/server.js
    pause
    exit /b
)

where bun >nul 2>nul
if %ERRORLEVEL% equ 0 (
    bun src/server.js
    pause
    exit /b
)

echo [ERROR] No se encontro Node.js ni Bun en tu sistema.
echo Por favor instala Node.js desde https://nodejs.org
pause
