@echo off
rem STRUCTURAL DESIGN: prepara la PC para usar y modificar el programa desde su codigo.
rem Revisa lo que ya esta instalado (Python 3.12, librerias, Node.js) y solo instala lo que falta.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0desktop_app\scripts\preparar-entorno.ps1"
echo.
pause
