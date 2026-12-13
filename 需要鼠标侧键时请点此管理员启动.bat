@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo  以管理员身份启动「后台服务」（会弹一次 UAC 确认）。
echo  只有服务需要管理员权限来接收鼠标侧键；控制窗口仍然是普通权限。
echo.

python "%~dp0stop.py" >nul 2>nul

set "PYW="
for /f "delims=" %%i in ('where pythonw 2^>nul') do if not defined PYW set "PYW=%%i"
if not defined PYW set "PYW=pythonw"
echo  使用 Python: %PYW%
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath $env:PYW -ArgumentList '%~dp0server.py','--no-open' -WorkingDirectory '%~dp0' -Verb RunAs"
if errorlevel 1 (
  echo.
  echo  管理员启动失败，请把上面的报错发给我。
  pause
  exit /b
)

set /a tries=0
:waitloop
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 57331); $c.Close(); exit 0 } catch { exit 1 }"
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% geq 12 goto failed
ping -n 2 127.0.0.1 >nul
goto waitloop

:failed
echo.
echo  服务没有起来。可能 UAC 被拒绝了，或端口被占用。
if exist "%~dp0data\server.log" (
  echo.
  echo  ---- data\server.log 最后几行 ----
  powershell -NoProfile -Command "Get-Content '%~dp0data\server.log' -Tail 10"
)
pause
exit /b

:ready

echo  服务已以管理员权限运行，正在打开控制窗口……
start "" pythonw "%~dp0server.py" --open
ping -n 4 127.0.0.1 >nul
exit /b
