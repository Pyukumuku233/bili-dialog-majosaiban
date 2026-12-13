@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 台词上屏 · 调试模式
echo 关闭这个窗口即停止服务。
echo.
python "%~dp0server.py" --open
echo.
echo 服务已退出，按任意键关闭。
pause >nul