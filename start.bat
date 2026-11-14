@echo off
title Nova Optimizer
cd /d "%~dp0"

echo ========================================================
echo               NOVA OPTIMIZER PRO
echo      Suite Autonoma de Optimizacion y Rendimiento
echo ========================================================
echo.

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
