@echo off
rem Claude relay worker for the live-stream ad jobs on Windows (live_ai: the AI adviser, Claude behind qc_hook.py; reads and prepares only).
rem docs/live-ops-design.md. Needs %USERPROFILE%\.claude-relay\config.json with "live_ops": {"workspace": "C:/live-ops-workspace", ...}
rem and limits.json in that workspace; the Qianchuan Chrome on port 9224 (never PRM's 9222).
rem Python: python.exe on PATH, or set WEBOT_PYTHON to the full path of python.exe (3.9 or newer).
rem Restart with new code:  type nul > "%USERPROFILE%\.claude-relay\restart-live_ai"
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title Claude relay worker (live ops, ai)
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
:loop
"%WEBOT_PYTHON%" -X utf8 tools\claude_relay\worker.py --stay-awake --kinds live_ai
set "code=%errorlevel%"
if "%code%"=="75" (echo restarting the worker & goto loop)
if "%code%"=="0" goto stopped
if "%code%"=="130" goto stopped
echo worker exited with code %code%; restarting in 30 s (Ctrl+C to stop)
timeout /t 30 /nobreak >nul
goto loop
:stopped
echo worker stopped. Close this window, or run this file again to restart.
pause
