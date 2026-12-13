@echo off
chcp 65001 >nul
cd /d "%~dp0"
where pythonw >nul 2>nul
if not errorlevel 1 goto use_pythonw
where python >nul 2>nul
if not errorlevel 1 goto use_python
echo 没有找到 Python，请先安装 Python 3（安装时勾选 Add to PATH）。
pause
exit /b
:use_pythonw
start "BiliDialog" pythonw "%~dp0server.py" --open
goto check
:use_python
start "BiliDialog" python "%~dp0server.py" --open
:check
set /a tries=0
:waitloop
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 57331); $c.Close(); exit 0 } catch { exit 1 }"
if not errorlevel 1 exit /b
set /a tries+=1
if %tries% geq 12 goto failed
ping -n 2 127.0.0.1 >nul
goto waitloop
:failed
echo.
echo 服务没有启动成功，日志如下：
if exist "%~dp0data\server.log" type "%~dp0data\server.log"
echo.
echo 也可以运行 调试启动.bat 查看详细报错。
pause
exit /b