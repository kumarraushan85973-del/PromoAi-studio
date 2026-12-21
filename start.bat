@echo off
REM ==========================================================================
REM  PromoAI Studio - one-command launcher
REM ==========================================================================
REM  Checks the toolchain, starts the local PostgreSQL cluster if needed,
REM  then runs the backend (:4000), frontend (:3000) and AI engine (:8000).
REM
REM  Usage:
REM    start.bat              normal start (creates any missing .env from its
REM                           .example template, then starts everything)
REM    start.bat --setup      first run: install deps, create .env files,
REM                           initialise the database, migrate and seed
REM    start.bat --no-ai      skip the Python AI engine
REM
REM  Ctrl+C stops everything.
REM ==========================================================================

setlocal EnableDelayedExpansion
cd /d "%~dp0"

set PGBIN=C:\Program Files\PostgreSQL\16\bin
set PGPORT=5433
set PGDATA=%~dp0infrastructure\pgdata

title PromoAI Studio

echo.
echo  ================================================================
echo    PromoAI Studio
echo    Transform Your Projects Into Professional Videos With AI
echo  ================================================================
echo.

REM ---------------------------------------------------------------- toolchain
where node >nul 2>&1
if errorlevel 1 (
    echo  [ERROR] Node.js is not installed or not on PATH.
    echo          Install it from https://nodejs.org/ ^(v20 or newer^)
    goto :fail
)

where npm >nul 2>&1
if errorlevel 1 (
    echo  [ERROR] npm is not available on PATH.
    goto :fail
)

for /f "tokens=*" %%v in ('node --version') do set NODEVER=%%v
echo  Node.js      !NODEVER!

where ffmpeg >nul 2>&1
if errorlevel 1 (
    echo  [WARN]  FFmpeg not found on PATH - video rendering will be unavailable.
) else (
    echo  FFmpeg       found
)

REM ------------------------------------------------------- configuration files
REM Created here, before anything needs them, so a fresh checkout and an existing
REM one behave the same way: normal start repairs a missing .env, it does not abort.
set "ENV_CREATED=0"
set "ENVFAIL=0"
call :ensure_env "backend\.env"      "backend\.env.example"
call :ensure_env "database\.env"     "database\.env.example"
call :ensure_env "frontend\.env.local" "frontend\.env.example"
if "!ENVFAIL!"=="1" goto :fail
if "!ENV_CREATED!"=="1" (
    echo  [INFO]  Config created from the .example templates. DATABASE_URL now points at
    echo          port !PGPORT!, the cluster this launcher runs. JWT_SECRET was randomised.
    echo          If the database was never initialised, run:  start.bat --setup
)

REM ------------------------------------------------------------------- setup
if /i "%~1"=="--setup" (
    echo.
    echo  --- First-time setup -------------------------------------------

    echo.
    echo   Installing npm dependencies...
    call npm install --no-audit --no-fund
    if errorlevel 1 goto :fail

    echo   Approving Prisma/esbuild install scripts...
    call npm install-scripts approve prisma @prisma/engines esbuild msgpackr-extract >nul 2>&1

    echo   Generating Prisma client...
    call npm run db:generate
    if errorlevel 1 goto :fail

    echo.
    echo   Initialising the database...
    call powershell -NoProfile -ExecutionPolicy Bypass -File "infrastructure\setup-local-postgres.ps1"
    if errorlevel 1 (
        echo   [WARN] Local PostgreSQL setup failed. Is PostgreSQL 16 installed?
        echo          winget install --id PostgreSQL.PostgreSQL.16 --exact
    )

    if exist "%PGBIN%\psql.exe" (
        echo   Applying migrations...
        call npm run --workspace @promoai/database exec -- prisma migrate deploy
        echo   Seeding demo data...
        call npm run db:seed
    )

    echo.
    echo  --- Setup complete ---------------------------------------------
)

REM ----------------------------------------------------------- configuration
if not exist "backend\.env" (
    echo.
    echo  [ERROR] backend\.env could not be created.
    echo          Copy backend\.env.example to backend\.env by hand, then start again.
    goto :fail
)

REM An existing .env is never rewritten, but a mismatched port is the classic silent
REM failure: the file says 5432, the cluster this launcher owns listens on !PGPORT!.
set "ENVDBPORT="
for /f "usebackq delims=" %%p in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$m=[regex]::Match((Get-Content -LiteralPath 'backend\.env' -Raw),'DATABASE_URL=\S*127\.0\.0\.1:(\d+)'); if($m.Success){$m.Groups[1].Value}"`) do set "ENVDBPORT=%%p"
if not defined ENVDBPORT (
    echo  [WARN] backend\.env has no usable DATABASE_URL - the API will return 503.
)
if defined ENVDBPORT if not "!ENVDBPORT!"=="%PGPORT%" (
    echo  [WARN] backend\.env points DATABASE_URL at port !ENVDBPORT!, but this launcher runs
    echo         its local cluster on port %PGPORT%. The API will fail to reach the database.
    echo         Fix: edit DATABASE_URL in backend\.env ^(and database\.env^) to use :%PGPORT%
)

REM -------------------------------------------------------------- postgres
set PGUP=0
if exist "%PGBIN%\pg_ctl.exe" (
    "%PGBIN%\pg_ctl.exe" -D "%PGDATA%" status >nul 2>&1
    if errorlevel 1 (
        echo  Starting local PostgreSQL on port %PGPORT%...
        "%PGBIN%\pg_ctl.exe" -D "%PGDATA%" -o "-p %PGPORT% -c listen_addresses=127.0.0.1" -l "%PGDATA%\server.log" -w start >nul 2>&1
    )
    "%PGBIN%\pg_ctl.exe" -D "%PGDATA%" status >nul 2>&1
    if errorlevel 1 (
        echo  [WARN] PostgreSQL is not running - login and projects will return 503.
    ) else (
        set PGUP=1
        echo  PostgreSQL    running on port %PGPORT%
    )
) else (
    echo  [WARN] PostgreSQL 16 not found at "%PGBIN%"
    echo         Login and projects will return 503 until a database is available.
)

if "!PGUP!"=="1" (
    echo  Database      postgresql://promoai:***@127.0.0.1:%PGPORT%/promoai
)

REM ------------------------------------------------------------------- ports
set PORTBUSY=0
for %%p in (3000 4000 8000) do (
    netstat -ano | findstr /R /C:"LISTENING" | findstr /C:":%%p " >nul 2>&1
    if not errorlevel 1 (
        echo  [WARN] Port %%p is already in use - that service may fail to start.
        set PORTBUSY=1
    )
)

echo.
echo  ----------------------------------------------------------------
echo   Web app    http://localhost:3000
echo   API        http://127.0.0.1:4000
echo   API health http://127.0.0.1:4000/health/full
if /i not "%~1"=="--no-ai" echo   AI engine  http://127.0.0.1:8000/health
echo  ----------------------------------------------------------------
echo.
echo  Starting services...  ^(Ctrl+C to stop^)
echo.

if /i "%~1"=="--no-ai" (
    set PROMOAI_SKIP_AI=1
)

node scripts\dev.mjs
goto :end

:fail
echo.
echo  Startup aborted.
pause
exit /b 1

:end
echo.
echo  PromoAI Studio stopped.
endlocal
exit /b 0

REM ---------------------------------------------------------------------------
REM  :ensure_env  <env file>  <example file>
REM
REM  Creates the env file from its template when it is missing, and makes the
REM  result usable on this machine: the template's DATABASE_URL port is replaced
REM  with %PGPORT% (the cluster this launcher runs) and the placeholder
REM  JWT_SECRET is replaced with 48 random characters. An existing file is left
REM  untouched.  Sets ENV_CREATED=1 when something was written and ENVFAIL=1 when
REM  the template itself is missing, so the caller can tell the two apart.
REM ---------------------------------------------------------------------------
:ensure_env
set "ENVF=%~1"
set "ENVEX=%~2"
if exist "%ENVF%" (
    echo   %ENVF% already exists
    goto :eof
)
if not exist "%ENVEX%" (
    echo.
    echo  [ERROR] %ENVEX% is missing - it belongs to the repository, not to your machine.
    echo          Restore it from git or from the release archive, then start again.
    set "ENVFAIL=1"
    goto :eof
)
copy /Y "%ENVEX%" "%ENVF%" >nul
if errorlevel 1 (
    echo.
    echo  [ERROR] Could not create %ENVF% from %ENVEX% ^(permissions?^)
    set "ENVFAIL=1"
    goto :eof
)
set "ENV_CREATED=1"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$p='%ENVF%'; $t=Get-Content -LiteralPath $p -Raw; if($null -eq $t){$t=''}; $t=$t -replace '127\.0\.0\.1:5432/','127.0.0.1:%PGPORT%/'; if($p -like '*backend*'){ $c=[char[]]((48..57)+(97..122)); $s=-join (1..48 | ForEach-Object { $c[(Get-Random -Maximum 36)] }); $t=$t -replace 'JWT_SECRET=[^\r\n]*',('JWT_SECRET='+$s) }; Set-Content -LiteralPath $p -Value $t -NoNewline" >nul 2>&1

echo   created %ENVF%  ^(database port %PGPORT%^)
goto :eof
