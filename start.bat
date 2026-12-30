@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title 参禅町 Sanzencho

rem 检查 Node.js 是否可用
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [参禅町 Sanzencho] 未检测到 Node.js。
  echo 请先安装 Node.js 22 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

rem 端口优先级：命令行参数 > PORT 环境变量 > 默认 5173
if not "%~1"=="" set "PORT=%~1"
if not defined PORT set "PORT=5173"

rem 端口只允许数字，避免拼接到浏览器地址时出现异常
echo(%PORT%| findstr /r "^[0-9][0-9]*$" >nul
if errorlevel 1 (
  echo.
  echo [参禅町 Sanzencho] 端口必须是数字，例如：start.bat 5174
  echo.
  pause
  exit /b 1
)

rem 首次启动时安装账号服务依赖（.npmrc 已配置跳过安装脚本，使用 better-sqlite3 预编译二进制）
if not exist "node_modules\express\package.json" (
  echo.
  echo [参禅町 Sanzencho] 首次启动，正在安装账号服务依赖，请稍候...
  call npm install --ignore-scripts
  if errorlevel 1 (
    echo.
    echo [参禅町 Sanzencho] 依赖安装失败，请检查网络后重试，或在项目目录手动运行 npm install。
    echo.
    pause
    exit /b 1
  )
)

echo.
echo [参禅町 Sanzencho] 正在启动本地服务...
echo 访问地址：http://127.0.0.1:%PORT%/
echo 按 Ctrl+C 可停止服务。
echo.

rem 稍等片刻后自动打开浏览器；设置 SANZENCHO_NO_BROWSER=1 可跳过
if not defined SANZENCHO_NO_BROWSER (
  start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 900; Start-Process 'http://127.0.0.1:%PORT%/'"
)

node server.mjs
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [参禅町 Sanzencho] 服务未能正常启动（退出码 %EXIT_CODE%）。
  echo 如果端口被占用，可改用其他端口，例如：start.bat 5174
  echo.
  pause
)

exit /b %EXIT_CODE%
