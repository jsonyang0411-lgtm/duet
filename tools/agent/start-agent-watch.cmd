@echo off
rem The agent's WeChat door on Windows (src/agent/watch.py): it hears from the bot that a chat has something new,
rem looks, and sends its cards to the owner's own WeChat chat; the owner's WeChat line (for example: 执行 5012) approves.
rem Needs the bot running with AGENT_SEND=on and AGENT_MODE=on, and %USERPROFILE%\.claude-relay\config.json (the worker's).
rem Python: python.exe on PATH, or set WEBOT_PYTHON.  Start at logon: a shortcut to this file in the Startup folder.
rem Ctrl+C stops it once what it is doing is done; a crash restarts it in 30 s.  Only one of these windows at a time.
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title ACE7CN assistant (WeChat)
chcp 65001 >nul
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
:loop
"%WEBOT_PYTHON%" -X utf8 -m src.agent.watch
set "code=%errorlevel%"
rem During a one-click handoff the upgrader checks stability and handles rollback.
if defined WEBOT_UPGRADE_GUARD if exist "%WEBOT_UPGRADE_GUARD%" exit /b %code%
if "%code%"=="0" exit /b 0
if "%code%"=="130" goto stopped
if "%code%"=="1" (echo it could not start: see the line above. Fix it, then run this file again. & goto stopped)
echo the assistant exited with code %code%; restarting in 30 s (Ctrl+C to stop)
timeout /t 30 /nobreak >nul
goto loop
:stopped
echo the assistant stopped. Close this window, or run this file again to restart.
pause
