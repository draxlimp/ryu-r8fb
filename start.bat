@echo off
setlocal
cd /d "%~dp0"
title RYU TOOLS
color 07
cls

echo.
echo   ==============================================
echo                 R Y U   T O O L S
echo   ==============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado.
  echo Instale o Node.js e execute novamente.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [1/3] Instalando dependencias...
  call npm install
  if errorlevel 1 goto :erro
) else (
  echo [1/3] Dependencias encontradas.
)

echo [2/3] Abrindo navegador...
start "" "http://127.0.0.1:8787/?v=5"

echo [3/3] Iniciando RYU TOOLS...
echo.
call npm start
exit /b 0

:erro
echo.
echo [ERRO] Nao foi possivel iniciar o projeto.
pause
exit /b 1
