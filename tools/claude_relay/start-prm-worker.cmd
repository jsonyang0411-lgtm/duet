@echo off
rem Claude relay worker for the creators' drafts only (PRM_COPILOT) on Windows (the twin of start-prm-worker.command).
rem Needs %USERPROFILE%\.claude-relay\config.json with prm_workspace; Git for Windows (Claude Code runs its hooks with Git Bash).
rem Python: python.exe on PATH, or set WEBOT_PYTHON to the full path of python.exe (3.9 or newer).
rem Start at logon: a shortcut to this file in the Startup folder (Win+R, shell:startup); docs/windows-worker.md has more.
rem Ctrl+C stops it once the job in hand is done (then answer Y to "Terminate batch job"); a crash restarts it in 30 s.
rem Restart with new code (the job in hand finishes first, the same window goes on):
rem   type nul > "%USERPROFILE%\.claude-relay\restart-prm"       (Git Bash: touch ~/.claude-relay/restart-prm)
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title Claude relay worker (creator drafts)
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
:loop
"%WEBOT_PYTHON%" -X utf8 tools\claude_relay\worker.py --stay-awake --kinds prm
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
