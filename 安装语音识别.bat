@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在安装语音识别运行库（sherpa-onnx）……
python -m pip install --upgrade sherpa-onnx
if errorlevel 1 goto fail
echo.
echo 正在下载模型（约 540MB，只需一次）……
python "%~dp0install_asr_models.py"
if errorlevel 1 goto fail
echo.
echo 安装完成，重新打开 台词上屏 即可使用语音按钮。
pause
exit /b
:fail
echo.
echo 安装没有完成，请把上面的报错发给我。
pause
exit /b
