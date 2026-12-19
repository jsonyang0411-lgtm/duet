@echo off
setlocal
chcp 65001 >nul
title WeBot - Upgrade
cd /d "%~dp0" || exit /b 1
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
"%WEBOT_PYTHON%" -X utf8 -B tools\agent\upgrade.py
if errorlevel 1 (
    echo 升级未完成。请保留上方提示，确认已安装 Python 3.9 或更高版本。
    pause
    exit /b 1
)
timeout /t 10 /nobreak >nul
exit /b 0
