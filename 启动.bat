@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动本地服务：http://127.0.0.1:8765
echo 按 Ctrl+C 结束
start "" "http://127.0.0.1:8765/index.html"
python -m http.server 8765 --bind 127.0.0.1
