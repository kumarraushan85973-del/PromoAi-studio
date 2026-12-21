<#
.SYNOPSIS
    PromoAI Studio - one-command bootstrap and launcher for Windows.

.DESCRIPTION
    Everything a fresh laptop needs, in the right order:

      1. checks the toolchain and downloads whatever is missing through winget
         (Node.js LTS, PostgreSQL 16, Python 3.12, FFmpeg)
      2. installs the npm dependencies and generates the Prisma client
      3. creates the .env files from their .example templates, on the database
         port this launcher owns (5433), with a randomised JWT secret
      4. initialises and starts a project-local PostgreSQL cluster, applies the
         migrations and seeds the demo account
      5. creates the Python virtualenv for the AI engine and installs Piper
         narration together with its voice model
      6. installs Ollama and pulls the default model, so text generation works
      7. starts backend (:4000), frontend (:3000) and AI engine (:8000)

    Every step is idempotent and recorded in .promoai-setup.json, so the second
    run skips the downloads and goes straight to starting the services.

    Installing PostgreSQL needs an Administrator prompt (Windows shows UAC).
    Everything else is installed for the current user.

.PARAMETER Setup
    Re-run every setup step, including the downloads, even if the stamp file
    says they are already done.

.PARAMETER SetupOnly
    Run the setup and exit without starting the services.

.PARAMETER NoAi
    Skip the Python AI engine (no venv, no pip install, no port 8000).

.PARAMETER NoVoice
    Skip Piper narration (piper-tts and its voice model).

.PARAMETER NoLlm
    Skip Ollama and the language model. Text analysis and script generation
    will report "not configured" until an LLM is reachable.

.PARAMETER NoBrowser
    Do not open http://localhost:3000 once the stack is up.

.PARAMETER NoInstall
    Never install system tools - only report what is missing.

.PARAMETER Force
    Force npm/pip dependency reinstalls even when the stamp matches.

.PARAMETER Yes
    Answer "yes" to every optional download without asking.

.EXAMPLE
    .\start.bat

.EXAMPLE
    .\start.bat --setup --no-llm
#>

#Requires -Version 5.1

[CmdletBinding()]
param(
    [switch]$Setup,
    [switch]$SetupOnly,
    [switch]$NoAi,
    [switch]$NoVoice,
    [switch]$NoLlm,
    [switch]$NoBrowser,
    [switch]$NoInstall,
    [switch]$Force,
    [switch]$Yes
)

# Native tools (npm, pip, pg_ctl) write to stderr on perfectly normal paths, and with
# $ErrorActionPreference = 'Stop' PowerShell 5.1 turns that into a fatal NativeCommandError.
# Every native call below is therefore checked explicitly through $LASTEXITCODE.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root

# The project-local cluster port. 5432 belongs to any machine-wide PostgreSQL
# service; the cluster this launcher creates and owns listens on 5433.
$PgPort = 5433
if ($env:PROMOAI_PGPORT -and $env:PROMOAI_PGPORT -match '^\d+$') { $PgPort = [int]$env:PROMOAI_PGPORT }

$PgData      = Join-Path $Root 'infrastructure\pgdata'
$StampPath   = Join-Path $Root '.promoai-setup.json'
$VenvDir     = Join-Path $Root 'ai-engine\.venv'
$VenvPython  = Join-Path $VenvDir 'Scripts\python.exe'
$PiperModels = Join-Path $Root 'storage\models\piper'
$PiperVoice  = 'en_US-lessac-medium'
$OllamaModel = 'qwen2.5:3b'
$OllamaUrl   = 'http://127.0.0.1:11434'

$script:Problems = New-Object System.Collections.ArrayList
$script:Stamp = @{}
$script:Python = $null

# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
function Write-Step([string]$Message) { Write-Host "  $Message" }
function Write-Ok([string]$Message)   { Write-Host "  [ ok ]  $Message" -ForegroundColor DarkGreen }
function Write-Info([string]$Message) { Write-Host "  [ .. ]  $Message" -ForegroundColor DarkCyan }
function Write-Warn([string]$Message) { Write-Host "  [warn]  $Message" -ForegroundColor Yellow }
function Write-Fail([string]$Message) { Write-Host "  [fail]  $Message" -ForegroundColor Red }
function Write-Detail([string]$Message) { Write-Host "          $Message" -ForegroundColor DarkGray }
function Write-Rule { Write-Host '  ----------------------------------------------------------------' -ForegroundColor DarkGray }

function Add-Problem([string]$Message) { [void]$script:Problems.Add($Message) }

function Stop-Setup([string]$Message, [string]$Hint) {
    Write-Host ''
    Write-Fail $Message
    if ($Hint) { Write-Detail $Hint }
    Write-Host ''
    exit 1
}

# ---------------------------------------------------------------------------
# Setup stamp: remembers what is installed so a normal start downloads nothing.
# ---------------------------------------------------------------------------
if (Test-Path -LiteralPath $StampPath) {
    try {
        $rawStamp = Get-Content -LiteralPath $StampPath -Raw
        if ($rawStamp -and $rawStamp.Trim()) {
            $obj = ConvertFrom-Json $rawStamp
            foreach ($prop in $obj.PSObject.Properties) { $script:Stamp[$prop.Name] = $prop.Value }
        }
    }
    catch { $script:Stamp = @{} }
}

function Save-Stamp {
    try {
        $script:Stamp['updatedAt'] = (Get-Date).ToString('s')
        ($script:Stamp | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath $StampPath -Encoding UTF8
    }
    catch { Write-Warn "could not write $StampPath" }
}

function Get-FileHashOrNull([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash } catch { return $null }
}

function Test-StampMatch([string]$Key, [string]$Value) {
    if ($Force -or $Setup) { return $false }
    return ($script:Stamp.ContainsKey($Key) -and $script:Stamp[$Key] -eq $Value)
}

function Set-StampValue([string]$Key, [string]$Value) { $script:Stamp[$Key] = $Value }

# ---------------------------------------------------------------------------
# PATH. A tool installed by winget is invisible to the shell that installed it,
# so the session PATH is rebuilt from the registry after every install.
# ---------------------------------------------------------------------------
function Update-SessionPath {
    $parts = New-Object System.Collections.ArrayList
    foreach ($scope in @('Machine', 'User')) {
        $value = [Environment]::GetEnvironmentVariable('Path', $scope)
        if (-not $value) { continue }
        foreach ($entry in $value.Split(';')) {
            if ($entry -and -not $parts.Contains($entry)) { [void]$parts.Add($entry) }
        }
    }
    $extra = @(
        (Join-Path $env:ProgramFiles 'nodejs'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\Scripts'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Ollama'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps')
    )
    foreach ($entry in $extra) {
        if ($entry -and (Test-Path -LiteralPath $entry) -and -not $parts.Contains($entry)) { [void]$parts.Add($entry) }
    }
    $env:Path = ($parts -join ';')
}

function Get-WingetPath {
    $command = Get-Command winget -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $candidate = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\winget.exe'
    if (Test-Path -LiteralPath $candidate) { return $candidate }
    return $null
}

function Install-WingetPackage {
    param(
        [Parameter(Mandatory = $true)][string]$Id,
        [Parameter(Mandatory = $true)][string]$Label,
        [switch]$UserScope
    )

    if ($NoInstall) {
        Write-Warn "$Label is missing and -NoInstall was given; not downloading it."
        return $false
    }

    $winget = Get-WingetPath
    if (-not $winget) {
        Write-Warn "$Label is missing and winget is not available on this machine."
        Write-Detail 'Install it by hand, then run start.bat again.'
        return $false
    }

    Write-Info "downloading $Label with winget ($Id)"
    Write-Detail 'Windows may ask for permission (UAC) - accept it.'

    $wargs = @(
        'install', '--id', $Id, '--exact', '--silent',
        '--accept-package-agreements', '--accept-source-agreements',
        '--disable-interactivity'
    )
    if ($UserScope) { $wargs += @('--scope', 'user') }

    try {
        & $winget @wargs 2>&1 | ForEach-Object { if ("$_".Trim()) { Write-Detail "$_" } }
        $code = $LASTEXITCODE
    }
    catch {
        Write-Warn "winget could not install $Label."
        return $false
    }

    Update-SessionPath
    if ($code -ne 0) {
        Write-Warn "winget returned exit code $code for $Id."
        return $false
    }
    return $true
}

function Test-VersionAtLeast([string]$Have, [string]$Want) {
    if (-not $Have) { return $false }
    $clean = ($Have -split '-')[0]
    try { return ([version]$clean -ge [version]$Want) } catch { return $false }
}

function Get-MajorMinor([string]$Version) {
    $match = [regex]::Match($Version, '^(\d+)\.(\d+)')
    if ($match.Success) { return "$($match.Groups[1].Value).$($match.Groups[2].Value)" }
    return $Version
}

# ---------------------------------------------------------------------------
# Tool discovery
# ---------------------------------------------------------------------------
function Get-NodeVersion {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $null }
    try {
        $raw = & node --version 2>$null
        if (-not $raw) { return $null }
        return ($raw -replace '^\s*v', '').Trim()
    }
    catch { return $null }
}

function Find-FFmpeg {
    $command = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }

    foreach ($base in @((Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'), (Join-Path $env:ProgramFiles 'WinGet\Packages'))) {
        if (-not (Test-Path -LiteralPath $base)) { continue }
        $hit = Get-ChildItem -LiteralPath $base -Recurse -Depth 6 -Filter 'ffmpeg.exe' -File -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    return $null
}

function Find-PgBin {
    # Prefer the major version that already owns the data directory: a cluster
    # cannot be opened by a different major release.
    $wantedMajor = $null
    $versionFile = Join-Path $PgData 'PG_VERSION'
    if (Test-Path -LiteralPath $versionFile) {
        try { $wantedMajor = (Get-Content -LiteralPath $versionFile -Raw).Trim() } catch { $wantedMajor = $null }
    }

    $bins = New-Object System.Collections.ArrayList
    foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (-not $base) { continue }
        $pgRoot = Join-Path $base 'PostgreSQL'
        if (-not (Test-Path -LiteralPath $pgRoot)) { continue }
        foreach ($dir in (Get-ChildItem -LiteralPath $pgRoot -Directory -ErrorAction SilentlyContinue)) {
            $bin = Join-Path $dir.FullName 'bin'
            if ((Test-Path -LiteralPath (Join-Path $bin 'pg_ctl.exe')) -and (Test-Path -LiteralPath (Join-Path $bin 'psql.exe'))) {
                [void]$bins.Add([pscustomobject]@{ Major = $dir.Name; Bin = $bin })
            }
        }
    }

    $psql = Get-Command psql -ErrorAction SilentlyContinue
    if ($psql) {
        $bin = Split-Path -Parent $psql.Source
        if ((Test-Path -LiteralPath (Join-Path $bin 'pg_ctl.exe')) -and -not ($bins | Where-Object { $_.Bin -eq $bin })) {
            [void]$bins.Add([pscustomobject]@{ Major = 'path'; Bin = $bin })
        }
    }

    if ($wantedMajor) {
        $exact = $bins | Where-Object { $_.Major -eq $wantedMajor } | Select-Object -First 1
        if ($exact) { return $exact.Bin }
    }

    $sorted = $bins | Sort-Object { try { [int](($_.Major -split '\.')[0]) } catch { 0 } } -Descending
    if ($sorted) { return ($sorted | Select-Object -First 1).Bin }
    return $null
}

function Get-PythonInfo([string]$Launcher) {
    $pieces = $Launcher.Split(' ')
    $exe = $pieces[0]
    $prefix = @()
    if ($pieces.Length -gt 1) { $prefix = $pieces[1..($pieces.Length - 1)] }
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { return $null }

    try {
        $out = & $exe @prefix -c "import sys; print(sys.executable); print('%d.%d.%d' % sys.version_info[:3])" 2>$null
    }
    catch { return $null }
    if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }

    $lines = @($out)
    if ($lines.Count -lt 2) { return $null }
    $exePath = "$($lines[0])".Trim()
    $version = "$($lines[1])".Trim()
    if (-not (Test-Path -LiteralPath $exePath)) { return $null }
    return [pscustomobject]@{ Path = $exePath; Version = $version; Launcher = $Launcher }
}

function Find-Python {
    foreach ($launcher in @('py -3.12', 'py -3.13', 'py -3.11', 'python', 'python3')) {
        $info = Get-PythonInfo $launcher
        if (-not $info) { continue }
        if ((Get-MajorMinor $info.Version) -in @('3.11', '3.12', '3.13')) { return $info }
    }
    return $null
}

function Test-PortListening([int]$Port) {
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        $ready = $async.AsyncWaitHandle.WaitOne(1000)
        if (-not $ready) { $client.Close(); return $false }
        $client.EndConnect($async)
        $client.Close()
        return $true
    }
    catch { return $false }
}

function Test-HttpOk([string]$Url, [int]$TimeoutSeconds = 3) {
    try {
        $response = Invoke-WebRequest -Uri $Url -TimeoutSec $TimeoutSeconds -UseBasicParsing -ErrorAction Stop
        return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500)
    }
    catch { return $false }
}

function Confirm-Optional([string]$Question) {
    if ($Yes -or $env:PROMOAI_SETUP_YES -eq '1') { return $true }
    Write-Host ''
    Write-Host "  $Question [Y/n] " -NoNewline -ForegroundColor Cyan
    try { $answer = Read-Host } catch { return $false }
    if (-not $answer) { return $true }
    return ($answer -match '^(y|yes)$')
}

# ---------------------------------------------------------------------------
# Toolchain
# ---------------------------------------------------------------------------
function Ensure-Node {
    $version = Get-NodeVersion
    if (-not $version -or -not (Test-VersionAtLeast $version '20.19')) {
        if ($version) { Write-Warn "Node.js $version is older than the required 20.19." }
        else { Write-Warn 'Node.js was not found on this machine.' }
        [void](Install-WingetPackage -Id 'OpenJS.NodeJS.LTS' -Label 'Node.js LTS')
        $version = Get-NodeVersion
    }
    if (-not $version -or -not (Test-VersionAtLeast $version '20.19')) {
        Stop-Setup 'Node.js 20.19 or newer is required.' 'Install it from https://nodejs.org/en/download (LTS) and run start.bat again.'
    }
    Write-Ok "Node.js $version"
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Stop-Setup 'npm is not available next to Node.js.' 'Reinstall Node.js LTS from https://nodejs.org/en/download.'
    }
}

function Ensure-Postgres {
    $bin = Find-PgBin
    if (-not $bin) {
        Write-Warn 'PostgreSQL was not found on this machine.'
        [void](Install-WingetPackage -Id 'PostgreSQL.PostgreSQL.16' -Label 'PostgreSQL 16')
        $bin = Find-PgBin
    }
    if (-not $bin) {
        Write-Warn 'PostgreSQL is still missing - the API will answer 503 until a database exists.'
        Write-Detail 'Install: winget install --id PostgreSQL.PostgreSQL.16 --exact'
        Write-Detail 'Or use the container: docker compose -f infrastructure/docker-compose.yml up -d postgres'
        Add-Problem 'PostgreSQL is not installed'
        return $null
    }
    Write-Ok "PostgreSQL $(Split-Path -Leaf (Split-Path -Parent $bin))"
    return $bin
}

function Ensure-FFmpeg {
    $exe = Find-FFmpeg
    if (-not $exe) {
        Write-Warn 'FFmpeg was not found - rendering and quality checks need it.'
        [void](Install-WingetPackage -Id 'Gyan.FFmpeg' -Label 'FFmpeg')
        $exe = Find-FFmpeg
    }
    if (-not $exe) {
        Write-Warn 'FFmpeg is still missing; everything except rendering keeps working.'
        Add-Problem 'FFmpeg is not installed'
        return
    }
    $dir = Split-Path -Parent $exe
    if (-not ($env:Path.Split(';') -contains $dir)) { $env:Path = "$dir;$env:Path" }
    Write-Ok "FFmpeg ($dir)"
}

function Ensure-Python {
    if ($NoAi) {
        Write-Info 'Python AI engine skipped (-NoAi).'
        return
    }
    $info = Find-Python
    if (-not $info) {
        Write-Warn 'No usable Python (3.11 - 3.13) was found.'
        [void](Install-WingetPackage -Id 'Python.Python.3.12' -Label 'Python 3.12' -UserScope)
        $info = Find-Python
    }
    if (-not $info) {
        Write-Warn 'Python is still missing - the AI engine on port 8000 will be skipped.'
        Add-Problem 'Python 3.11+ is not installed'
        return
    }
    $script:Python = $info
    Write-Ok "Python $($info.Version)"
}

# ---------------------------------------------------------------------------
# Configuration files
# ---------------------------------------------------------------------------
function Ensure-EnvFile {
    param(
        [Parameter(Mandatory = $true)][string]$RelativePath,
        [Parameter(Mandatory = $true)][string]$ExamplePath,
        [switch]$RandomiseJwt
    )

    $target = Join-Path $Root $RelativePath
    $example = Join-Path $Root $ExamplePath

    if (-not (Test-Path -LiteralPath $example)) {
        Write-Warn "$ExamplePath is missing from the repository - cannot create $RelativePath"
        Add-Problem "$ExamplePath is missing"
        return
    }

    if (Test-Path -LiteralPath $target) {
        # An existing file is never rewritten. A mismatched port is reported because it
        # is the silent failure that leaves the API unable to reach its own database.
        $current = Get-Content -LiteralPath $target -Raw
        $match = [regex]::Match($current, 'DATABASE_URL=\S*127\.0\.0\.1:(\d+)')
        if ($match.Success -and $match.Groups[1].Value -ne "$PgPort") {
            Write-Warn "$RelativePath points at port $($match.Groups[1].Value), this launcher runs its cluster on $PgPort"
            Write-Detail "Edit DATABASE_URL in $RelativePath to use :$PgPort"
        }
        else {
            Write-Step "$RelativePath already exists"
        }
        return
    }

    Copy-Item -LiteralPath $example -Destination $target -Force
    $text = Get-Content -LiteralPath $target -Raw
    if ($null -eq $text) { $text = '' }
    $text = $text -replace '127\.0\.0\.1:5432/', "127.0.0.1:$PgPort/"
    if ($RandomiseJwt) {
        $alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
        $secret = -join (1..48 | ForEach-Object { $alphabet[(Get-Random -Maximum $alphabet.Length)] })
        $text = $text -replace 'JWT_SECRET=[^\r\n]*', "JWT_SECRET=$secret"
    }
    Set-Content -LiteralPath $target -Value $text -NoNewline
    Write-Ok "created $RelativePath (database port $PgPort)"
}

function Get-BackendEnvValue([string]$Key) {
    $path = Join-Path $Root 'backend\.env'
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    $text = Get-Content -LiteralPath $path -Raw
    $match = [regex]::Match($text, "(?m)^$([regex]::Escape($Key))=(.*)$")
    if (-not $match.Success) { return $null }
    return $match.Groups[1].Value.Trim()
}

function Set-BackendEnvValue([string]$Key, [string]$Value) {
    $path = Join-Path $Root 'backend\.env'
    if (-not (Test-Path -LiteralPath $path)) { return }
    $text = Get-Content -LiteralPath $path -Raw
    if ($null -eq $text) { return }
    $pattern = "(?m)^$([regex]::Escape($Key))=.*$"
    $replacement = "$Key=$Value"
    if ($text -match $pattern) {
        $evaluator = [System.Text.RegularExpressions.MatchEvaluator] { param($m) $replacement }
        $updated = [regex]::Replace($text, $pattern, $evaluator)
    }
    else {
        $updated = $text.TrimEnd() + "`r`n$replacement`r`n"
    }
    if ($updated -ne $text) { Set-Content -LiteralPath $path -Value $updated -NoNewline }
}

# ---------------------------------------------------------------------------
# Node dependencies
# ---------------------------------------------------------------------------
function Invoke-NpmInstall {
    $lockFile = Join-Path $Root 'package-lock.json'
    $lockHash = Get-FileHashOrNull $lockFile
    $installedLock = Join-Path $Root 'node_modules\.package-lock.json'

    if ((Test-StampMatch 'npmLock' $lockHash) -and (Test-Path -LiteralPath $installedLock)) {
        Write-Step 'npm dependencies already installed'
        return
    }

    if (Test-Path -LiteralPath $lockFile) {
        Write-Info 'installing npm dependencies (npm ci) - the first run takes a few minutes'
        & npm ci --no-audit --no-fund
    }
    else {
        Write-Info 'installing npm dependencies (npm install)'
        & npm install --no-audit --no-fund
    }

    if ($LASTEXITCODE -ne 0) {
        Write-Warn 'npm ci failed, retrying with npm install'
        & npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            Stop-Setup 'npm install failed.' 'Check the npm output above and your internet connection, then run start.bat again.'
        }
    }

    # npm 11 blocks dependency install scripts unless they are trusted; these need theirs.
    & npm install-scripts approve prisma '@prisma/engines' esbuild msgpackr-extract 2>&1 | Out-Null

    # esbuild ships a platform binary through a postinstall script and both tsx and Next
    # need it. If that script was blocked, repair it now instead of failing later.
    $esbuild = Join-Path $Root 'node_modules\@esbuild\win32-x64\esbuild.exe'
    if (-not (Test-Path -LiteralPath $esbuild)) {
        Write-Info 'repairing the esbuild binary'
        & npm rebuild esbuild --no-audit --no-fund 2>&1 | Out-Null
    }

    Set-StampValue 'npmLock' $lockHash
    Save-Stamp
    Write-Ok 'npm dependencies installed'
}

function Invoke-PrismaGenerate {
    $schemaHash = Get-FileHashOrNull (Join-Path $Root 'database\prisma\schema.prisma')
    $clientDir = Join-Path $Root 'database\src\generated\client'

    if ((Test-StampMatch 'prismaSchema' $schemaHash) -and (Test-Path -LiteralPath $clientDir)) {
        Write-Step 'Prisma client already generated'
        return
    }

    Write-Info 'generating the Prisma client'
    & npm run db:generate --silent
    if ($LASTEXITCODE -ne 0) {
        Stop-Setup 'Prisma client generation failed.' 'Run "npm run db:generate" by hand to see the full error.'
    }
    Set-StampValue 'prismaSchema' $schemaHash
    Save-Stamp
    Write-Ok 'Prisma client generated'
}

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
function Start-DatabaseCluster {
    param([string]$PgBin)

    if (-not $PgBin) { return $false }

    $setupScript = Join-Path $Root 'infrastructure\setup-local-postgres.ps1'
    if (-not (Test-Path -LiteralPath $setupScript)) {
        Write-Warn 'infrastructure\setup-local-postgres.ps1 is missing - skipping the database.'
        Add-Problem 'database setup script is missing'
        return $false
    }

    Write-Info "starting the project-local PostgreSQL cluster on port $PgPort"
    try {
        & $setupScript -PgBin $PgBin -Port $PgPort *>&1 | ForEach-Object { if ("$_".Trim()) { Write-Detail "$_" } }
    }
    catch {
        Write-Warn "the local PostgreSQL cluster did not start: $($_.Exception.Message)"
        Write-Detail 'See infrastructure\pgdata\server.log, or use Docker instead:'
        Write-Detail 'docker compose -f infrastructure/docker-compose.yml up -d postgres'
        Add-Problem 'PostgreSQL cluster is not running'
        return $false
    }
    Write-Ok "PostgreSQL running on port $PgPort"
    return $true
}

function Invoke-DatabaseSchema {
    $schemaHash = Get-FileHashOrNull (Join-Path $Root 'database\prisma\schema.prisma')

    if (Test-StampMatch 'migratedSchema' $schemaHash) {
        Write-Step 'database schema already up to date'
    }
    else {
        Write-Info 'applying the database migrations'
        & npm run db:deploy --workspace '@promoai/database' --silent
        if ($LASTEXITCODE -ne 0) {
            Write-Warn 'prisma migrate deploy failed - the API will report a missing schema.'
            Add-Problem 'database migrations failed'
            return
        }
        Set-StampValue 'migratedSchema' $schemaHash
        Save-Stamp
        Write-Ok 'database schema up to date'
    }

    if ($script:Stamp.ContainsKey('seeded') -and $script:Stamp['seeded'] -eq $true) {
        Write-Step 'demo data already seeded'
        return
    }

    Write-Info 'seeding the demo account'
    & npm run db:seed --workspace '@promoai/database' --silent
    if ($LASTEXITCODE -ne 0) {
        Write-Warn 'seeding failed - you can still register a new account in the app.'
        return
    }
    Set-StampValue 'seeded' $true
    Save-Stamp
    Write-Ok 'demo account ready: demo@promoai.studio / PromoAI2025!'
}

# ---------------------------------------------------------------------------
# Python AI engine and Piper narration
# ---------------------------------------------------------------------------
function Get-VenvPythonVersion {
    if (-not (Test-Path -LiteralPath $VenvPython)) { return $null }
    try {
        $out = & $VenvPython -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
        if ($LASTEXITCODE -ne 0) { return $null }
        return "$out".Trim()
    }
    catch { return $null }
}

function Invoke-PythonEnvironment {
    if ($NoAi -or -not $script:Python) { return }

    $requirements = Join-Path $Root 'ai-engine\requirements.txt'
    $reqHash = Get-FileHashOrNull $requirements

    # A virtualenv created with a Python that has no prebuilt wheels (3.14+, 3.15) fails
    # when pip tries to compile pydantic-core with Rust, so rebuild it on a supported one.
    $venvVersion = Get-VenvPythonVersion
    if ($venvVersion -and (Get-MajorMinor $venvVersion) -notin @('3.11', '3.12', '3.13')) {
        Write-Warn "ai-engine\.venv was built with Python $venvVersion, which has no packages for this stack - recreating it"
        Remove-Item -LiteralPath $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
        $venvVersion = $null
    }

    if (-not (Test-Path -LiteralPath $VenvPython)) {
        Write-Info "creating the AI engine virtualenv with Python $($script:Python.Version)"
        & $script:Python.Path -m venv $VenvDir
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $VenvPython)) {
            Write-Warn 'could not create the Python virtualenv - the AI engine will be skipped.'
            Add-Problem 'ai-engine virtualenv could not be created'
            return
        }
        & $VenvPython -m pip install --upgrade pip --quiet --disable-pip-version-check 2>&1 | Out-Null
    }

    if (Test-StampMatch 'aiRequirements' $reqHash) {
        Write-Step 'AI engine packages already installed'
    }
    else {
        Write-Info 'installing the AI engine packages (fastapi, uvicorn, ...)'
        & $VenvPython -m pip install -r $requirements --disable-pip-version-check
        if ($LASTEXITCODE -ne 0) {
            Write-Warn 'pip install failed for the AI engine - it will be skipped.'
            Write-Detail "Retry by hand: `"$VenvPython`" -m pip install -r `"$requirements`""
            Add-Problem 'AI engine Python packages are missing'
            return
        }
        Set-StampValue 'aiRequirements' $reqHash
        Save-Stamp
    }

    # Trust the interpreter, not the stamp: prove the service can actually be imported.
    & $VenvPython -c 'import fastapi, uvicorn, pydantic' 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Warn 'the AI engine packages are present but do not import on this Python.'
        Add-Problem 'the AI engine cannot start (its packages do not import)'
        return
    }
    Write-Ok 'AI engine ready'

    if (-not $NoVoice) { Install-Piper }
}

function Install-Piper {
    & $VenvPython -c 'import piper' 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Info 'installing Piper narration (piper-tts)'
        & $VenvPython -m pip install piper-tts --disable-pip-version-check
        & $VenvPython -c 'import piper' 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Warn 'piper-tts is not available for this Python build.'
            Write-Detail 'Rendering still works; the video simply gets no voice track.'
            Write-Detail "Retry by hand: $VenvPython -m pip install piper-tts"
            return
        }
        Save-Stamp
    }
    Write-Ok 'Piper narration installed'

    if (-not (Test-Path -LiteralPath $PiperModels)) { New-Item -ItemType Directory -Path $PiperModels -Force | Out-Null }
    $voiceFile = Join-Path $PiperModels "$PiperVoice.onnx"
    if (-not (Test-Path -LiteralPath $voiceFile)) {
        Write-Info "downloading the Piper voice $PiperVoice (about 60 MB)"
        & $VenvPython -m piper.download_voices $PiperVoice --download-dir $PiperModels
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $voiceFile)) {
            Write-Warn 'the Piper voice model could not be downloaded - narration stays unavailable.'
            return
        }
    }
    Write-Ok "Piper voice ready ($PiperVoice)"

    # The backend probes TTS_PYTHON_PATH for an interpreter that can import piper.
    if (-not (Get-BackendEnvValue 'TTS_PYTHON_PATH')) {
        Set-BackendEnvValue 'TTS_PYTHON_PATH' $VenvPython
    }
}

# ---------------------------------------------------------------------------
# Ollama (language model for analysis and script writing)
# ---------------------------------------------------------------------------
function Install-LanguageModel {
    if ($NoLlm) {
        Write-Info 'language model skipped (-NoLlm)'
        return
    }

    if (Test-HttpOk "$OllamaUrl/api/tags") {
        Write-Ok 'Ollama is running'
    }
    else {
        if (-not (Test-StampMatch 'llmAsked' 'yes')) {
            $question = "Download Ollama and the $OllamaModel model (about 2.5 GB) so script and storyboard generation work?"
            if (-not (Confirm-Optional $question)) {
                Write-Step 'language model skipped'
                Write-Detail 'The app still runs; text generation reports "not configured".'
                return
            }
            Set-StampValue 'llmAsked' 'yes'
            Save-Stamp
        }

        [void](Install-WingetPackage -Id 'Ollama.Ollama' -Label 'Ollama')

        if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
            Write-Warn 'Ollama could not be installed - text generation stays unavailable.'
            Add-Problem 'Ollama is not installed'
            return
        }

        if (-not (Test-HttpOk "$OllamaUrl/api/tags")) {
            $appPath = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
            if (Test-Path -LiteralPath $appPath) {
                try { Start-Process -FilePath $appPath | Out-Null } catch { }
            }
        }

        Write-Info 'waiting for the Ollama service on 127.0.0.1:11434'
        $ready = $false
        for ($i = 0; $i -lt 40; $i++) {
            if (Test-HttpOk "$OllamaUrl/api/tags" 2) { $ready = $true; break }
            Start-Sleep -Seconds 2
        }
        if (-not $ready) {
            Write-Warn 'Ollama is installed but is not answering yet.'
            Write-Detail 'Open "Ollama" once from the Start menu, then run start.bat again.'
            Add-Problem 'Ollama is not running'
            return
        }
        Write-Ok 'Ollama is running'
    }

    if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) { return }

    $installed = (& ollama list 2>&1) -join "`n"
    if ($installed -notmatch [regex]::Escape($OllamaModel)) {
        Write-Info "pulling $OllamaModel (about 2 GB, this takes a few minutes)"
        & ollama pull $OllamaModel
        if ($LASTEXITCODE -ne 0) {
            Write-Warn "ollama pull $OllamaModel failed - text generation stays unavailable."
            Add-Problem "the language model $OllamaModel is not downloaded"
            return
        }
    }
    Write-Ok "language model ready ($OllamaModel)"
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
try {
    Write-Host ''
    Write-Step 'Checking this machine...'
    Update-SessionPath

    Ensure-Node
    $pgBin = Ensure-Postgres
    Ensure-FFmpeg
    Ensure-Python

    Write-Host ''
    Write-Step 'Checking the configuration files...'
    Ensure-EnvFile -RelativePath 'backend\.env' -ExamplePath 'backend\.env.example' -RandomiseJwt
    Ensure-EnvFile -RelativePath 'database\.env' -ExamplePath 'database\.env.example'
    Ensure-EnvFile -RelativePath 'frontend\.env.local' -ExamplePath 'frontend\.env.example'

    Write-Host ''
    Write-Step 'Preparing the JavaScript dependencies...'
    Invoke-NpmInstall
    Invoke-PrismaGenerate

    Write-Host ''
    Write-Step 'Preparing the database...'
    if (Start-DatabaseCluster -PgBin $pgBin) { Invoke-DatabaseSchema }

    Write-Host ''
    Write-Step 'Preparing the AI stack...'
    Invoke-PythonEnvironment
    Install-LanguageModel

    Write-Host ''
    Write-Rule
    if ($script:Problems.Count -eq 0) {
        Write-Ok 'Setup complete - everything is in place.'
    }
    else {
        Write-Warn "$($script:Problems.Count) thing(s) need attention:"
        foreach ($problem in $script:Problems) { Write-Detail "- $problem" }
        Write-Detail 'The app still starts; the affected feature reports the truth instead of faking it.'
    }
    Write-Rule

    foreach ($port in @(3000, 4000)) {
        if (Test-PortListening $port) { Write-Warn "port $port is already in use - that service may fail to start" }
    }
    if (-not $NoAi -and (Test-PortListening 8000)) { Write-Warn 'port 8000 is already in use - the AI engine may fail to start' }

    if ($SetupOnly) {
        Write-Host ''
        Write-Ok 'Setup finished. Run start.bat to launch PromoAI Studio.'
        Write-Host ''
        exit 0
    }

    Write-Host ''
    Write-Rule
    Write-Host '   Web app     http://localhost:3000'
    Write-Host '   API         http://127.0.0.1:4000'
    Write-Host '   Health      http://127.0.0.1:4000/health/full'
    if (-not $NoAi) { Write-Host '   AI engine   http://127.0.0.1:8000/health' }
    Write-Rule
    Write-Host ''
    Write-Info 'starting the services (Ctrl+C stops everything)'

    if ($NoAi) { $env:PROMOAI_SKIP_AI = '1' }

    if (-not $NoBrowser) {
        try {
            Start-Job -ScriptBlock {
                Start-Sleep -Seconds 20
                try { Start-Process 'http://localhost:3000' } catch { }
            } | Out-Null
        }
        catch { }
    }

    & node scripts\dev.mjs
    $exitCode = $LASTEXITCODE

    Get-Job -ErrorAction SilentlyContinue | Remove-Job -Force -ErrorAction SilentlyContinue
    Save-Stamp
    exit $exitCode
}
catch {
    Write-Host ''
    Write-Fail $_.Exception.Message
    Write-Detail 'Run start.bat again, or follow documentation/GITHUB-PUBLISH.md for the manual steps.'
    Write-Host ''
    exit 1
}
