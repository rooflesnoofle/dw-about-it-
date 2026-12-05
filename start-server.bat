@echo off
cd /d "%~dp0"
echo Stopping anything already using port 8080...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8080" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%P >nul 2>&1
)
echo.
echo bbcflix: http://localhost:8080
echo Admin:   http://localhost:8080/admin.html
echo Press Ctrl+C to stop.
py serve.py
if errorlevel 1 python serve.py
pause
