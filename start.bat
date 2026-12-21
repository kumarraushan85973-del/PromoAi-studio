@echo off
REM ==========================================================================
REM  PromoAI Studio - one-command launcher for Windows
REM ==========================================================================
REM  Double-click this file on a fresh laptop: it downloads and configures
REM  everything the project needs, then starts it.
REM
REM    * Node.js 20.19+      winget: OpenJS.NodeJS.LTS
REM    * PostgreSQL 16       winget: PostgreSQL.PostgreSQL.16   (asks for UAC)
REM    * Python 3.12         winget: Python.Python.3.12
REM    * FFmpeg              winget: Gyan.FFmpeg
REM    * npm packages, Prisma client, local database, migrations, demo account
REM    * ai-engine\.venv, Piper narration and its voice model
REM    * Ollama + qwen2.5:3b (asked once, about 2.5 GB) so text generation works
REM
REM  Usage:
REM    start.bat                download what is missing, then start everything
REM    start.bat --setup        redo the setup, including the downloads
REM    start.bat --setup-only   install and configure, do not start the servers
REM    start.bat --no-ai        skip the Python AI engine (:8000)
REM    start.bat --no-voice     skip Piper narration
REM    start.bat --no-llm       skip Ollama and the language model
REM    start.bat --no-browser   do not open http://localhost:3000
REM    start.bat --no-install   never install system tools, only report them
REM    start.bat --force        reinstall the npm and pip packages
REM    start.bat --yes          accept every optional download
REM    start.bat --help         show this list
REM
REM  Ctrl+C stops everything.
REM ==========================================================================

setlocal EnableDelayedExpansion
cd /d "%~dp0"

title PromoAI Studio

echo.
echo  ================================================================
echo    PromoAI Studio
echo    Transform Your Projects Into Professional Videos With AI
echo  ================================================================
echo.

where powershell >nul 2>&1
if errorlevel 1 (
    echo  [ERROR] Windows PowerShell is required but was not found.
    echo          It ships with Windows 10 and 11 - repair it and try again.
    echo.
    pause
    exit /b 1
)

if not exist "scripts\launch.ps1" (
    echo  [ERROR] scripts\launch.ps1 is missing.
    echo          Download the whole repository - that file belongs to it.
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------------------ argument scan
set "PSARGS="

:parse
if "%~1"=="" goto :run
set "ARG=%~1"
if /i "!ARG!"=="--setup"      set "PSARGS=!PSARGS! -Setup"
if /i "!ARG!"=="--setup-only" set "PSARGS=!PSARGS! -SetupOnly"
if /i "!ARG!"=="--no-ai"      set "PSARGS=!PSARGS! -NoAi"
if /i "!ARG!"=="--no-voice"   set "PSARGS=!PSARGS! -NoVoice"
if /i "!ARG!"=="--no-llm"     set "PSARGS=!PSARGS! -NoLlm"
if /i "!ARG!"=="--no-browser" set "PSARGS=!PSARGS! -NoBrowser"
if /i "!ARG!"=="--no-install" set "PSARGS=!PSARGS! -NoInstall"
if /i "!ARG!"=="--force"      set "PSARGS=!PSARGS! -Force"
if /i "!ARG!"=="--yes"        set "PSARGS=!PSARGS! -Yes"
if /i "!ARG!"=="-y"           set "PSARGS=!PSARGS! -Yes"
if /i "!ARG!"=="--help"       goto :help
if /i "!ARG!"=="-h"           goto :help
if /i "!ARG!"=="/?"           goto :help
shift
goto :parse

:help
echo  Usage: start.bat [options]
echo.
echo    --setup        redo the setup, including the downloads
echo    --setup-only   install and configure, do not start the servers
echo    --no-ai        skip the Python AI engine on port 8000
echo    --no-voice     skip Piper narration
echo    --no-llm       skip Ollama and the language model
echo    --no-browser   do not open http://localhost:3000
echo    --no-install   never install system tools, only report what is missing
echo    --force        reinstall the npm and pip packages
echo    --yes          accept every optional download
echo    --help         show this list
echo.
pause
exit /b 0

:run
echo  Checking the environment. Missing tools are downloaded automatically,
echo  so the first run can take several minutes.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\launch.ps1" !PSARGS!
set "CODE=!ERRORLEVEL!"

if not "!CODE!"=="0" (
    echo.
    echo  ================================================================
    echo    Stopped with exit code !CODE!.
    echo    The lines above say what failed and what fixes it.
    echo  ================================================================
    echo.
    pause
    exit /b !CODE!
)

echo.
echo  PromoAI Studio stopped.
endlocal
exit /b 0
