@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node >nul 2>&1
if errorlevel 1 goto neednode
node -e "const db=require('node:sqlite').DatabaseSync.prototype;process.exit(typeof db.setAuthorizer==='function'&&typeof db.enableDefensive==='function'?0:1)" >nul 2>&1
if errorlevel 1 goto neednode
if not defined PORT set "PORT=3000"
echo 云枢运控 - 本地空地运维实训
echo 请保持此窗口开启，服务启动后在浏览器打开 http://127.0.0.1:%PORT%/
echo 按 Ctrl+C 停止服务。再次启动可继续本轮演练。
node server.mjs
if errorlevel 1 (
 echo 请检查端口是否已占用，以及项目目录是否可写。
 pause
 exit /b 1
)
exit /b 0
:neednode
echo 请先安装 Node.js 24 LTS 最新补丁版，版本至少为 24.12，再重新运行本文件。
echo https://nodejs.org/
pause
exit /b 1
