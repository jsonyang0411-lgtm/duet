@echo off
rem The agent's talk door on Windows (src/agent, README.md there): a window the owner types into.
rem It looks things up by itself and lists what it wants to do on a numbered card; nothing outside this computer
rem changes until the owner types the approval line the card names (for example: 执行 5012).
rem Needs %USERPROFILE%\.claude-relay\config.json (the worker's).  Python: python.exe on PATH, or set WEBOT_PYTHON.
rem Close it with /exit, or just close the window: nothing runs in the background.
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title ACE7CN assistant (talk)
chcp 65001 >nul
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
"%WEBOT_PYTHON%" -X utf8 -m src.agent %*
echo.
echo the assistant stopped. Close this window, or run this file again.
pause
