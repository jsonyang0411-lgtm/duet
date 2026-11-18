@echo off
rem Who answered an invite card (invite.py follow), every 30 minutes, on Windows (the twin of start-follow.command).
rem Windows shows no macOS notification: a change is a [follow] line in this window, a line in follow-alerts.jsonl in the
rem ledger folder, and a banner below (invite.py follow exits 3 then).
rem The config: CREATOR_INVITE_CONFIG, else %USERPROFILE%\.claude-relay\platform\creator-invites\config.json.
rem Python: python.exe on PATH, or set WEBOT_PYTHON to the full path of python.exe.  Ctrl+C or closing the window stops it.
setlocal
cd /d "%~dp0..\.." || (echo repository folder not found & pause & exit /b 1)
title invite card answers (follow)
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
if not defined CREATOR_INVITE_CONFIG set "CREATOR_INVITE_CONFIG=%USERPROFILE%\.claude-relay\platform\creator-invites\config.json"
:loop
echo ---- %date% %time% follow
"%WEBOT_PYTHON%" -X utf8 tools\creator_invite\invite.py follow --config "%CREATOR_INVITE_CONFIG%"
if "%errorlevel%"=="3" (
  echo.
  echo ********  an invite card changed: read the [follow] lines above, then look in Buyin  ********
  echo.
)
timeout /t 1800 /nobreak >nul
goto loop
