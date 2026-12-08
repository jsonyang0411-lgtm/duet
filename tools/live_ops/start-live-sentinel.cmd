@echo off
rem Live-stream ad sentinel on Windows (tools\live_ops\sentinel.py): pre-live check, report picture every 15 min,
rem stop-loss approval cards. No model. docs/live-ops-design.md 2.4. Run it on the same computer as the bot.
rem Needs %USERPROFILE%\.claude-relay\config.json (relay_url, token, "live_ops": {"workspace": "C:/live-ops-workspace", ...}),
rem limits.json in that workspace, Pillow (pip install Pillow), and the Qianchuan Chrome on port 9224 (never PRM's 9222).
rem Python: python.exe on PATH, or set WEBOT_PYTHON to the full path of python.exe (3.9 or newer).
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title Live ops sentinel
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
:loop
"%WEBOT_PYTHON%" -X utf8 tools\live_ops\sentinel.py
set "code=%errorlevel%"
if "%code%"=="0" goto stopped
if "%code%"=="130" goto stopped
echo sentinel exited with code %code%; restarting in 30 s (Ctrl+C to stop)
timeout /t 30 /nobreak >nul
goto loop
:stopped
echo sentinel stopped. Close this window, or run this file again to restart.
pause
