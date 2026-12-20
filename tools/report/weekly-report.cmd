@echo off
rem The weekly results report (tools\report\weekly.py run): Task Scheduler starts this every Monday 09:30
rem (docs/windows-worker.md, part 2 item 8). It tells the admin's WeChat one short message and writes the long form
rem into the reports folder; what it printed goes to %USERPROFILE%\.claude-relay\logs\weekly-report.log (counts only).
rem The config: WEEKLY_REPORT_CONFIG, else %USERPROFILE%\.claude-relay\weekly-report.json.
rem Python: python.exe on PATH, or set WEBOT_PYTHON to the full path of python.exe (3.9 or newer).
setlocal
cd /d "%~dp0..\.." || exit /b 1
if not defined WEBOT_PYTHON set "WEBOT_PYTHON=python"
if not defined WEEKLY_REPORT_CONFIG set "WEEKLY_REPORT_CONFIG=%USERPROFILE%\.claude-relay\weekly-report.json"
if not exist "%USERPROFILE%\.claude-relay\logs" mkdir "%USERPROFILE%\.claude-relay\logs"
echo ---- %date% %time% weekly report >> "%USERPROFILE%\.claude-relay\logs\weekly-report.log"
"%WEBOT_PYTHON%" -X utf8 tools\report\weekly.py run --config "%WEEKLY_REPORT_CONFIG%" %* >> "%USERPROFILE%\.claude-relay\logs\weekly-report.log" 2>&1
exit /b %errorlevel%
