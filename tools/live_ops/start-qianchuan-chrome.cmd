@echo off
rem Qianchuan Chrome for the live-stream ad jobs (tools\live_ops): its own debugging port 9224 and its own profile.
rem Never PRM's Chrome on port 9222, never the everyday Chrome. docs/live-ops-design.md 1.2.
rem The three --disable-* switches keep a background tab awake (an idle tab freezes: TAB_UNRESPONSIVE).
rem First run: log in to Qianchuan in the window that opens and stay on the ad account page (its URL has aavid=).
rem Chrome elsewhere: set QC_CHROME to the full path of chrome.exe. Another profile folder: set QC_CHROME_PROFILE.
setlocal
if not defined QC_CHROME_PROFILE set "QC_CHROME_PROFILE=C:\qc-chrome"
if not defined QC_CHROME if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "QC_CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined QC_CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "QC_CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined QC_CHROME if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "QC_CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined QC_CHROME (echo chrome.exe not found; set QC_CHROME to its full path & pause & exit /b 1)
netstat -ano | findstr /r /c:":9224 .*LISTENING" >nul && (echo port 9224 is already in use: the Qianchuan Chrome is probably running & pause & exit /b 0)
start "" "%QC_CHROME%" --remote-debugging-port=9224 --user-data-dir="%QC_CHROME_PROFILE%" --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding https://qianchuan.jinritemai.com/
echo Qianchuan Chrome started on port 9224 (profile %QC_CHROME_PROFILE%). Keep its window open; minimizing is fine.
