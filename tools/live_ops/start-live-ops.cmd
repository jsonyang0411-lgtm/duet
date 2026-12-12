@echo off
rem LiveOps v2 standalone live-stream ad watcher (docs/live-ops-v2-design.md section 5).
rem Run from the repository root (for example C:\webot). Reads ~/.claude-relay/config.json (live_ops section)
rem and <workspace>\limits.json. Never writes to the creator agent's watch.lock or platform cli.lock for Qianchuan writes.
setlocal
cd /d "%~dp0..\.."
if not defined LIVE_OPS_PYTHON (
  if exist ".venv\Scripts\python.exe" (set "LIVE_OPS_PYTHON=.venv\Scripts\python.exe") else (set "LIVE_OPS_PYTHON=python")
)
:loop
"%LIVE_OPS_PYTHON%" -X utf8 -m src.live_ops --config "%USERPROFILE%\.claude-relay\config.json"
set "CODE=%ERRORLEVEL%"
if "%CODE%"=="0" exit /b 0
if "%CODE%"=="130" exit /b 0
if "%CODE%"=="2" (echo Config or limits.json error ^(exit 2^): fix it before restarting. & pause & exit /b 2)
echo LiveOps exited with code %CODE%; restarting in 5 seconds (close window to stop)...
timeout /t 5 /nobreak >nul
goto loop
